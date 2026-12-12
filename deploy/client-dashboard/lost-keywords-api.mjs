import {alphaUrl, dayNumber, detectLostKeywords, historyDays, isoDay, optionsFrom, states} from './lost-keywords.mjs';

const prefix='https://alphadigitalagency.id/', domain='sc-domain:alphadigitalagency.id';
const clock=()=>Math.floor(Date.now()/1000);
const response=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
class ProviderError extends Error {}
async function google(url,token,body,fetcher) {
  const res=await fetcher(url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify(body),signal:AbortSignal.timeout(25000)});
  if (!res.ok) {
    const details=await res.json().catch(()=>null);
    const limited=res.status===429 || details?.error?.errors?.some(e=>/rateLimit|quota|dailyLimit/i.test(e.reason));
    throw new ProviderError(limited?'rate_limited':res.status===403||res.status===401?'access_denied':'provider_error');
  }
  return res.json();
}
async function analytics(property,token,body,fetcher) {
  const url='https://www.googleapis.com/webmasters/v3/sites/'+encodeURIComponent(property)+'/searchAnalytics/query';
  const data=await google(url,token,{type:'web',dataState:'final',...body},fetcher);
  if (data.rows!=null && !Array.isArray(data.rows)) throw new ProviderError('invalid_data');
  return data.rows??[];
}
async function finalDay(property,token,today,fetcher) {
  const rows=await analytics(property,token,{startDate:isoDay(today-16),endDate:isoDay(today-1),dimensions:['date'],rowLimit:20},fetcher);
  const dates=rows.map(row=>row.keys?.[0]).filter(date=>/^\d{4}-\d{2}-\d{2}$/.test(date)).sort();
  if (!dates.length || dayNumber(dates.at(-1))<today-8) throw new ProviderError('no_recent_final_data');
  return dates.at(-1);
}
async function observations(property,token,first,last,fetcher) {
  const limit=25000, args={startDate:isoDay(first),endDate:isoDay(last),dimensions:['date','page','query'],aggregationType:'byPage',rowLimit:limit};
  let rows=await analytics(property,token,args,fetcher);
  if (rows.length===limit) {
    if (first<last) {
      const middle=Math.floor((first+last)/2);
      const left=await observations(property,token,first,middle,fetcher);
      return left.concat(await observations(property,token,middle+1,last,fetcher));
    }
    const next=await analytics(property,token,{...args,startRow:limit},fetcher);
    if (next.length===limit) throw new ProviderError('row_cap');
    rows=rows.concat(next);
  }
  return rows.map(row=>{
    const [date,url,query]=row.keys??[];
    if (typeof date!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || dayNumber(date)<first || dayNumber(date)>last ||
        typeof url!=='string' || typeof query!=='string' || !Number.isFinite(row.clicks) || !Number.isFinite(row.impressions)) throw new ProviderError('invalid_data');
    return [date,url,query,row.clicks,row.impressions,row.position??null];
  });
}
async function saveRange(db,owner,property,first,last,rows) {
  const days=new Map();
  for(let day=first;day<=last;day++) days.set(isoDay(day),[]);
  for(const [date,...row] of rows) days.get(date).push(row);
  const sql=db.prepare(`INSERT OR REPLACE INTO blog_discovery_observations(property,day,shard,observations)
    SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM blog_discovery_sync WHERE id=1 AND owner=?)`);
  const statements=[];
  for(const [date,entries] of days) {
    // Persist an empty shard for a successfully read day with no visible queries.
    for(let i=0;i<Math.max(1,entries.length);i+=100) statements.push(sql.bind(property,date,i/100,JSON.stringify(entries.slice(i,i+100)),owner));
  }
  await db.batch(statements);
}
export async function syncLostKeywords(env,getToken,fetcher=fetch,now=clock()) {
  const db=env.BLOG_DB, owner=crypto.randomUUID();
  const state=await db.prepare(`UPDATE blog_discovery_sync SET owner=?,lease_until=?,status='syncing'
    WHERE id=1 AND lease_until<=? AND retry_at<=? RETURNING property,end_day`).bind(owner,now+900,now,now).first();
  if (!state) return;
  try {
    let token;
    try { token=await getToken(env); } catch { throw new ProviderError('auth_unavailable'); }
    if (!token) throw new ProviderError('auth_unavailable');
    const today=dayNumber(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(now*1000));
    let property=state.property===prefix?prefix:domain, end;
    try { end=await finalDay(property,token,today,fetcher); }
    catch(error) {
      if (!(error instanceof ProviderError) || error.message!=='access_denied') throw error;
      property=property===domain?prefix:domain;
      end=await finalDay(property,token,today,fetcher);
    }
    const last=dayNumber(end), first=last-historyDays+1;
    const covered=await db.prepare(`SELECT day FROM blog_discovery_observations WHERE property=? AND day BETWEEN ? AND ? AND shard=0`)
      .bind(property,isoDay(first),end).all();
    const stored=new Set(covered.results.map(r=>r.day));
    for(let day=first;day<=last;) {
      if (stored.has(isoDay(day))) {day++;continue;}
      const begin=day++;
      while(day<=last && day-begin<28 && !stored.has(isoDay(day))) day++;
      const rows=await observations(property,token,begin,day-1,fetcher);
      await saveRange(db,owner,property,begin,day-1,rows);
    }
    await db.batch([
      db.prepare('DELETE FROM blog_discovery_observations WHERE day<? AND EXISTS(SELECT 1 FROM blog_discovery_sync WHERE owner=?)').bind(isoDay(first),owner),
      db.prepare(`UPDATE blog_discovery_sync SET status='ready',property=?,end_day=?,last_success=?,retry_at=?,lease_until=0,owner=NULL
        WHERE id=1 AND owner=?`).bind(property,end,now,now+21600,owner),
    ]);
  } catch (error) {
    const code=error instanceof ProviderError?error.message:'provider_error';
    await db.prepare('UPDATE blog_discovery_sync SET status=?,retry_at=?,owner=NULL,lease_until=0 WHERE id=1 AND owner=?')
      .bind(code,now+(code==='rate_limited'?14400:1800),owner).run();
  }
}
async function inspectCanonical(env,getToken,property,raw,fetcher) {
  const url=alphaUrl(raw);
  if (!url || (property===prefix && !url.href.startsWith(prefix))) return response({error:'URL berada di luar properti GSC yang terhubung.'},422);
  const db=env.BLOG_DB,now=clock(),cached=await db.prepare('SELECT * FROM blog_discovery_canonicals WHERE property=? AND url=?')
    .bind(property,url.href).first();
  if(cached && cached.inspected_at>now-7*86400) return response({inspection:cached});
  try {
    const token=await getToken(env);
    const data=await google('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect',token,
      {inspectionUrl:url.href,siteUrl:property,languageCode:'en-US'},fetcher);
    const result=data?.inspectionResult?.indexStatusResult;
    if(!result) throw new ProviderError('invalid_data');
    const record={property,url:url.href,inspected_at:now,google_canonical:result.googleCanonical??null,user_canonical:result.userCanonical??null,verdict:result.verdict??null};
    await db.prepare(`INSERT INTO blog_discovery_canonicals(property,url,inspected_at,google_canonical,user_canonical,verdict) VALUES(?,?,?,?,?,?)
      ON CONFLICT(property,url) DO UPDATE SET inspected_at=excluded.inspected_at,google_canonical=excluded.google_canonical,
      user_canonical=excluded.user_canonical,verdict=excluded.verdict`).bind(property,url.href,now,record.google_canonical,record.user_canonical,record.verdict).run();
    return response({inspection:record});
  } catch(error) {
    return response({error:error instanceof ProviderError && error.message==='rate_limited'?'Kuota URL Inspection Google telah tercapai.':'Pemeriksaan canonical melalui Google belum berhasil.'},503);
  }
}
export async function lostKeywordReport(request,env,authenticate,getToken,fetcher=fetch) {
  const auth=authenticate(request,env,'read:editorial');
  if (!auth.authorized) return auth.response;
  if (request.method!=='GET') return response({error:'Gunakan GET.'},405);
  const params=new URL(request.url).searchParams,db=env.BLOG_DB;
  let options;
  try {options=optionsFrom(params);} catch(error){return response({error:error.message},422);}
  const state=await db.prepare('SELECT status,property,end_day,last_success FROM blog_discovery_sync WHERE id=1').first();
  if (!state?.end_day) return response({sync:state,period:null,results:[],counts:null,options});
  if (state.status==='ready' && state.last_success<clock()-2*86400) state.status='stale';
  if (params.has('inspect')) return inspectCanonical(env,getToken,state.property,params.get('inspect'),fetcher);
  const first=isoDay(dayNumber(state.end_day)-options.lookback_days+1);
  const [raw,posts,canonicals]=await Promise.all([
    db.prepare('SELECT day,observations FROM blog_discovery_observations WHERE property=? AND day BETWEEN ? AND ? ORDER BY day,shard')
      .bind(state.property,first,state.end_day).all(),
    db.prepare("SELECT slug,title,substr(pub_date,1,10) published_date FROM posts WHERE is_published=1").all(),
    db.prepare('SELECT * FROM blog_discovery_canonicals WHERE property=? AND inspected_at>?').bind(state.property,clock()-7*86400).all(),
  ]);
  if(new Set(raw.results.map(r=>r.day)).size!==options.lookback_days) return response({sync:{...state,status:'incomplete'},period:null,counts:null,options,results:[]});
  const rows=raw.results.flatMap(shard=>JSON.parse(shard.observations).map(row=>[shard.day,...row]));
  const pubs=new Map(posts.results.map(post=>[post.slug,post])), inspections=new Map(canonicals.results.map(row=>[row.url,row]));
  const {period,results}=detectLostKeywords(rows,state.end_day,options,pubs);
  const counts=Object.fromEntries(states.map(key=>[key,0]));let candidates=0;
  for (const row of results) {counts[row.classification]++;if(row.candidate)candidates++;}
  const filter=params.get('classification')??'candidates', search=(params.get('q')??'').trim().toLocaleLowerCase('id');
  if (!['all','candidates',...states].includes(filter)) return response({error:'Klasifikasi tidak valid.'},422);
  const selected=results.filter(row=>(filter==='all'||(filter==='candidates'?row.candidate:row.classification===filter))&&
    (!search||row.keyword.includes(search)||row.source_url.toLowerCase().includes(search)));
  const size=25, rawOffset=Number(params.get('offset')??0);
  if (!Number.isSafeInteger(rawOffset)||rawOffset<0) return response({error:'Halaman tidak valid.'},422);
  const offset=Math.min(rawOffset,Math.max(0,Math.floor((selected.length-1)/size)*size));
  return response({sync:state,period,options,counts,candidates,total:results.length,filtered:selected.length,offset,size,
    results:selected.slice(offset,offset+size).map(row=>({...row,inspection:inspections.get(row.source_url)??null}))});
}
