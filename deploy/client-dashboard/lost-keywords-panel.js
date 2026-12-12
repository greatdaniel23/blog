import {el} from './editorial-navigation.js';

const endpoint = '/api/website/gsc_detect_lost_keywords';
const classifications = {
  LOST: 'Hilang', DECLINING: 'Menurun', RANKING_LOST: 'Peringkat turun',
  EXPOSURE_LOST: 'Impresi turun', TRANSFERRED: 'Berpindah URL', RECOVERED: 'Muncul kembali',
  RETAINED: 'Bertahan', NEW: 'Baru teramati', INSUFFICIENT_DATA: 'Data terbatas',
};
const syncMessages = {
  waiting: 'Menunggu sinkronisasi GSC pertama.',
  syncing: 'Riwayat kueri sedang diambil dari Google Search Console.',
  auth_unavailable: 'Otorisasi Google belum tersedia.',
  access_denied: 'Google menolak akses ke properti Alpha.',
  rate_limited: 'Kuota Google tercapai. Sinkronisasi akan dicoba kembali.',
  no_recent_final_data: 'Google belum menyediakan tanggal final yang cukup baru.',
  row_cap: 'Batas baris harian Google tercapai. Periode ini belum lengkap.',
  incomplete: 'Masih ada tanggal yang belum selesai dikumpulkan.',
  stale: 'Pembaruan terlambat. Laporan memakai periode terakhir yang tersedia.',
  invalid_data: 'Format data dari Google belum dapat diproses.',
  provider_error: 'Pengambilan data GSC belum berhasil. Sinkronisasi akan dicoba kembali.',
};
const numeric = new Intl.NumberFormat('id-ID', {maximumFractionDigits: 1});
const dates = new Intl.DateTimeFormat('id-ID', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'});
const metric = value => value == null ? '—' : numeric.format(value);
const percent = value => value == null ? '—' : metric(value * 100) + '%';
function date(value) {
  const time = new Date(value);
  return value != null && Number.isFinite(time.getTime()) ? dates.format(time) : '—';
}

function button(label, className) {
  const node = el('button', label, className);
  node.type = 'button';
  return node;
}
function pageLink(url, label, className) {
  const a = el('a', label || url, className);
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.title = label && label !== url ? label + ' · ' + url : url;
  return a;
}
async function read(params, signal) {
  const res = await fetch(endpoint + '?' + params, {credentials: 'same-origin', cache: 'no-store', signal});
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    throw new Error(data?.error?.message || (typeof data?.error === 'string' && data.error) ||
      (res.status === 403 ? 'Akun ini belum memiliki akses baca editorial.' : 'Laporan belum dapat dibaca.'));
  }
  return data;
}

function overview(selectGroup) {
  const cards = el('div', null, 'kw-cards');
  cards.setAttribute('role', 'group');
  cards.setAttribute('aria-label', 'Ringkasan pasangan kueri dan URL');
  const groups = [
    ['candidates', 'Kandidat optimasi', data => data.candidates],
    ['TRANSFERRED', 'Berpindah URL', data => data.counts.TRANSFERRED],
    ['all', 'Pasangan kueri–URL', data => data.total],
  ];
  const metrics = groups.map(([key, label, value]) => {
    const card = button(null, 'kw-card');
    const count = el('strong');
    card.append(el('span', label), count);
    card.onclick = () => selectGroup(key);
    cards.append(card);
    return {card, key, count, value};
  });
  const periods = el('div', null, 'kw-periods');
  const first = el('strong'), second = el('strong'), property = el('span');
  for (const [label, value] of [['Periode awal', first], ['Periode akhir', second]]) {
    const item = el('div', null, 'kw-period');
    item.append(el('span', label), value);
    periods.append(item);
  }
  const source = el('div', null, 'kw-source');
  source.append(el('strong', 'Data final GSC'), property);
  periods.append(source);
  const node = el('div', null, 'kw-overview');
  node.hidden = true;
  node.append(cards, periods);
  return {node, update(data, group) {
    node.hidden = false;
    for (const {card, key, count, value} of metrics) {
      count.textContent = metric(value(data));
      card.setAttribute('aria-pressed', String(key === group));
    }
    const p = data.period;
    first.textContent = dates.formatRange(new Date(p.baseline_start), new Date(p.baseline_end));
    second.textContent = dates.formatRange(new Date(p.comparison_start), new Date(p.end));
    property.textContent = (data.sync.property || '').replace(/^sc-domain:/, '');
  }};
}

