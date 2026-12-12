import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {defaults,dayNumber,detectLostKeywords,isoDay,optionsFrom} from '../deploy/client-dashboard/lost-keywords.mjs';
import {lostKeywordReport,syncLostKeywords} from '../deploy/client-dashboard/lost-keywords-api.mjs';

const end='2026-12-08',last=dayNumber(end),page='https://alphadigitalagency.id/blog/hotel',other='https://alphadigitalagency.id/services/booking';
const query='hotel booking',baseline=[-45,-34,-29],current=[-24,-14,-3],now=Date.parse('2026-12-12T00:00:00Z')/1000;
function rows(days,impressions=10,rank=5,url=page,term=query){
  return days.map(day=>[isoDay(last+day),url,term,0,impressions,rank]);
}
function source(data,options=defaults){
  return detectLostKeywords(data,end,options).results.find(row=>row.source_url===page);
}
const before=rows(baseline);
for(const [label,data] of [
  ['LOST',before],
  ['RETAINED',[...before,...rows(current)]],
  ['RECOVERED',[...before,...rows([-3,-2,-1])]],
  ['NEW',rows(current)],
  ['RANKING_LOST',[...before,...rows(current,8,9)]],
  ['EXPOSURE_LOST',[...before,...rows(current,2,4)]],
  ['DECLINING',[...before,...rows(current,2,7)]],
  ['INSUFFICIENT_DATA',rows([-30],1)],
  ['TRANSFERRED',[...before,...rows(current,6,5,other)]],
]) test('classifies '+label+' and keeps all-period tracking separate from blog selection',()=>{
  const row=source(data);assert.equal(row.classification,label);assert.equal(row.source_url,page);
  if(label==='LOST'){assert.equal(row.current.position,null);assert.equal(row.impression_change,-1);assert.equal(row.days_missing,29);}
  if(label==='TRANSFERRED'){assert.equal(row.alternative_urls[0].url,other);assert.equal(row.candidate,false);}
});
test('concurrent visibility on an established URL is insufficient to classify a transfer',()=>{
  const row=source([...before,...rows(baseline,30,2,other),...rows(current,20,2,other)]);
  assert.equal(row.classification,'LOST');assert.equal(row.alternative_urls[0].gained_visibility,false);
});
test('cross-URL evidence includes other hosts in the verified domain without selecting them as source articles',()=>{
  const sibling='https://bisnis.alphadigitalagency.id/blog/hotel';
  const lookalike='https://alphadigitalagency.id.example/blog/hotel';
  const {results}=detectLostKeywords([...before,...rows(current,12,4,sibling),...rows(current,30,3,lookalike)],end);
  assert.equal(results.length,1);assert.equal(results[0].classification,'TRANSFERRED');
  assert.deepEqual(results[0].alternative_urls.map(row=>row.url),[sibling]);
});
test('weights position and CTR and deduplicates active days, including missing rank observations',()=>{
  const data=rows([-34,-34,-31],1,1);data[0]=[isoDay(last-34),page,query,3,9,3];data[2][5]=null;
  const row=source(data);assert.equal(row.baseline.days,2);assert.equal(row.baseline.position,2.8);
  assert.equal(row.baseline.ctr,3/11);assert.equal(row.peak_impressions,10);
});
test('filters brand queries and external pages, uses CMS dates, and normalizes unequal windows by day',()=>{
  const data=[...before,...rows(current),...rows(baseline,10,4,page,'Alpha Digital Agency'),...rows(baseline,10,4,'https://foreign.example/blog/hotel')];
  const result=detectLostKeywords(data,end,defaults,new Map([['hotel',{title:'Hotel',published_date:'2026-07-01'}]]));
  assert.equal(result.results.length,1);assert.equal(result.results[0].published_date,'2026-07-01');
  assert.equal(detectLostKeywords(data,end,{...defaults,exclude_brand:false}).results.length,2);
  const daily=source([...rows([-39,-35,-31]),...rows([-11,-5,-2],5)],{...defaults,baseline_days:28,comparison_days:14});
  assert.equal(daily.impression_change,0);
  assert.throws(()=>optionsFrom(new URLSearchParams('baseline_days=170')),RangeError);
});

