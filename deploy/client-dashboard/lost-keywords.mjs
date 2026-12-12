export const historyDays = 180;
export const defaults = Object.freeze({
  page_filter: '/blog/', lookback_days: historyDays, baseline_days: 28, comparison_days: 28,
  minimum_impressions: 10, minimum_visibility_days: 3, impression_drop_threshold: 0.7,
  ranking_loss_positions: 3, lost_days: 14, exclude_brand: true,
});
export const states = ['LOST','EXPOSURE_LOST','RANKING_LOST','DECLINING','TRANSFERRED','RECOVERED','RETAINED','NEW','INSUFFICIENT_DATA'];
const targets = new Set(['LOST','DECLINING','RANKING_LOST','EXPOSURE_LOST']);
const millisPerDay = 86400000;
export const dayNumber = iso => Math.floor(Date.parse(iso+'T00:00:00Z')/millisPerDay);
export const isoDay = number => new Date(number*millisPerDay).toISOString().slice(0,10);

export function optionsFrom(params) {
  const options = {...defaults};
  for (const [key,min,max] of [
    ['lookback_days',2,historyDays],['baseline_days',1,historyDays-1],['comparison_days',1,historyDays-1],
    ['minimum_impressions',1,1000000],['minimum_visibility_days',1,historyDays],['lost_days',1,historyDays],
    ['ranking_loss_positions',1,100],
  ]) {
    if (!params.has(key)) continue;
    const value = Number(params.get(key));
    if (!Number.isInteger(value) || value<min || value>max) throw new RangeError('Nilai parameter tidak valid untuk '+key+'.');
    options[key]=value;
  }
  if (params.has('impression_drop_threshold')) {
    const value=Number(params.get('impression_drop_threshold'));
    if (!(value>0 && value<=1)) throw new RangeError('Ambang penurunan harus lebih dari 0 sampai 1.');
    options.impression_drop_threshold=value;
  }
  if (params.has('exclude_brand')) {
    const value=params.get('exclude_brand');
    if (!['true','false'].includes(value)) throw new RangeError('Filter merek tidak valid.');
    options.exclude_brand=value==='true';
  }
  if (params.has('page_filter')) {
    const prefix=params.get('page_filter');
    if (!prefix.startsWith('/') || prefix.length>200) throw new RangeError('Filter halaman harus berupa path.');
    options.page_filter=prefix;
  }
  if (options.baseline_days+options.comparison_days>options.lookback_days ||
      options.minimum_visibility_days>Math.min(options.baseline_days,options.comparison_days) ||
      options.lost_days>options.lookback_days) throw new RangeError('Rentang pengamatan tidak cukup untuk parameter yang dipilih.');
  return options;
}

export function alphaUrl(raw, includeSubdomains=false) {
  try {
    const url=new URL(raw);
    const hostAllowed=['alphadigitalagency.id','www.alphadigitalagency.id'].includes(url.hostname) ||
      (includeSubdomains && url.hostname.endsWith('.alphadigitalagency.id'));
    if (['http:','https:'].includes(url.protocol) && !url.port && !url.username && !url.password &&
        hostAllowed) return url;
  } catch {}
  return null;
}

function period(days,from,to) {
  let impressions=0, clicks=0, weighted=0, observedWeight=0, active=0;
  for (const [day,row] of days) {
    if (day<from || day>to) continue;
    active++; impressions+=row.impressions; clicks+=row.clicks;
    weighted+=row.weighted; observedWeight+=row.positionWeight;
  }
  return {impressions,clicks,days:active,ctr:impressions?clicks/impressions:null,position:observedWeight?weighted/observedWeight:null};
}
const enough = (period,options) => period.impressions>=options.minimum_impressions && period.days>=options.minimum_visibility_days;

function classify(pair, alternatives, options) {
  const {baseline,current,days_missing,first,baselineEnd,reappeared,change,position_change,prior}=pair;
  if (first>baselineEnd) return enough(current,options)?'NEW':'INSUFFICIENT_DATA';
  const absent=days_missing>=options.lost_days;
  if (!enough(baseline,options)) {
    if (!absent && reappeared && enough(prior,options) && enough(current,options)) return 'RECOVERED';
    return 'INSUFFICIENT_DATA';
  }
  const falling=change<=-options.impression_drop_threshold;
  if ((absent || falling) && alternatives.some(a=>a.gained_visibility)) return 'TRANSFERRED';
  if (absent) return 'LOST';
  if (reappeared) return 'RECOVERED';
  if (position_change!==null && position_change>=options.ranking_loss_positions) return 'RANKING_LOST';
  if (falling && position_change!==null && position_change<=1) return 'EXPOSURE_LOST';
  if (falling) return 'DECLINING';
  return 'RETAINED';
}