function field(label, name, type, initial = '') {
  const wrap = el('label', null, 'kw-field'), input = el('input');
  input.name = name;
  input.type = type;
  input.defaultValue = initial;
  wrap.append(el('span', label), input);
  return {wrap, input};
}
function filters() {
  const form = el('form', null, 'kw-form');
  const query = field('Cari kueri atau URL', 'q', 'search');
  query.wrap.classList.add('kw-search');
  query.input.placeholder = 'Cari kueri atau URL';
  const classification = el('select');
  classification.name = 'classification';
  for (const [key, label] of Object.entries({candidates: 'Kandidat optimasi', all: 'Semua pasangan', ...classifications})) {
    classification.add(new Option(label, key));
  }
  const group = el('label', null, 'kw-group');
  const label = el('span', 'Klasifikasi', 'kw-sr');
  label.id = 'kw-classification-label';
  classification.setAttribute('aria-labelledby', label.id);
  group.append(label, classification);
  const apply = button('Terapkan filter', 'kw-primary');
  apply.type = 'submit';
  const more = el('fieldset', null, 'kw-advanced');
  more.id = 'kw-detection-parameters';
  more.hidden = true;
  more.append(el('legend', 'Parameter deteksi', 'kw-sr'));
  for (const [name, label, value, min, max] of [
    ['lookback_days', 'Riwayat (hari)', 180, 2, 180],
    ['baseline_days', 'Periode awal (hari)', 28, 1, 179],
    ['comparison_days', 'Periode akhir (hari)', 28, 1, 179],
    ['minimum_impressions', 'Minimum impresi', 10, 1, 1000000],
    ['minimum_visibility_days', 'Minimum hari terlihat', 3, 1, 180],
    ['lost_days', 'Hari tanpa impresi', 14, 1, 180],
    ['drop_percent', 'Ambang penurunan (%)', 70, 1, 100],
    ['ranking_loss_positions', 'Penurunan posisi', 3, 1, 100],
  ]) {
    const {wrap, input} = field(label, name, 'number', value);
    Object.assign(input, {min, max, required: true});
    more.append(wrap);
  }
  const path = field('Path halaman', 'page_filter', 'text', '/blog/');
  path.input.required = true;
  path.input.maxLength = 200;
  const brand = el('label', null, 'kw-brand'), check = el('input');
  check.type = 'checkbox';
  check.name = 'exclude_brand';
  check.defaultChecked = true;
  brand.append(check, 'Kecualikan kueri merek Alpha');
  more.append(path.wrap, brand);
  const toggle = button('Parameter deteksi', 'kw-settings');
  toggle.setAttribute('aria-controls', more.id);
  function expand(open) {
    more.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }
  expand(false);
  toggle.onclick = () => expand(more.hidden);
  form.addEventListener('invalid', event => {
    if (more.contains(event.target)) expand(true);
  }, true);
  const meta = el('div', null, 'kw-filter-meta');
  const order = el('span', 'Estimasi kehilangan impresi terbesar tampil lebih dulu.');
  const reset = button('Atur ulang', 'kw-reset');
  meta.append(order, reset);
  form.append(query.wrap, group, more, apply, meta);
  return {form, classification, toggle, order, reset};
}

