const hosts = ['alphadigitalagency.id', 'www.alphadigitalagency.id'];
const admin = 'https://analyticsadmin.googleapis.com/v1beta';
const analytics = 'https://analyticsdata.googleapis.com/v1beta';
const day = 86_400_000;

export function discoveryWindow(now = Date.now()) {
  const localDay = Math.floor((now + 8 * 3_600_000) / day);
  const date = offset => new Date((localDay - offset) * day).toISOString().slice(0, 10);
  return { startDate: date(28), endDate: date(1) };
}

export async function readDiscovery(env) {
  const db = env.BLOG_DB;
  const [posts, search, latest, measured] = await Promise.allSettled([
    db.prepare(`SELECT count(*) AS total, count(*) FILTER (WHERE is_published=1) AS live,
      coalesce(sum(view_count) FILTER (WHERE is_published=1),0) AS views FROM posts`).first(),
    db.prepare(`WITH snapshot AS (SELECT max(metric_date) AS date FROM post_gsc_metrics)
      SELECT snapshot.date, count(p.id) AS observed,
        count(p.id) FILTER (WHERE m.position > 0 AND m.position <= 10) AS top_ten,
        coalesce(sum(m.impressions) FILTER (WHERE p.id IS NOT NULL),0) AS impressions,
        coalesce(sum(m.clicks) FILTER (WHERE p.id IS NOT NULL),0) AS clicks,
        round(1.0 * sum(m.impressions * m.position) FILTER (WHERE p.id IS NOT NULL AND m.position>0)
          / nullif(sum(m.impressions) FILTER (WHERE p.id IS NOT NULL AND m.position>0),0), 1) AS position
      FROM snapshot LEFT JOIN post_gsc_metrics m ON m.metric_date=snapshot.date AND m.impressions>0
      LEFT JOIN posts p ON p.slug=m.slug AND p.is_published=1`).first(),
    db.prepare('SELECT report_end,state,checked_at FROM blog_discovery_ga4 ORDER BY report_end DESC LIMIT 1').first(),
    db.prepare(`SELECT report_start,report_end,sessions,key_events,limited FROM blog_discovery_ga4
      WHERE state='ready' ORDER BY report_end DESC LIMIT 1`).first(),
  ]);
  const value = result => result.status === 'fulfilled' ? result.value : null;
  return {
    posts: value(posts), search: value(search),
    conversion: { latest: value(latest), measured: value(measured) },
    endDate: discoveryWindow().endDate,
  };
}

class ReportError extends Error {
  constructor(state) { super(state); this.state = state; }
}

async function googleJson(url, token, body) {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new ReportError([401, 403].includes(response.status) ? 'access_denied' : 'provider_error');
  }
  return response.json();
}

async function findBlogStream(env, token) {
  const measurement = env.BLOG_GA4_MEASUREMENT_ID;
  if (!/^G-[A-Z0-9]+$/.test(measurement || '')) throw new ReportError('property_unverified');
  const { results } = await env.DB.prepare(`SELECT DISTINCT ds.property_id AS id FROM data_sources ds
    JOIN clients c USING (client_id) WHERE ds.source_type='ga4' AND
      (lower(c.domain) IN ('https://alphadigitalagency.id','https://www.alphadigitalagency.id')
       OR lower(c.domain) LIKE 'https://alphadigitalagency.id/%'
       OR lower(c.domain) LIKE 'https://www.alphadigitalagency.id/%')
    UNION SELECT external_id FROM discovered_assets WHERE platform='ga4'
      AND lower(display_name) IN ('alphadigitalagency.id','alphadigitalagency.id - ga4')`).all();
  let error;
  for (const { id } of results) {
    if (!/^\d+$/.test(id)) continue;
    try {
      const data = await googleJson(`${admin}/properties/${id}/dataStreams?pageSize=200`, token);
      const stream = data.dataStreams?.find(s => s.webStreamData?.measurementId === measurement);
      const streamId = stream?.name?.split('/').pop();
      if (streamId && /^\d+$/.test(streamId)) return { property: id, stream: streamId };
    } catch (cause) { error = cause; }
  }
  throw error || new ReportError('property_unverified');
}