// A row is one reported date/page/query. Keep distinct URLs intact for transfer and canonical checks.
export function detectLostKeywords(rows, endDate, options=defaults, publications=new Map()) {
  const end=dayNumber(endDate), start=end-options.lookback_days+1;
  const currentStart=end-options.comparison_days+1, baselineEnd=currentStart-1, baselineStart=currentStart-options.baseline_days;
  const queries=new Map();
  for (const [date,page,rawQuery,clicks,impressions,position] of rows) {
    const day=dayNumber(date), url=alphaUrl(page,true);
    if (!url || !Number.isFinite(day) || day<start || day>end || !Number.isFinite(impressions) || impressions<=0 || !Number.isFinite(clicks) || clicks<0) continue;
    const query=String(rawQuery??'').trim().toLocaleLowerCase('id');
    if (!query || (options.exclude_brand && /\balpha[\s.-]*digital(?:[\s.-]*agency)?\b/i.test(query))) continue;
    if (!queries.has(query)) queries.set(query,new Map());
    const pages=queries.get(query);
    if (!pages.has(page)) pages.set(page,new Map());
    const days=pages.get(page);
    const row=days.get(day)??{impressions:0,clicks:0,weighted:0,positionWeight:0};
    row.impressions+=impressions; row.clicks+=clicks;
    if (Number.isFinite(position) && position>0) {row.weighted+=position*impressions; row.positionWeight+=impressions;}
    days.set(day,row);
  }
  const results=[];
  for (const [keyword,pages] of queries) {
    const pairs=[];
    for (const [url,days] of pages) {
      const dates=[...days.keys()].sort((a,b)=>a-b);
      const first=dates[0],last=dates.at(-1), baseline=period(days,baselineStart,baselineEnd),current=period(days,currentStart,end);
      const change=baseline.impressions ? (current.impressions/options.comparison_days)/(baseline.impressions/options.baseline_days)-1 : null;
      const position_change=current.position!==null && baseline.position!==null ? current.position-baseline.position : null;
      const reappeared=dates.some((d,i)=>i>0 && d>=currentStart && d-dates[i-1]-1>=options.lost_days);
      pairs.push({url,days,dates,first,last,baseline,current,change,position_change,reappeared,days_missing:end-last,baselineEnd,prior:period(days,start,baselineEnd)});
    }
    for (const pair of pairs) {
      const source=alphaUrl(pair.url);
      if (!source || !source.pathname.includes(options.page_filter)) continue;
      const path=source.pathname;
      const alternatives=pairs.filter(a=>a!==pair && a.current.days).map(a=>{
        // A page must gain exposure, with evidence in the period when the source lost visibility.
        const since=Math.max(currentStart,pair.last+1);
        const overlap=pair.days_missing>=options.lost_days ? period(a.days,since,end) : a.current;
        const gain=a.current.impressions/options.comparison_days>a.baseline.impressions/options.baseline_days;
        return {url:a.url,baseline:a.baseline,current:a.current,gained_visibility:gain && enough(overlap,options)};
      }).sort((a,b)=>Number(b.gained_visibility)-Number(a.gained_visibility)||b.current.impressions-a.current.impressions);
      const classification=classify(pair,alternatives,options), reference=classification==='NEW'?pair.current:pair.baseline;
      const confidence=classification==='INSUFFICIENT_DATA'?'LOW':reference.days>=Math.max(6,options.minimum_visibility_days*2) &&
        reference.impressions>=options.minimum_impressions*3?'HIGH':'MEDIUM';
      const lostVolume=Math.max(0,pair.baseline.impressions*options.comparison_days/options.baseline_days-pair.current.impressions);
      const match=path.match(/^\/(?:en\/)?blog\/([^/]+)\/?$/);
      let slug=match?.[1];
      try {if(slug) slug=decodeURIComponent(slug);} catch {}
      const post=publications.get(slug);
      const total=period(pair.days,start,end);
      results.push({keyword,source_url:pair.url,classification,confidence,candidate:targets.has(classification),
        priority:targets.has(classification)?Math.round(lostVolume):0,published_date:post?.published_date??null,title:post?.title??null,
        first_seen:isoDay(pair.first),last_seen:isoDay(pair.last),visibility_days:pair.dates.length,keyword_age:end-pair.first,
        days_missing:pair.days_missing,peak_impressions:Math.max(...[...pair.days.values()].map(row=>row.impressions)),
        baseline:pair.baseline,current:pair.current,impression_change:pair.change,position_change:pair.position_change,
        historical_ctr:total.ctr,alternative_urls:alternatives});
    }
  }
  results.sort((a,b)=>Number(b.candidate)-Number(a.candidate)||b.priority-a.priority||b.baseline.impressions-a.baseline.impressions||
    a.keyword.localeCompare(b.keyword)||a.source_url.localeCompare(b.source_url));
  return {period:{start:isoDay(start),baseline_start:isoDay(baselineStart),baseline_end:isoDay(baselineEnd),comparison_start:isoDay(currentStart),end:endDate},results};
}
