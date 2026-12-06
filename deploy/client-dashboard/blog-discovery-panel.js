const labels = ['Write', 'Publish', 'Index', 'Rank', 'Visit', 'Convert'];
const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const date = value => new Intl.DateTimeFormat('id-ID', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
}).format(new Date(value + 'T00:00:00Z'));

function conversionCard({ latest, measured }, endDate) {
  if (measured) {
    const period = date(measured.report_start) + ' – ' + date(measured.report_end);
    let detail = 'GA4 · ' + number.format(measured.sessions) + ' sesi masuk via artikel\n' + period;
    if (measured.report_end !== endDate) detail += '\nData terakhir yang tersedia';
    if (measured.limited) detail += '\nCakupan laporan dibatasi GA4';
    return [number.format(measured.key_events) + ' peristiwa kunci', detail];
  }
  const states = {
    checking: 'Sinkronisasi GA4 berjalan', access_denied: 'Akses GA4 ditolak',
    no_site_traffic: 'Belum ada data kunjungan situs di GA4', no_key_events: 'Peristiwa kunci GA4 belum disetel',
    property_unverified: 'Tag blog belum cocok dengan properti GA4', provider_error: 'Laporan GA4 belum tersedia',
  };
  return [states[latest?.state] || 'Menunggu laporan GA4', 'Peristiwa kunci dari sesi yang dimulai di artikel'];
}

export function journeyCards({ posts, search, conversion, endDate }) {
  const gsc = search?.date ? 'GSC · cuplikan ' + date(search.date) : 'Menunggu cuplikan Search Console';
  return {
    Write: [posts ? number.format(posts.total) + ' artikel' : 'Data belum tersedia', 'Artikel dan draf di basis data blog'],
    Publish: [posts ? number.format(posts.live) + ' terbit' : 'Data belum tersedia', 'Artikel publik di\nalphadigitalagency.id'],
    Index: [search?.date ? '≥ ' + number.format(search.observed) + ' artikel' : 'Belum terukur',
      'Terlihat di hasil Google selama 28 hari\n' + gsc],
    Rank: [search?.date ? number.format(search.top_ten) + ' di 10 besar' : 'Belum terukur',
      search?.date ? number.format(search.impressions) + ' tayangan · ' +
        (search.position == null ? 'posisi belum tersedia' : 'posisi rata-rata ' + number.format(search.position)) +
        '\n' + gsc : gsc],
    Visit: [posts ? number.format(posts.views) + ' tampilan' : 'Belum terukur',
      'Tampilan halaman artikel terbit\nPenghitung blog · kumulatif'],
    Convert: conversionCard(conversion || {}, endDate),
  };
}

// The dashboard mounts the Journey card when its tab opens and unmounts it
// on navigation. Reuse its existing six cards, scroll behavior and styling.
function mountedCards() {
  const heading = [...document.querySelectorAll('h1,h2,h3,h4')].find(el => el.textContent.trim().endsWith('Blog Discovery Journey'));
  if (!heading) return null;
  const chart = heading?.nextElementSibling;
  const cards = new Map();
  for (const el of chart?.querySelectorAll('div,span,strong') || []) {
    const label = el.textContent.trim();
    if (el.children.length || !labels.includes(label)) continue;
    const detail = el.nextElementSibling, stat = detail?.nextElementSibling;
    if (detail && stat) cards.set(label, { detail, stat });
  }
  if (cards.size === labels.length) return { chart, cards };
  // Older layouts can place the same heading above different card markup.
  // Keep other sections intact and install a semantic list for these stages.
  const list = document.createElement('dl');
  list.style.cssText = 'display:flex;flex-wrap:wrap;gap:1rem;margin:.75rem 0';
  for (const name of labels) {
    const group = document.createElement('div'), label = document.createElement('dt');
    const stat = document.createElement('dd'), detail = document.createElement('dd');
    label.textContent = name;
    stat.style.cssText = 'font-weight:700;margin:0';
    detail.style.cssText = 'font-size:.75rem;margin:0;white-space:pre-line;color:var(--muted)';
    group.append(label, stat, detail);
    list.append(group);
    cards.set(name, { detail, stat });
  }
  if (chart && labels.every(name => chart.textContent.includes(name))) chart.style.display = 'none';
  heading.after(list);
  return { chart: list, cards };
}

export function mountJourney() {
  let mounted, scheduled = false;
  function display(target, values) {
    for (const [name, [value, detail]] of Object.entries(values)) {
      const card = target.cards.get(name);
      card.stat.textContent = value;
      card.detail.textContent = detail;
    }
  }
  async function update(target) {
    try {
      const res = await fetch('/api/website/blog-discovery', { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) throw new Error('report');
      const report = await res.json();
      if (!target.chart.isConnected) return;
      if (!report.data) throw new Error('report');
      display(target, journeyCards(report.data));
    } catch {
      if (!target.chart.isConnected) return;
      display(target, Object.fromEntries(labels.map(k => [k, ['Gagal memuat', 'Laporan blog belum dapat diambil']])));
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Coba muat ulang';
      retry.addEventListener('click', () => { retry.remove(); update(target); });
      target.cards.get('Convert').detail.append(document.createElement('br'), retry);
    }
  }
  function inspect() {
    scheduled = false;
    if (mounted?.chart.isConnected && mounted.cards.get('Convert').stat.isConnected) return;
    mounted = mountedCards();
    if (!mounted) return;
    for (const name of labels.slice(2)) mounted.cards.get(name).stat.textContent = 'Memuat…';
    update(mounted);
  }
  const observer = new MutationObserver(() => {
    if (!scheduled && !(mounted?.chart.isConnected && mounted.cards.get('Convert').stat.isConnected)) {
      scheduled = true;
      queueMicrotask(inspect);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  inspect();
}

if (typeof document !== 'undefined') mountJourney();