function filter(fieldName, values) {
  return { filter: { fieldName, inListFilter: { values, caseSensitive: false } } };
}

function metric(report, index) {
  if (!report || !Array.isArray(report.metricHeaders)) throw new ReportError('provider_error');
  if (!report.rows?.length) return 0;
  const raw = report.rows[0]?.metricValues?.[index]?.value;
  if (raw == null || raw === '' || !Number.isFinite(Number(raw)) || Number(raw) < 0) {
    throw new ReportError('provider_error');
  }
  return Number(raw);
}

async function collectConversion(env, token, window) {
  const { property, stream } = await findBlogStream(env, token);
  const { results: posts } = await env.BLOG_DB.prepare('SELECT slug FROM posts WHERE is_published=1 ORDER BY id').all();
  const site = [filter('hostName', hosts), filter('streamId', [stream])];
  const report = (metrics, filters) => ({
    dateRanges: [window], metrics: metrics.map(name => ({ name })),
    dimensionFilter: { andGroup: { expressions: filters } },
  });
  const requests = [report(['sessions'], site)];
  // A session has one landing page. The disjoint batches can therefore be added.
  // Both languages use /blog/<stored slug>, including the English -en suffix.
  for (let i = 0; i < posts.length; i += 100) {
    const paths = posts.slice(i, i + 100).flatMap(({ slug }) => ['/blog/' + slug, '/blog/' + slug + '/']);
    requests.push(report(['sessions', 'keyEvents'], [...site, filter('landingPage', paths)]));
  }
  const reports = [];
  for (let i = 0; i < requests.length; i += 5) {
    const batch = requests.slice(i, i + 5);
    const response = await googleJson(`${analytics}/properties/${property}:batchRunReports`, token, { requests: batch });
    if (response.reports?.length !== batch.length) throw new ReportError('provider_error');
    reports.push(...response.reports);
  }
  const [siteReport, ...articleReports] = reports;
  if (!metric(siteReport, 0)) throw new ReportError('no_site_traffic');
  const sessions = articleReports.reduce((n, r) => n + metric(r, 0), 0);
  const events = articleReports.reduce((n, r) => n + metric(r, 1), 0);
  const limited = reports.some(r => r.metadata?.subjectToThresholding || r.metadata?.dataLossFromOtherRow);
  if (events === 0) {
    const configured = await googleJson(`${admin}/properties/${property}/keyEvents?pageSize=1`, token);
    if (!configured.keyEvents?.length) throw new ReportError('no_key_events');
  }
  return { property, stream, sessions, events, limited };
}

export async function syncBlogConversion(env, getToken, now = Date.now()) {
  const window = discoveryWindow(now);
  const checked = new Date(now).toISOString();
  const lease = await env.BLOG_DB.prepare(`INSERT INTO blog_discovery_ga4(report_end,report_start,checked_at,state)
    VALUES(?,?,?,'checking') ON CONFLICT(report_end) DO UPDATE SET checked_at=excluded.checked_at,state='checking'
    WHERE (blog_discovery_ga4.state='checking' AND julianday(blog_discovery_ga4.checked_at)<julianday(excluded.checked_at)-1.0/48)
       OR (blog_discovery_ga4.state NOT IN ('ready','checking') AND julianday(blog_discovery_ga4.checked_at)<julianday(excluded.checked_at)-1.0/24)
    RETURNING report_end`).bind(window.endDate, window.startDate, checked).first();
  if (!lease) return;
  let state = 'ready', data;
  try {
    const token = await getToken(env);
    data = await collectConversion(env, token, window);
  } catch (error) { state = error instanceof ReportError ? error.state : 'provider_error'; }
  await env.BLOG_DB.prepare(`UPDATE blog_discovery_ga4 SET state=?,sessions=?,key_events=?,limited=?,property_id=?,stream_id=?
    WHERE report_end=? AND checked_at=? AND state='checking'`).bind(state, data?.sessions ?? null, data?.events ?? null,
    data?.limited ? 1 : 0, data?.property ?? null, data?.stream ?? null, window.endDate, checked).run();
}