function settings(form) {
  const params = new URLSearchParams(new FormData(form));
  params.set('exclude_brand', String(form.elements.exclude_brand.checked));
  params.set('impression_drop_threshold', String(Number(params.get('drop_percent')) / 100));
  params.delete('drop_percent');
  return params;
}
function metricList(entries) {
  const list = el('dl', null, 'kw-facts');
  for (const [term, value] of entries) {
    const item = el('div');
    item.append(el('dt', term), el('dd', value));
    list.append(item);
  }
  return list;
}
function evidence(row, data, signal) {
  const box = el('div', null, 'kw-evidence');
  const heading = el('h3', 'Bukti perubahan');
  const source = el('div', null, 'kw-evidence-source');
  source.append(el('span', 'Halaman sumber'), pageLink(row.source_url, row.source_url));
  box.append(heading, source);
  const compare = el('div'), table = el('table', null, 'kw-comparison');
  table.createCaption().textContent = 'Perbandingan periode';
  const header = table.createTHead().insertRow();
  for (const label of ['Metrik', 'Awal', 'Akhir']) {
    const th = el('th', label);
    th.scope = 'col';
    header.append(th);
  }
  const body = table.createTBody();
  for (const [label, key, format] of [
    ['Impresi', 'impressions', metric], ['Klik', 'clicks', metric], ['CTR', 'ctr', percent],
    ['Posisi rata-rata', 'position', metric], ['Hari terlihat', 'days', metric],
  ]) {
    const tr = body.insertRow(), th = el('th', label);
    th.scope = 'row';
    tr.append(th);
    tr.insertCell().textContent = format(row.baseline[key]);
    tr.insertCell().textContent = format(row.current[key]);
  }
  compare.append(table);
  if (row.candidate) {
    const loss = el('p', 'Estimasi kehilangan ');
    loss.append(el('strong', metric(row.priority) + ' impresi'), ' pada periode akhir.');
    compare.append(loss);
  }
  if (row.classification === 'EXPOSURE_LOST') compare.append(el('p', 'Impresi turun sementara peringkat tetap stabil.'));
  const history = el('div');
  const confidence = {HIGH: 'Tinggi', MEDIUM: 'Sedang', LOW: 'Rendah'};
  history.append(el('h4', 'Riwayat visibilitas'), metricList([
    ['Pertama terlihat', date(row.first_seen)], ['Terakhir terlihat', date(row.last_seen)],
    ['Umur pengamatan', metric(row.keyword_age) + ' hari'], ['Terlihat dalam riwayat', metric(row.visibility_days) + ' hari'],
    ['Puncak impresi/hari', metric(row.peak_impressions)], ['CTR historis', percent(row.historical_ctr)],
    ['Publikasi artikel', row.published_date ? date(row.published_date) : 'Belum terpetakan'], ['Keyakinan', confidence[row.confidence]],
  ]));
  const columns = el('div', null, 'kw-evidence-grid');
  columns.append(compare, history);
  box.append(columns);
  const urls = el('section', null, 'kw-urls');
  urls.append(el('h4', 'URL lain untuk kueri ini'));
  if (row.alternative_urls.length) {
    const list = el('ul');
    for (const other of row.alternative_urls) {
      const item = el('li');
      item.append(pageLink(other.url), el('span', metric(other.baseline.impressions) + ' → ' + metric(other.current.impressions) + ' impresi'));
      if (other.gained_visibility) item.append(el('strong', 'Visibilitas meningkat'));
      list.append(item);
    }
    urls.append(list);
  } else {
    urls.append(el('p', 'GSC belum mencatat impresi pada URL lain untuk kueri ini di periode akhir.'));
  }
  let inspection = row.inspection;
  const canonical = el('p');
  canonical.setAttribute('role', 'status');
  function showInspection() {
    if (!inspection) {
      canonical.textContent = 'Canonical halaman sumber belum diperiksa.';
      return;
    }
    canonical.textContent = 'Canonical pilihan Google · ' + (inspection.google_canonical || 'Belum dilaporkan') +
      ' · ' + date(inspection.inspected_at * 1000);
    if (inspection.google_canonical && inspection.google_canonical !== row.source_url) canonical.append(' · Periksa penggabungan URL sebelum mengubah artikel.');
  }
  showInspection();
  const inspect = button('Periksa canonical'), download = button('Unduh bukti (JSON)');
  inspect.onclick = async () => {
    inspect.disabled = true;
    canonical.textContent = 'Memeriksa URL di Google…';
    try {
      const result = await read(new URLSearchParams({inspect: row.source_url}), signal);
      if (signal.aborted) return;
      if (!result.inspection) throw new Error('Hasil inspeksi belum tersedia.');
      inspection = result.inspection;
      showInspection();
    } catch (error) {
      if (!signal.aborted) canonical.textContent = error.message;
    } finally {
      inspect.disabled = false;
    }
  };
  download.onclick = () => {
    const payload = {tool: 'gsc_detect_lost_keywords', property: data.sync.property, period: data.period,
      parameters: data.options, ...row, inspection, review: ['Periksa canonical dan cakupan konten yang sudah tersedia.', 'Pertimbangkan pola musiman dan kueri yang disembunyikan GSC.']};
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json'}));
    const link = el('a');
    link.href = url;
    link.download = 'discovery-kata-kunci.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const actions = el('div', null, 'kw-evidence-actions');
  actions.append(inspect, download);
  box.append(urls, canonical, actions, el('p', 'GSC menyembunyikan sebagian kueri. Pertimbangkan pola musiman saat membandingkan periode.', 'kw-note'));
  return box;
}

function pair(before, after) {
  const values = el('span', null, 'kw-pair');
  values.append(el('span', metric(before)), el('span', '→', 'kw-direction'), el('strong', metric(after)));
  return values;
}
function resultsTable(data, signal) {
  const table = el('table', null, 'kw-table');
  table.setAttribute('role', 'table');
  table.createCaption().append(el('span', 'Hasil per kueri dan halaman. Angka mengikuti urutan periode awal ke akhir.', 'kw-sr'));
  const head = table.createTHead().insertRow();
  for (const label of ['Kueri dan halaman', 'Klasifikasi', 'Impresi', 'Posisi rata-rata', 'Bukti']) {
    const th = el('th', label);
    th.scope = 'col';
    head.append(th);
  }
  const body = table.createTBody();
  for (const [index, row] of data.results.entries()) {
    const tr = body.insertRow();
    tr.className = 'kw-row';
    const query = el('th', null, 'kw-query');
    query.scope = 'row';
    query.append(el('strong', row.keyword), pageLink(row.source_url, row.title || new URL(row.source_url).pathname, 'kw-page-link'));
    tr.append(query);
    const state = tr.insertCell();
    state.className = 'kw-state';
    const chip = el('span', classifications[row.classification], 'kw-chip');
    chip.dataset.state = row.classification;
    state.append(chip, el('span', row.days_missing ? metric(row.days_missing) + ' hari tanpa impresi' : 'Terlihat di akhir periode', 'kw-quiet'));
    const impressions = tr.insertCell();
    impressions.className = 'kw-numbers';
    impressions.append(el('span', 'Impresi', 'kw-mobile-label'), pair(row.baseline.impressions, row.current.impressions));
    if (row.impression_change != null) {
      const change = row.impression_change;
      const delta = el('span', 'Rerata harian ' + (change > 0 ? '+' : '') + percent(change), 'kw-delta');
      delta.title = 'Perubahan rata-rata impresi per hari dari periode awal ke periode akhir';
      delta.dataset.direction = change < 0 ? 'down' : change > 0 ? 'up' : 'flat';
      impressions.append(delta);
    }
    const position = tr.insertCell();
    position.className = 'kw-numbers';
    position.append(el('span', 'Posisi rata-rata', 'kw-mobile-label'), pair(row.baseline.position, row.current.position));
    const action = tr.insertCell(), toggle = button('Lihat bukti', 'kw-disclose');
    action.className = 'kw-action';
    action.append(toggle);
    const expansion = body.insertRow();
    expansion.className = 'kw-expanded';
    expansion.hidden = true;
    expansion.id = 'kw-evidence-' + (data.offset + index);
    const cell = expansion.insertCell();
    cell.colSpan = head.cells.length;
    toggle.setAttribute('aria-controls', expansion.id);
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Lihat bukti untuk ' + row.keyword);
    toggle.onclick = () => {
      if (!cell.hasChildNodes()) cell.append(evidence(row, data, signal));
      const open = expansion.hidden;
      expansion.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.textContent = open ? 'Tutup bukti' : 'Lihat bukti';
      toggle.setAttribute('aria-label', toggle.textContent + ' untuk ' + row.keyword);
      tr.classList.toggle('kw-selected', open);
    };
  }
  return table;
}
function notice(title, message, label, run) {
  const box = el('div', null, 'kw-notice');
  box.append(el('strong', title), el('p', message));
  if (run) {
    const action = button(label);
    action.onclick = run;
    box.append(action);
  }
  return box;
}

export function mountLostKeywords(body) {
  body.classList.add('kw-dashboard');
  const {form, classification, toggle, order, reset} = filters();
  const summary = overview(key => {
    classification.value = key;
    form.requestSubmit();
  });
  const warning = el('p', null, 'kw-warning');
  const report = el('section', null, 'kw-report');
  const top = el('div', null, 'kw-report-head'), title = el('h2', 'Hasil deteksi'), count = el('span', null, 'kw-count');
  title.tabIndex = -1;
  const label = el('div', null, 'kw-report-title');
  label.append(title, count);
  top.append(label, toggle);
  const output = el('div', null, 'kw-output'), live = el('span', null, 'kw-sr');
  live.setAttribute('role', 'status');
  report.append(top, form, output);
  body.append(summary.node, warning, report, live);
  let request, offset = 0;
  const defaults = settings(form).toString();
  let applied = new URLSearchParams(defaults);
  function updateReset() {
    reset.hidden = applied.toString() === defaults && settings(form).toString() === defaults;
  }
  function resetFilters() {
    form.reset();
    form.requestSubmit();
    form.elements.q.focus();
  }
  reset.onclick = resetFilters;
  form.oninput = updateReset;
  form.onchange = updateReset;
  async function load(focusTitle = false) {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const params = new URLSearchParams(applied);
    params.set('offset', offset);
    const group = params.get('classification');
    updateReset();
    order.hidden = true;
    warning.hidden = true;
    count.hidden = true;
    output.setAttribute('aria-busy', 'true');
    live.textContent = 'Memuat data Search Console…';
    output.replaceChildren(el('p', live.textContent, 'kw-loading'));
    if (focusTitle) title.focus();
    try {
      const data = await read(params, controller.signal);
      if (controller.signal.aborted) return;
      const hint = syncMessages[data.sync?.status];
      if (!data.period) {
        summary.node.hidden = true;
        live.textContent = hint || syncMessages.waiting;
        output.replaceChildren(notice('Data belum tersedia', live.textContent, 'Periksa lagi', () => load(true)));
        return;
      }
      summary.update(data, group);
      if (hint) {
        warning.textContent = hint;
        warning.hidden = false;
      }
      count.textContent = metric(data.filtered) + ' pasangan';
      count.hidden = false;
      order.hidden = group !== 'candidates' || data.filtered < 2;
      live.textContent = count.textContent + ' kueri dan URL ditemukan.';
      offset = data.offset;
      if (!data.results.length) {
        const filtered = applied.toString() !== defaults;
        const label = filtered ? 'Atur ulang filter' : 'Lihat semua pasangan';
        const run = filtered ? resetFilters : data.total ? () => { classification.value = 'all'; form.requestSubmit(); } : null;
        output.replaceChildren(notice('Tidak ada hasil', filtered ? 'Tidak ada pasangan kueri–URL yang cocok dengan filter ini.' :
          'Belum ada pasangan kueri–URL yang memenuhi kriteria kandidat optimasi.', label, run));
        return;
      }
      const footer = el('div', null, 'kw-pager');
      footer.append(el('span', metric(offset + 1) + '–' + metric(offset + data.results.length) + ' dari ' + metric(data.filtered)));
      if (data.filtered > data.size) {
        const controls = el('div');
        for (const [label, next, disabled] of [
          ['Sebelumnya', offset - data.size, offset === 0],
          ['Berikutnya', offset + data.size, offset + data.results.length >= data.filtered],
        ]) {
          const step = button(label);
          step.disabled = disabled;
          step.onclick = () => { offset = next; load(true); };
          controls.append(step);
        }
        footer.append(controls);
      }
      output.replaceChildren(resultsTable(data, controller.signal), footer);
    } catch (error) {
      if (controller.signal.aborted) return;
      summary.node.hidden = true;
      live.textContent = error.message;
      output.replaceChildren(notice('Laporan belum tersedia', error.message, 'Coba lagi', () => load(true)));
    } finally {
      if (!controller.signal.aborted) output.setAttribute('aria-busy', 'false');
    }
  }
  form.onsubmit = event => {
    event.preventDefault();
    applied = settings(form);
    offset = 0;
    load();
  };
  load();
  return () => request?.abort();
}
