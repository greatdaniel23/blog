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
sheet.textContent += `
  .alpha-gsc-nav{box-sizing:border-box;display:flex;align-items:center;gap:.6rem;padding:.55rem 1.25rem;width:100%;border-left:3px solid transparent;color:rgba(255,255,255,.76);font:inherit;font-size:.82rem;text-decoration:none}
  .alpha-gsc-nav .material-symbols-outlined{font-size:18px}.alpha-gsc-nav:hover,.alpha-gsc-nav:focus-visible{color:#fff;background:rgba(255,255,255,.08)}
  .alpha-gsc-nav[aria-current=page]{color:#fff;background:rgba(255,255,255,.12);border-color:#60a5fa;font-weight:600}
  html[data-alpha-gsc] .website-command-layout>main:not(.alpha-gsc-page){display:none!important}
  html[data-alpha-gsc] .website-command-sidebar nav button{background:transparent!important;border-color:transparent!important;color:rgba(255,255,255,.7)!important;font-weight:400!important}
  .alpha-retention.alpha-gsc-page{box-sizing:border-box;width:100%;max-width:75rem;margin:0 auto;padding:clamp(1rem,3vw,2rem);background:transparent;border:0}
  .alpha-gsc-page h1{font-size:clamp(1.3rem,2.5vw,1.65rem);line-height:1.2;margin:0 0 .7rem}
  .alpha-gsc-page h2{font-size:1.05rem;margin:0 0 .7rem}.alpha-gsc-page .alpha-gsc-actions{padding:1rem;margin:1rem 0;background:var(--surface);border:1px solid var(--border,#94a3b8);border-radius:.5rem}
  .alpha-gsc-actions ol{padding-inline-start:1.35rem;margin:0}.alpha-gsc-actions li+li{margin-top:.8rem}.alpha-gsc-actions p{max-width:78ch}.alpha-gsc-actions a{display:inline-block;margin-right:.75rem;font-size:.84rem}
  .alpha-gsc-page summary{font-weight:600;margin:.8rem 0 .35rem}
  @media(max-width:767px){.alpha-gsc-nav{width:auto;min-height:44px;padding:.55rem .75rem;border-left:0;border-bottom:3px solid transparent;white-space:nowrap}}
`;
document.head.append(sheet);
const views = new Map();
async function api(id, options = {}, offset = 0) {
  const query = id ? '?item_id=' + id : offset ? '?offset=' + offset : '';
  const response = await fetch(endpoint + query, { credentials: 'same-origin', cache: 'no-store', ...options });
  if (!response.ok) {
    const error=Error('Jadwal belum dapat dimuat (' + response.status + ').');
    error.status=response.status; throw error;
  }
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
function gscAddress(active) {
  const url=new URL(location.href);
  if (active) url.searchParams.set('tab','gsc'); else url.searchParams.delete('tab');
  url.hash='';
  return url;
}
function taskList(tasks,property) {
  const section=el('section'); section.className='alpha-gsc-actions';
  section.append(el('h2','To-do'));
  const list=el('ol');
  for (const task of tasks) {
    const li=el('li');
    li.append(el('strong',task.title),el('p',task.text));
    if (task.next_at) li.append(el('p','Jadwal paling awal '+stamp(task.next_at)+'.'));
    if (task.slug) li.append(article(task));
    if (task.action==='console') {
      const link=el('a','Buka Search Console');
      const url=new URL('https://search.google.com/search-console');
      url.searchParams.set('resource_id',property==='sc-domain:alphadigitalagency.id' ? property : 'https://alphadigitalagency.id/');
      link.href=url.href; link.target='_blank'; link.rel='noopener noreferrer'; li.append(link);
    } else if (task.action==='board') {
      const link=el('a','Buka Content Board'); link.href=gscAddress(false).href; link.dataset.alphaBoard=''; li.append(link);
    }
    list.append(li);
  }
  section.append(list); return section;
}
const languageLabel=value=>value ? String(value).toUpperCase() : 'Belum tercatat';
function gscPanel(data) {
  const { gsc, sync, policy:p }=data;
  const panel=el('div');
  const connection=sync.status==='ready' && !gsc.fresh ? 'Sinyal kedaluwarsa' : (statuses[sync.status]||'Belum tersedia');
  panel.append(el('p',connection+' · '+(sync.property||'Properti Alpha belum terkonfirmasi')+' · Respons GSC terakhir '+stamp(sync.last_success)));
  panel.append(stats([['URL publikasi dipantau',gsc.tracked],['Terindeks',gsc.indexed],['Menunggu indeks',gsc.tracked-gsc.indexed],['Melewati '+p.normal_hours+' jam',gsc.overdue],['Kuota harian',p.daily_limit+' artikel']]));
  panel.append(el('p',reasons[p.reason]||reasons.collecting),taskList(gsc.tasks,sync.property));
  if (gsc.urls.length) {
    const details=fold('inspections','Hasil URL Inspection per bahasa',true);
    details.append(table(['Bahasa','URL','Status Google','Terakhir diperiksa','Waktu hingga terkonfirmasi'],gsc.urls.map(row=>[
      languageLabel(row.language),article(row),results[row.result]||'Menunggu pemeriksaan pertama',stamp(row.last_checked),
      row.first_indexed!=null ? duration(row.first_indexed-row.published_at) : 'Menunggu'
    ]))); panel.append(details);
  }
  if (gsc.samples.length) {
    const details=fold('samples','Sampel URL yang sudah terbit',true);
    details.append(el('p','Sampel menunjukkan status saat diperiksa. Waktu menuju indeks dihitung dari publikasi gudang.'),
      table(['Bahasa','URL','Status Google','Diperiksa'],gsc.samples.map(row=>[
        languageLabel(row.language),article(row),results[row.result]||'Belum dapat dipastikan',stamp(row.checked_at)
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
    nodes.push(warehousePanel(view,data));
  } else if(view.kind==='gsc'){
    const contents=JSON.stringify([data.sync,data.gsc,p.reason,p.daily_limit,p.normal_hours]);
    if (view.contents===contents) return;
    nodes.push(gscPanel(data)); view.contents=contents;
  } else {
    const summary=block('Retention Schedule');
    summary.append(el('strong',today.used+' dari '+p.daily_limit+' artikel terbit hari ini (WITA) · '+today.queued+' di gudang.'),
      el('p',p.healthy_days+'/'+p.required_days+' hari kuota penuh dengan indeks kedua bahasa terkonfirmasi dalam '+p.normal_hours+' jam.'));
    nodes.push(summary);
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
  catch (error) {
    if (view.kind==='gsc' && view.box.isConnected) {
      view.contents=null;
      const denied=error.status===403, signedOut=error.status===401;
      const status=el('p','Data indeks belum dapat dimuat.'); status.setAttribute('role','status');
      const text=denied ? 'Minta pengelola dashboard memeriksa izin baca editorial akun ini, lalu muat ulang data.' :
        signedOut ? 'Buka kembali dashboard dan masuk melalui Cloudflare Access untuk melihat sinyal indeks.' :
        'Coba muat ulang data. Jika masih gagal, minta pengelola memeriksa layanan dashboard.';
      const tasks=taskList([{title:signedOut ? 'Masuk kembali ke dashboard' : denied ? 'Periksa izin dashboard' : 'Muat ulang data indeks',text}]);
      if (signedOut) {
        const login=el('a','Buka kembali dashboard'); login.href=location.href; tasks.append(login);
      } else {
        const retry=el('button','Muat ulang data'); retry.type='button'; retry.addEventListener('click',()=>void refresh(view)); tasks.append(retry);
      }
      view.body.replaceChildren(status,tasks);
    } else if (view.kind!=='inspector') view.body.textContent=error.message;
  }
  finally { view.busy = false; }
}
function mount(kind, anchor, id) {
  const old = views.get(kind);
  if (old?.box.isConnected && old.anchor === anchor && old.id === id) return;
  old?.box.remove();
  views.delete(kind);
  if (!anchor) return;
  const box=el(kind==='gsc' ? 'main' : 'section'); box.className='alpha-retention';
  if (kind==='gsc') {
    box.classList.add('alpha-gsc-page'); box.setAttribute('aria-labelledby','alpha-gsc-title');
    const title=el('h1','Sinyal indeks Google Search Console'); title.id='alpha-gsc-title'; title.tabIndex=-1; box.append(title);
  } else box.setAttribute('aria-label',({board:'Gudang dan distribusi',inspector:'Status gudang',schedule:'Retention Schedule'})[kind]);
  const body=el('div',kind==='gsc' ? 'Memuat sinyal indeks…' : 'Memuat jadwal…'); box.append(body);
  if (kind === 'inspector') box.hidden = true;
  if (kind === 'inspector') anchor.prepend(box); else anchor.after(box);
  const view = { kind, anchor, id, box, body, offset:0 };
  views.set(kind, view); void refresh(view);
}
const sidebarSelector='.website-command-sidebar nav';
const nativeKey=button=>button.querySelector('.material-symbols-outlined')?.textContent.trim();
const nativeButton=(nav,key)=>[...nav.querySelectorAll('button')].find(b=>nativeKey(b)===key);
const onGscPage=()=>new URL(location.href).searchParams.get('tab')==='gsc';
let nativeTab='view_kanban', restoreTab=history.state?.alphaReturnTab;
let previousTitle=null;
function reflectLocation() {
  const active=onGscPage();
  document.documentElement.toggleAttribute('data-alpha-gsc',active);
  if (active && previousTitle===null) { previousTitle=document.title; document.title='Sinyal indeks Google Search Console · Alpha Digital Agency'; }
  else if (!active && previousTitle!==null) { document.title=previousTitle; previousTitle=null; }
}
function syncGscMenu() {
  const nav=document.querySelector(sidebarSelector);
  const main=nav?.closest('.website-command-layout')?.querySelector(':scope > main:not(.alpha-gsc-page)');
  const active=onGscPage();
  if (nav && main) {
    let link=nav.querySelector('.alpha-gsc-nav');
    if (!link) {
      link=el('a'); link.className='alpha-gsc-nav';
      const icon=el('span','manage_search'); icon.className='material-symbols-outlined'; icon.setAttribute('aria-hidden','true');
      link.append(icon,'Indeks GSC');
      const overview=nativeButton(nav,'dashboard');
      if (overview) overview.after(link); else nav.append(link);
    }
    link.href=gscAddress(true).href;
    if (active && !link.hasAttribute('aria-current')) {
      link.setAttribute('aria-current','page');
      if (window.matchMedia('(max-width:767px)').matches) {
        const sidebar=nav.closest('.website-command-sidebar');
        const item=link.getBoundingClientRect(), bounds=sidebar.getBoundingClientRect();
        if (item.right>bounds.right) sidebar.scrollLeft+=item.right-bounds.right;
        else if (item.left<bounds.left) sidebar.scrollLeft+=item.left-bounds.left;
      }
    } else if (!active) link.removeAttribute('aria-current');
    if (!active && restoreTab) {
      const key=restoreTab; restoreTab=null;
      if (key!==nativeTab) nativeButton(nav,key)?.click();
    }
  }
  mount('gsc',active ? main : null,0);
  return active;
}
function changeGscPage(active,key) {
  if (active) history.replaceState({...history.state,alphaReturnTab:nativeTab},'');
  history.pushState({...history.state,alphaReturnTab:active ? null : key},'',gscAddress(active));
  reflectLocation(); scan();
}
document.addEventListener('click',event=>{
  if (event.defaultPrevented || event.button!==0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const nav=document.querySelector(sidebarSelector);
  if (!nav) return;
  const link=event.target.closest?.('.alpha-gsc-nav');
  if (link && nav.contains(link)) {
    event.preventDefault();
    if (!onGscPage()) changeGscPage(true);
    document.getElementById('alpha-gsc-title')?.focus(); return;
  }
  if (event.target.closest?.('[data-alpha-board]') && onGscPage()) {
    const board=nativeButton(nav,'view_kanban');
    if (board) { event.preventDefault(); board.focus(); board.click(); }
    return;
  }
  const button=event.target.closest?.('button');
  if (button && nav.contains(button)) {
    nativeTab=nativeKey(button); restoreTab=null;
    if (onGscPage()) changeGscPage(false,nativeTab);
    else if (history.state?.alphaReturnTab && history.state.alphaReturnTab!==nativeTab)
      history.replaceState({...history.state,alphaReturnTab:nativeTab},'');
  }
},true);
window.addEventListener('popstate',()=>{
  restoreTab=history.state?.alphaReturnTab;
  reflectLocation(); scan();
});
reflectLocation();
function scan() {
  if (syncGscMenu()) return;
  const heading = [...document.querySelectorAll('h2')].find(h => h.textContent.includes('Pillar Schedule & SEO Config'));
  mount('schedule', heading, 0);
  const board = document.querySelector('.content-board-shell[aria-labelledby]');
  mount('board',board?.querySelector('.content-board-heading'),0);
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
function refreshAll() {
  if (document.hidden) return;
  for (const view of views.values()) if ((view.kind==='gsc')===onGscPage()) void refresh(view);
}
document.addEventListener('visibilitychange', refreshAll);
document.addEventListener('change',event=>{ if(event.target.matches?.('.inspector-footer select')) requestAnimationFrame(scan); });
document.addEventListener('click', event => {
  if (event.target.closest?.('.inspector-footer button')) { setTimeout(refreshAll, 900); setTimeout(refreshAll, 3500); }
});
setInterval(refreshAll, 30000);