function database(){
  const sql=new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('../migrations/0025_gsc_keyword_discovery.sql',import.meta.url),'utf8'));
  sql.exec("CREATE TABLE posts(slug,title,pub_date,is_published); INSERT INTO posts VALUES('hotel','Hotel','2026-07-01',1)");
  function stmt(query,args=[]){
    const p=sql.prepare(query);
    return {bind:(...args)=>stmt(query,args),first:async()=>p.get(...args)??null,all:async()=>({results:p.all(...args)}),run:()=>p.run(...args)};
  }
  return {sql,env:{BLOG_DB:{prepare:stmt,async batch(stmts){
    sql.exec('BEGIN');try {for(const s of stmts)s.run();sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}
  }}}};
}
const allow=()=>({authorized:true}),token=async()=>'isolated-test-token';
const req=(query='')=>new Request('https://website.alphadigitalagency.id/api/website/gsc_detect_lost_keywords?'+query);
test('final history sync, property fallback, reporting and canonical inspection all respect their source',async()=>{
  const {env,sql}=database();let calls=0;
  const provider=async(url,init)=>{
    calls++;const body=JSON.parse(init.body);
    if(url.includes('sc-domain')) return Response.json({}, {status:403});
    if(url.includes('index:inspect'))return Response.json({inspectionResult:{indexStatusResult:{googleCanonical:page,verdict:'PASS'}}});
    assert.equal(body.dataState,'final');assert.equal(body.type,'web');
    if(body.dimensions.length===1)return Response.json({rows:[{keys:[end]}]});
    assert.deepEqual(body.dimensions,['date','page','query']);
    const data=before.filter(([day])=>day>=body.startDate && day<=body.endDate);
    return Response.json({rows:data.map(([d,p,q,c,i,pos])=>({keys:[d,p,q],clicks:c,impressions:i,position:pos}))});
  };
  await syncLostKeywords(env,token,provider,now);
  const sync=sql.prepare('SELECT * FROM blog_discovery_sync').get();assert.equal(sync.status,'ready');assert.equal(sync.end_day,end);
  assert.equal(sql.prepare('SELECT count(DISTINCT day) n FROM blog_discovery_observations').get().n,180);
  const previous=calls;await syncLostKeywords(env,token,provider,now+600);assert.equal(calls,previous);
  const report=await(await lostKeywordReport(req(),env,allow,token,provider)).json();
  assert.equal(report.candidates,1);assert.equal(report.results[0].classification,'LOST');assert.equal(report.results[0].published_date,'2026-07-01');
  assert.equal((await lostKeywordReport(req('inspect=https://foreign.example/test'),env,allow,token,provider)).status,422);
  const inspect=req('inspect='+encodeURIComponent(page));
  const checked=await(await lostKeywordReport(inspect,env,allow,token,provider)).json();assert.equal(checked.inspection.google_canonical,page);
  await lostKeywordReport(inspect,env,allow,token,provider);assert.equal(calls,previous+1);
  sql.prepare('DELETE FROM blog_discovery_observations WHERE day=?').run(end);
  const partial=await(await lostKeywordReport(req(),env,allow,token,provider)).json();assert.equal(partial.counts,null);assert.equal(partial.sync.status,'incomplete');
});
test('quota and access errors never become zero observations or a usable loss report',async()=>{
  const {env}=database();
  await syncLostKeywords(env,token,async()=>new Response('',{status:429}),now);
  const unavailable=await(await lostKeywordReport(req(),env,allow,token)).json();
  assert.equal(unavailable.sync.status,'rate_limited');assert.equal(unavailable.period,null);
  const deny=()=>({authorized:false,response:new Response(null,{status:403})});
  assert.equal((await lostKeywordReport(req(),{},deny,token)).status,403);
});
