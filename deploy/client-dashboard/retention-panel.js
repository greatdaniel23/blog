const endpoint = '/api/website/retention-schedule';
const reasons = {
  collecting: 'Menunggu hari dengan kuota penuh dan konfirmasi indeks kedua versi.',
  awaiting_inspection: 'Menunggu pemeriksaan pertama Google Search Console.',
  signal_unavailable: 'Sinyal Google Search Console belum tersedia atau sudah kedaluwarsa.',
  index_delayed: 'Google masih melaporkan URL belum terindeks setelah batas waktu.',
  unconfirmed: 'Ada URL yang melewati batas waktu tanpa konfirmasi indeks.',
  recovering: 'Menunggu hari dengan indeks tepat waktu setelah keterlambatan atau perubahan URL.',
  raised: 'Kuota naik satu artikel setelah target pengindeksan tercapai.'
};
const statuses = {
  ready: 'Terhubung', waiting: 'Menunggu pemeriksaan', access_denied: 'Akses properti ditolak',
  auth_unavailable: 'Otorisasi Google belum tersedia', rate_limited: 'Kuota API Google tercapai',
  provider_error: 'Pemeriksaan gagal', inconclusive: 'Hasil pemeriksaan belum pasti'
};
const stamp = seconds => seconds ? new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Makassar', dateStyle: 'short', timeStyle: 'short'
}).format(new Date(seconds * 1000)) + ' WITA' : 'Belum ada';
const el = (tag, content) => {
  const node = document.createElement(tag);
  if (content != null) node.textContent = content;
  return node;
};
const sheet = el('style');
sheet.textContent = `
  .alpha-retention{padding:.9rem 1rem;border:1px solid var(--border,#94a3b8);border-radius:.5rem;margin:0 0 1rem;color:inherit;background:var(--surface,transparent)}
  .alpha-retention h3{font-size:.98rem;margin:0 0 .55rem}.alpha-retention p{font-size:.84rem;margin:.35rem 0;line-height:1.45}
  .alpha-retention summary{cursor:pointer;font-size:.83rem;margin-top:.65rem}.alpha-retention form{display:flex;flex-wrap:wrap;align-items:end;gap:.65rem;margin:.7rem 0}
  .alpha-retention label{display:grid;gap:.2rem;font-size:.8rem}.alpha-retention input{max-width:7rem;padding:.35rem;color:inherit;background:transparent;border:1px solid var(--border,#94a3b8);border-radius:.25rem}
  .alpha-retention button{padding:.35rem .7rem;cursor:pointer}.alpha-retention [role=status]{font-size:.8rem}
`;
document.head.append(sheet);
const views = new Map();
async function api(id, options = {}) {
  const response = await fetch(endpoint + (id ? '?item_id=' + id : ''), { credentials: 'same-origin', cache: 'no-store', ...options });
  if (!response.ok) throw Error('Jadwal belum dapat dimuat (' + response.status + ').');
  return (await response.json()).data;
}
function settings(view, data) {
  const details = el('details');
  details.append(el('summary', 'Atur ambang kenaikan kuota'));
  const form = el('form');
  function input(label, value, min, max) {
    const wrap = el('label', label);
    const field = el('input');
    Object.assign(field, { type: 'number', min, max, value, required: true, step: '1' });
    wrap.append(field); form.append(wrap); return field;
  }
  const hours = input('Target waktu indeks (jam)', data.policy.normal_hours, 6, 168);
  const days = input('Hari kuota penuh', data.policy.required_days, 1, 14);
  const save = el('button', 'Simpan');
  save.type = 'submit';
  const note = el('span'); note.setAttribute('role', 'status');
  form.append(save, note);
  form.addEventListener('submit', async event => {
    event.preventDefault(); save.disabled = true;
    try {
      await api(0, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ normal_hours: hours.valueAsNumber, required_days: days.valueAsNumber }) });
      note.textContent = 'Tersimpan.'; await refresh(view);
    } catch (error) { note.textContent = error.message; }
    finally { save.disabled = false; }
  });
  details.append(form); return details;
}
function display(view, data) {
  const { policy: p, sync, today, item } = data;
  const nodes = [];
  const summary = today.used + ' dari ' + p.daily_limit + ' artikel terbit hari ini (WITA) · ' + today.queued + ' dalam antrean.';
  if (view.kind === 'inspector') {
    if (item?.status === 'pending') nodes.push(el('strong', 'Menunggu giliran terbit'), el('p', summary),
      el('p', item.note || 'Persetujuan sudah tersimpan. Sistem akan menerbitkan pasangan ID dan EN saat kuota tersedia.'));
    else if (item?.status === 'needs_review') nodes.push(el('strong', 'Perlu ditinjau kembali'), el('p', item.note));
    view.box.hidden = !nodes.length;
  } else {
    nodes.push(el('h3', 'Retention Schedule'), el('strong', summary));
    if (view.kind === 'schedule') {
      nodes.push(el('p', reasons[p.reason] || reasons.collecting),
        el('p', p.healthy_days + '/' + p.required_days + ' hari memenuhi target indeks ' + p.normal_hours +
          ' jam untuk kedua bahasa. ' + p.overdue_urls + ' URL melewati target dan belum terkonfirmasi.'),
        el('p', 'GSC URL Inspection · ' + (statuses[sync.status] || statuses.waiting) + ' · Pemeriksaan terakhir berhasil ' + stamp(sync.last_success)));
    }
  }
  view.body.replaceChildren(...nodes);
  if (view.kind === 'schedule' && data.can_configure && !view.box.querySelector('details')) view.box.append(settings(view, data));
}
async function refresh(view) {
  if (view.busy || !view.box.isConnected) return;
  view.busy = true;
  try { const data = await api(view.id); if (view.box.isConnected) display(view, data); }
  catch (error) { if (view.kind !== 'inspector') view.body.textContent = error.message; }
  finally { view.busy = false; }
}
function mount(kind, anchor, id) {
  const old = views.get(kind);
  if (old?.box.isConnected && old.anchor === anchor && old.id === id) return;
  old?.box.remove();
  views.delete(kind);
  if (!anchor) return;
  const box = el('section'); box.className = 'alpha-retention';
  box.setAttribute('aria-label', 'Retention Schedule');
  const body = el('div', 'Memuat jadwal…'); box.append(body);
  if (kind === 'inspector') box.hidden = true;
  if (kind === 'schedule') anchor.after(box); else anchor.prepend(box);
  const view = { kind, anchor, id, box, body };
  views.set(kind, view); void refresh(view);
}
function scan() {
  const heading = [...document.querySelectorAll('h2')].find(h => h.textContent.includes('Pillar Schedule & SEO Config'));
  mount('schedule', heading, 0);
  const board = document.querySelector('.content-board-shell[aria-labelledby]');
  mount('board', board, 0);
  const inspector = board?.querySelector('.board-inspector');
  const match = /^CW-(\d+)$/.exec(inspector?.querySelector('.inspector-header > div > span')?.textContent.trim() || '');
  mount('inspector', match ? inspector.querySelector('.inspector-body') : null, match ? Number(match[1]) : 0);
}
let scheduled = false;
new MutationObserver(() => {
  if (!scheduled) { scheduled = true; requestAnimationFrame(() => { scheduled = false; scan(); }); }
}).observe(document.body, { childList: true, subtree: true });
scan();
function refreshAll() { if (!document.hidden) for (const view of views.values()) void refresh(view); }
document.addEventListener('visibilitychange', refreshAll);
document.addEventListener('click', event => {
  if (event.target.closest?.('.inspector-footer button')) { setTimeout(refreshAll, 900); setTimeout(refreshAll, 3500); }
});
setInterval(refreshAll, 30000);
