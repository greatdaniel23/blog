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
sheet.textContent += `
  .alpha-retention{min-width:0}.alpha-retention [data-block]+[data-block]{border-top:1px solid var(--border,#94a3b8);margin-top:.85rem;padding-top:.85rem}
  .alpha-retention dl{display:flex;gap:.6rem 1.4rem;flex-wrap:wrap;margin:.45rem 0}.alpha-retention dl div{display:grid;gap:.1rem}
  .alpha-retention dt,.alpha-retention small{font-size:.75rem;color:var(--muted,inherit)}.alpha-retention dd{margin:0;font-weight:650}
  .alpha-retention .stock-scroll{overflow-x:auto;max-width:100%}.alpha-retention table{width:100%;border-collapse:collapse;font-size:.8rem}
  .alpha-retention th,.alpha-retention td{text-align:start;padding:.35rem .55rem .35rem 0;border-bottom:1px solid var(--border,#94a3b8);vertical-align:top}
  .alpha-retention a{color:var(--primary,LinkText);overflow-wrap:anywhere}.alpha-retention td small{display:block}
  .alpha-retention .stock-pager{display:flex;align-items:center;gap:.55rem;margin:.5rem 0}.alpha-retention .stock-pager button{font:inherit;font-size:.8rem}
`;
document.head.append(sheet);
const views = new Map();
async function api(id, options = {}, offset = 0) {
  const query = id ? '?item_id=' + id : offset ? '?offset=' + offset : '';
  const response = await fetch(endpoint + query, { credentials: 'same-origin', cache: 'no-store', ...options });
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
const results = { indexed:'Terindeks', not_indexed:'Belum terindeks', other_canonical:'Google memilih URL kanonis lain', unknown:'Belum dapat dipastikan' };
const stockLabels = { pending:'Siap distribusi', awaiting:'Menunggu verifikasi akhir', needs_review:'Perlu ditinjau ulang' };
function block(title) {
  const node = el('section'); node.dataset.block = ''; node.setAttribute('aria-label',title); node.append(el('h3',title)); return node;
}
function stats(pairs) {
  const list = el('dl');
  for (const [label,value] of pairs) {
    const part = el('div'); part.append(el('dt',label),el('dd',String(value))); list.append(part);
  }
  return list;
}
function table(headings,rows) {
  const wrap = el('div'); wrap.className = 'stock-scroll';
  const grid = el('table'), header = grid.createTHead().insertRow(), body = grid.createTBody();
  for (const title of headings) { const cell=el('th',title);cell.scope='col';header.append(cell); }
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) row.insertCell().append(value instanceof Node ? value : String(value));
  }
  wrap.append(grid); return wrap;
}
function fold(key,title,open) {
  const details = el('details'); details.dataset.fold=key; details.open=open; details.append(el('summary',title)); return details;
}
function article(row) {
  const a=el('a',row.slug); a.href='https://alphadigitalagency.id/blog/'+encodeURIComponent(row.slug);
  a.target='_blank'; a.rel='noopener noreferrer'; return a;
}
function gscPanel(data, expanded) {
  const { gsc, sync, policy:p } = data;
  const panel=block('Sinyal indeks Google Search Console');
  const connection = sync.status==='ready' && !gsc.fresh ? 'Sinyal kedaluwarsa' : (statuses[sync.status]||'Belum tersedia');
  panel.append(el('p', connection + ' · ' + (sync.property||'Properti Alpha belum terkonfirmasi') + ' · Respons GSC terakhir ' + stamp(sync.last_success)));
  panel.append(stats([['URL publikasi dipantau',gsc.tracked],['Terindeks',gsc.indexed],['Menunggu indeks',gsc.tracked-gsc.indexed],['Melewati '+p.normal_hours+' jam',gsc.overdue]]));
  panel.append(el('p',reasons[p.reason] || reasons.collecting));
  if (gsc.urls.length) {
    const details=fold('inspections','Hasil URL Inspection per bahasa',expanded);
    details.append(table(['Bahasa','URL','Status Google','Terakhir diperiksa','Waktu hingga terkonfirmasi'],gsc.urls.map(row=>[
      row.language.toUpperCase(),article(row),results[row.result]||'Menunggu pemeriksaan pertama',stamp(row.last_checked),
      row.first_indexed!=null ? duration(row.first_indexed-row.published_at) : 'Menunggu'
    ]))); panel.append(details);
  } else panel.append(el('p','Waktu menuju indeks akan terlihat setelah publikasi pertama dari gudang.'));
  if (gsc.samples.length) {
    const details=fold('samples','Sampel URL yang sudah terbit',expanded || !gsc.urls.length);
    details.append(table(['Bahasa','URL','Status Google','Diperiksa'],gsc.samples.map(row=>[
      row.language.toUpperCase(),article(row),results[row.result]||'Belum dapat dipastikan',stamp(row.checked_at)
    ]))); panel.append(details);
  }
  return panel;
}
function duration(seconds) {
  if (seconds<3600) return Math.max(0,Math.round(seconds/60))+' menit';
  return new Intl.NumberFormat('id-ID',{maximumFractionDigits:1}).format(seconds/3600)+' jam';
}
function warehousePanel(view,data) {
  const w=data.warehouse,p=data.policy;
  const panel=block('Gudang konten terverifikasi');
  panel.append(stats([['Siap distribusi',w.stocked],['Menunggu verifikasi akhir',w.awaiting],['Perlu ditinjau ulang',w.review],['Terbit hari ini (WITA)',data.today.used+' / '+p.daily_limit]]));
  panel.append(el('p','Produksi mengikuti target pilar '+w.weekly_target+' artikel per minggu. Distribusi mengambil pasangan Indonesia–Inggris tertua yang siap setiap sekitar '+duration(w.interval_seconds)+'.'));
  if (w.stocked) panel.append(el('p','Distribusi paling awal '+stamp(w.next_at)+'.'));
  if (!w.total) { panel.append(el('p','Gudang kosong. Setelah semua pemeriksaan lulus, editor dapat menyimpan pasangan artikel dari tahap Publish.')); return panel; }
  const rows=w.items.map(item=>{
    const title=el('span', item.title), id='CW-'+String(item.work_item_id).padStart(6,'0');
    title.append(el('small',id));
    const status=el('span',stockLabels[item.state]||item.state);
    if(item.note) status.append(el('small',item.note));
    return [title,status,item.created_at ? stamp(item.created_at) : 'Menunggu verifikasi'];
  });
  panel.append(table(['Artikel','Status','Pengajuan terakhir'],rows));
  if (w.total>w.page_size || w.offset) {
    const nav=el('div');nav.className='stock-pager';
    function button(label, offset, disabled) {
      const b=el('button',label);b.type='button';b.disabled=disabled;
      b.addEventListener('click',()=>{view.offset=offset;void refresh(view);}); return b;
    }
    nav.append(button('Sebelumnya',Math.max(0,w.offset-w.page_size),!w.offset),
      el('small',(w.offset+1)+'–'+Math.min(w.offset+w.page_size,w.total)+' dari '+w.total),
      button('Berikutnya',w.offset+w.page_size,w.offset+w.page_size>=w.total));panel.append(nav);
  }
  return panel;
}
function display(view, data) {
  const {policy:p,today,item}=data, nodes=[];
  if(view.kind==='inspector'){
    if(item?.status==='pending') nodes.push(el('strong','Tersimpan di gudang'),el('p',item.note||'Kedua versi telah diverifikasi. Scheduler akan memeriksa versi dan bukti sekali lagi saat giliran distribusi.'));
    else if(item?.status==='needs_review') nodes.push(el('strong','Perlu ditinjau ulang'),el('p',item.note));
    view.box.hidden=!nodes.length;
  } else if(view.kind==='board'){
    nodes.push(warehousePanel(view,data),gscPanel(data,false));
  } else if(view.kind==='overview'){
    nodes.push(gscPanel(data,true));
  } else {
    const summary=block('Retention Schedule');
    summary.append(el('strong',today.used+' dari '+p.daily_limit+' artikel terbit hari ini (WITA) · '+today.queued+' di gudang.'),
      el('p',p.healthy_days+'/'+p.required_days+' hari kuota penuh dengan indeks kedua bahasa terkonfirmasi dalam '+p.normal_hours+' jam.'));
    nodes.push(summary,gscPanel(data,false));
  }
  const folded=new Map([...view.body.querySelectorAll('[data-fold]')].map(n=>[n.dataset.fold,n.open]));
  for(const node of nodes) for(const d of node.querySelectorAll('[data-fold]')) if(folded.has(d.dataset.fold)) d.open=folded.get(d.dataset.fold);
  view.body.replaceChildren(...nodes);
  if(view.kind==='schedule' && data.can_configure && !view.box.querySelector('details form')) view.box.append(settings(view,data));
}
async function refresh(view) {
  if (view.busy || !view.box.isConnected) return;
  view.busy = true;
  try {
    let data=await api(view.id,{},view.offset);
    if (data.warehouse && view.offset && !data.warehouse.items.length) { view.offset=0; data=await api(view.id); }
    if (view.box.isConnected) display(view,data);
  }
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
  box.setAttribute('aria-label', ({board:'Gudang dan distribusi',overview:'Pengindeksan blog',inspector:'Status gudang',schedule:'Retention Schedule'})[kind]);
  const body = el('div', 'Memuat jadwal…'); box.append(body);
  if (kind === 'inspector') box.hidden = true;
  if (kind === 'inspector') anchor.prepend(box); else anchor.after(box);
  const view = { kind, anchor, id, box, body, offset:0 };
  views.set(kind, view); void refresh(view);
}
function scan() {
  const heading = [...document.querySelectorAll('h2')].find(h => h.textContent.includes('Pillar Schedule & SEO Config'));
  mount('schedule', heading, 0);
  const board = document.querySelector('.content-board-shell[aria-labelledby]');
  mount('board',board?.querySelector('.content-board-heading'),0);
  const overview=[...document.querySelectorAll('main h1')].find(h=>h.textContent.trim()==='Website Command Center');
  mount('overview',overview?.parentElement?.parentElement?.parentElement,0);
  const inspector = board?.querySelector('.board-inspector');
  const select=inspector?.querySelector('.inspector-footer select');
  const option=select?.querySelector('option[value="publish_twins"]');
  if(option && option.textContent!=='Verifikasi dan simpan ke gudang') option.textContent='Verifikasi dan simpan ke gudang';
  const submit=inspector?.querySelector('.inspector-footer button.board-primary-button');
  if(select?.value==='publish_twins' && submit && !submit.disabled && submit.textContent!=='Simpan ke gudang') {
    submit.textContent='Simpan ke gudang'; submit.dataset.stockAction='1';
  } else if (select?.value!=='publish_twins' && submit?.dataset.stockAction) {
    if(submit.textContent==='Simpan ke gudang') submit.textContent='Submit verified transition';
    delete submit.dataset.stockAction;
  }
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
document.addEventListener('change',event=>{ if(event.target.matches?.('.inspector-footer select')) requestAnimationFrame(scan); });
document.addEventListener('click', event => {
  if (event.target.closest?.('.inspector-footer button')) { setTimeout(refreshAll, 900); setTimeout(refreshAll, 3500); }
});
setInterval(refreshAll, 30000);
