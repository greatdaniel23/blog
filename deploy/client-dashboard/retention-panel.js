import { journeyCards } from './alpha-blog-discovery.js';
import { mountLostKeywords } from './lost-keywords-panel.js';
import { el, routeLink, startEditorial, stockStates, workId } from './editorial-navigation.js';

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
const results={ indexed:'Terindeks', not_indexed:'Belum terindeks', other_canonical:'Google memilih URL kanonis lain', unknown:'Belum dapat dipastikan' };
const stockCount={ pending:'stocked', awaiting:'awaiting', needs_review:'review' };
async function api(params,options={},path=endpoint) {
  const url=new URL(path,location.origin);
  for (const [key,value] of Object.entries(params)) if (value) url.searchParams.set(key,String(value));
  const response=await fetch(url,{credentials:'same-origin',cache:'no-store',...options});
  if (!response.ok) {
    const error=Error('Data gagal dimuat (HTTP '+response.status+').'); error.status=response.status; throw error;
  }
  const {data}=await response.json();
  if (!data) throw Error('Respons dashboard belum lengkap.');
  return data;
}
function button(label,action) {
  const b=el('button',label); b.type='button'; b.addEventListener('click',action); return b;
}
function section(title) {
  const node=el('section',null,'ed-panel'); node.setAttribute('aria-label',title); node.append(el('h2',title)); return node;
}
function pair(title,value,hint) {
  const box=el('div');
  box.append(el('dt',title),el('dd',String(value)));
  if (hint) box.append(el('dd',hint,'ed-hint'));
  return box;
}
function metrics(values) {
  const list=el('dl',null,'ed-metrics'); list.append(...values.map(args=>pair(...args))); return list;
}
function duration(seconds) {
  if (seconds<3600) return Math.max(0,Math.round(seconds/60))+' menit';
  return new Intl.NumberFormat('id-ID',{maximumFractionDigits:1}).format(seconds/3600)+' jam';
}
function table(headings,rows) {
  const wrap=el('div',null,'ed-table-wrap');
  const grid=el('table'),header=grid.createTHead().insertRow(),body=grid.createTBody();
  for (const title of headings) { const cell=el('th',title); cell.scope='col'; header.append(cell); }
  for (const values of rows) {
    const row=body.insertRow();
    for (const value of values) row.insertCell().append(value instanceof Node ? value : String(value));
  }
  wrap.append(grid); return wrap;
}
function article(slug,title=slug) {
  const link=el('a',title||slug);
  link.href='https://alphadigitalagency.id/blog/'+encodeURIComponent(slug);
  link.target='_blank'; link.rel='noopener noreferrer'; return link;
}
function cardLink(item) {
  const link=routeLink(item.title || workId(item.work_item_id),'production',{item:item.work_item_id});
  const box=el('div',null,'ed-article'); box.append(link,el('small',workId(item.work_item_id))); return box;
}
function pagination(view,offset,size,total) {
  const bar=el('div',null,'ed-pager');
  if (total<=size) return bar;
  const move=value=>{view.offset=value;void refresh(view);};
  const prev=button('Sebelumnya',()=>move(offset-size));
  const next=button('Berikutnya',()=>move(offset+size));
  prev.disabled=offset===0; next.disabled=offset+size>=total;
  bar.append(prev,el('span',(offset+1)+'–'+Math.min(total,offset+size)+' dari '+total),next); return bar;
}
function paceReason(data) { return reasons[data.policy.reason] || reasons.collecting; }
function connection(data) {
  return data.sync.status==='ready' && !data.gsc.fresh ? 'Sinyal kedaluwarsa' : (statuses[data.sync.status]||'Belum tersedia');
}
function priority(data) {
  const {warehouse:w,overview:o,gsc}=data;
  if (w.review) return ['Tinjau ulang '+w.review+' pasangan artikel','Bukti verifikasi berubah. Buka kartu untuk melihat alasan dan memeriksa versi terbaru.','Tinjau gudang','warehouse',{state:'needs_review'}];
  if (w.awaiting) return ['Verifikasi '+w.awaiting+' pasangan artikel',data.can_configure ? 'Periksa kedua bahasa dan bukti QC, lalu simpan pasangan yang lolos ke gudang.' : 'Buka daftar kartu dan minta editor yang berwenang menyelesaikan verifikasi akhir.','Lihat kartu','warehouse',{state:'awaiting'}];
  if (!gsc.fresh || gsc.overdue) return [gsc.tasks[0].title,gsc.tasks[0].text,'Buka to-do GSC','gsc'];
  if (o.blocked) return ['Tinjau '+o.blocked+' kartu yang tertahan','Buka '+workId(o.blocked_id)+' untuk melihat penyebab dan tindakan yang tersedia.','Buka '+workId(o.blocked_id),'production',{item:o.blocked_id}];
  if (w.stocked) return ['Pantau giliran distribusi',w.stocked+' pasangan artikel siap. Slot paling awal '+stamp(w.next_at)+'.','Lihat distribusi','distribution'];
  if (o.active) return ['Siapkan stok berikutnya','Pilih kartu yang sedang diproduksi dan lengkapi bukti untuk pemeriksaan berikutnya.','Buka papan produksi','production'];
  return ['Pilih topik untuk produksi','Tinjau kata kunci dan target pilar untuk menyiapkan draf pertama.','Buka Ide & Pilar','ideas'];
}
function overview(data) {
  const {overview:o,warehouse:w,today,gsc,policy}=data;
  const [title,description,label,page,options]=priority(data);
  const action=el('section',null,'ed-priority'); action.setAttribute('aria-label','Prioritas saat ini');
  const copy=el('div'); copy.append(el('p','Prioritas saat ini','ed-kicker'),el('h2',title),el('p',description));
  action.append(copy,routeLink(label,page,options,'ed-cta'));
  const flow=section('Alur konten'); flow.classList.add('ed-flow');
  const rows=[
    ['Ide & Pilar',w.weekly_target+' artikel per minggu','Target produksi pilar aktif','ideas'],
    ['Produksi & QC',o.active+' kartu aktif',o.blocked+' memerlukan perbaikan','production'],
    ['Gudang',w.stocked+' siap distribusi',w.awaiting+' menunggu verifikasi akhir','warehouse'],
    ['Distribusi',today.used+' / '+policy.daily_limit+' hari ini','Kuota harian dalam WITA','distribution'],
    ['Indeks GSC',gsc.indexed+' / '+gsc.tracked+' URL terindeks',connection(data),'gsc']
  ];
  const listing=el('ul');
  for (const [name,value,hint,tab] of rows) {
    const row=el('li'), link=routeLink('',tab,{},'ed-flow-link');
    const group=el('span'); group.append(el('strong',name),el('small',hint));
    link.append(group,el('span',value,'ed-flow-value'),el('span','›','ed-arrow')); row.append(link); listing.append(row);
  }
  flow.append(listing);
  const recent=section('Artikel terbaru di blog'); recent.classList.add('ed-recent');
  if (o.recent.length) {
    const list=el('ul');
    for (const post of o.recent) {
      const row=el('li'),day=post.pub_date && calendarDate(post.pub_date,{day:'numeric',month:'short',year:'numeric'});
      row.append(article(post.slug,post.title),el('small',[post.language?.toUpperCase(),day].filter(Boolean).join(' · '))); list.append(row);
    }
    recent.append(list);
  } else recent.append(el('p','Belum ada artikel publik.'));
  const columns=el('div',null,'ed-columns');columns.append(flow,recent);
  return [action,columns];
}
function warehouse(view,data) {
  const w=data.warehouse,state=view.route.state;
  const stock=metrics([['Siap distribusi',w.stocked,'Pasangan terverifikasi'],['Menunggu verifikasi akhir',w.awaiting,'Perlu keputusan editor'],['Perlu ditinjau ulang',w.review,'Bukti atau versi berubah']]);
  const panel=section('Inventaris konten');
  const tabs=el('nav',null,'ed-filters');tabs.setAttribute('aria-label','Saring inventaris');
  for (const [key,label] of [['','Semua'],...Object.entries(stockStates)]) {
    const link=routeLink(label,'warehouse',{state:key});
    if (key===state) link.setAttribute('aria-current','page'); tabs.append(link);
  }
  panel.append(tabs);
  if (!w.items.length) {
    panel.append(el('p',state ? 'Belum ada kartu dengan status ini.' : 'Gudang kosong. Selesaikan verifikasi akhir di papan produksi untuk menyiapkan stok pertama.','ed-empty'),
      routeLink('Buka Produksi & QC','production'));
  } else {
    panel.append(table(['Artikel','Status','Waktu pengajuan'],w.items.map(item=>{
      const status=el('div'),tag=el('span',stockStates[item.state],'ed-status');tag.dataset.state=item.state;status.append(tag);
      if (item.note) status.append(el('small',item.note));
      return [cardLink(item),status,item.created_at ? stamp(item.created_at) : 'Belum diajukan'];
    })),pagination(view,w.offset,w.page_size,state ? w[stockCount[state]] : w.total));
  }
  return [stock,panel];
}
function settings(view,data) {
  const details=el('details',null,'ed-settings'); details.append(el('summary','Atur ambang kenaikan kuota'));
  const form=el('form');
  function input(label,value,min,max) {
    const wrap=el('label',label),field=el('input');
    Object.assign(field,{type:'number',min,max,value,required:true,step:'1'});
    wrap.append(field); form.append(wrap); return field;
  }
  const hours=input('Target waktu indeks (jam)',data.policy.normal_hours,6,168);
  const days=input('Hari kuota penuh',data.policy.required_days,1,14);
  const save=el('button','Simpan'); save.type='submit';
  const note=el('span'); note.setAttribute('role','status'); form.append(save,note);
  form.addEventListener('submit',async event=>{
    event.preventDefault(); save.disabled=true;
    try {
      await api({},{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({ normal_hours:hours.valueAsNumber,required_days:days.valueAsNumber })});
      note.textContent='Ambang kuota tersimpan.'; await refresh(view);
    } catch (error) { note.textContent=error.message; }
    finally { save.disabled=false; }
  });
  details.append(form); return details;
}
function distribution(view,data) {
  const {policy:p,warehouse:w,today,distribution:history}=data;
  const schedule=section('Jadwal distribusi');
  const timing=el('div',null,'ed-slot');
  timing.append(el('p','Slot paling awal','ed-kicker'),el('strong',w.next_at ? stamp(w.next_at) : 'Menunggu stok terverifikasi'));
  schedule.append(timing,el('p','Scheduler memeriksa pasangan tertua yang siap setiap 10 menit. Jarak antarrilis pada kuota ini sekitar '+duration(w.interval_seconds)+'.'),
    routeLink('Lihat stok gudang','warehouse',{state:'pending'}));
  const evaluation=section('Evaluasi kuota');
  evaluation.append(el('strong',p.healthy_days+' dari '+p.required_days+' hari kuota penuh'),el('p','Target konfirmasi indeks kedua bahasa adalah '+p.normal_hours+' jam sejak artikel terbit. '+paceReason(data)),routeLink('Lihat sinyal dan to-do','gsc'));
  const columns=el('div',null,'ed-columns ed-equal'); columns.append(schedule,evaluation);
  const ledger=section('Riwayat rilis dari gudang');
  if (history.items.length) {
    ledger.append(table(['Artikel','Waktu rilis','Versi publik'],history.items.map(row=>{
      const urls=el('div',null,'ed-versions');
      if (row.id_slug) urls.append(article(row.id_slug,'Indonesia'));
      if (row.en_slug) urls.append(article(row.en_slug,'Inggris'));
      if (!urls.childElementCount) urls.textContent='URL sudah ditarik';
      return [cardLink(row),stamp(row.dispatched_at),urls];
    })),pagination(view,history.offset,history.page_size,history.total));
  } else ledger.append(el('p','Belum ada pasangan artikel yang dirilis dari gudang. Riwayat akan terisi setelah distribusi pertama.','ed-empty'));
  return [metrics([['Kuota harian',p.daily_limit,'Pasangan artikel per hari'],['Terbit hari ini',today.used,today.day+' · WITA'],['Siap di gudang',w.stocked,'Menunggu giliran distribusi']]),columns,ledger];
}
function taskList(tasks,property) {
  const box=section('To-do');box.classList.add('ed-tasks');
  const list=el('ol');
  for (const task of tasks) {
    const li=el('li');li.append(el('strong',task.title),el('p',task.text));
    if (task.next_at) li.append(el('p','Jadwal paling awal '+stamp(task.next_at)+'.'));
    if (task.slug) li.append(article(task.slug));
    if (task.action==='console') {
      const link=el('a','Buka Search Console'),url=new URL('https://search.google.com/search-console');
      url.searchParams.set('resource_id',property==='sc-domain:alphadigitalagency.id' ? property : 'https://alphadigitalagency.id/');
      link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';li.append(link);
    } else if (task.action==='board') li.append(routeLink('Buka Produksi & QC','production'));
    else if (task.action==='distribution') li.append(routeLink('Lihat distribusi','distribution'));
    else if (task.action==='warehouse') li.append(routeLink('Buka gudang','warehouse',{state:task.state}));
    list.append(li);
  }
  box.append(list);return box;
}
function gscPage(data) {
  const {gsc,sync,policy:p}=data;
  const source=section('Koneksi Google');
  source.append(el('strong',connection(data)),el('p',(sync.property||'Properti belum terkonfirmasi')+' · Respons terakhir '+stamp(sync.last_success)),el('p',paceReason(data)));
  const nodes=[
    metrics([['URL dipantau',gsc.tracked,'Rilis gudang'],['Terindeks',gsc.indexed,'Dikonfirmasi Google'],['Menunggu indeks',gsc.tracked-gsc.indexed,'URL publikasi'],['Melewati '+p.normal_hours+' jam',gsc.overdue,'Perlu tindak lanjut']]),
    taskList(gsc.tasks,sync.property),source
  ];
  const checks=section('Hasil inspeksi per bahasa');
  if (gsc.urls.length) checks.append(table(['Bahasa','URL','Status Google','Terakhir diperiksa','Waktu hingga konfirmasi'],gsc.urls.map(row=>[
    row.language?.toUpperCase()||'—',article(row.slug),results[row.result]||'Menunggu pemeriksaan',stamp(row.last_checked),
    row.first_indexed!=null ? duration(row.first_indexed-row.published_at) : 'Menunggu'
  ])));
  else checks.append(el('p','Pengukuran waktu indeks dimulai setelah pasangan pertama terbit dari gudang.','ed-empty'));
  nodes.push(checks);
  if (gsc.samples.length) {
    const sample=section('Sampel artikel yang sudah terbit');
    sample.append(el('p','Sampel menunjukkan status saat diperiksa. Kenaikan kuota menggunakan waktu indeks publikasi gudang.'),
      table(['Bahasa','URL','Status Google','Diperiksa'],gsc.samples.map(row=>[
        row.language?.toUpperCase()||'—',article(row.slug),results[row.result]||'Belum dapat dipastikan',stamp(row.checked_at)
      ])));nodes.push(sample);
  }
  return nodes;
}
function calendarMonth(value,shift=0) {
  const date=new Date(value+'-01T12:00:00Z'); date.setUTCMonth(date.getUTCMonth()+shift);
  return date.toISOString().slice(0,7);
}
const calendarDate=(day,options)=>new Intl.DateTimeFormat('id-ID',{...options,timeZone:'UTC'}).format(new Date(day+'T12:00:00Z'));
function calendar(view,data) {
  const first=data.month+'-01';
  const days=Math.round((Date.parse(calendarMonth(data.month,1)+'-01')-Date.parse(first))/86400000);
  const month=section('Kalender produksi');
  const heading=el('div',null,'ed-month');
  const shift=n=>{ view.month=calendarMonth(view.month,n);view.day='';void refresh(view); };
  heading.append(button('Bulan sebelumnya',()=>shift(-1)),el('strong',calendarDate(first,{month:'long',year:'numeric'})),button('Bulan berikutnya',()=>shift(1)));
  month.append(heading,el('p','Pilih tanggal untuk melihat draf, topik yang masuk antrean, dan artikel yang terbit pada hari tersebut (WITA).'));
  const grid=el('div',null,'ed-calendar');grid.setAttribute('role','group');grid.setAttribute('aria-label','Pilih tanggal');
  for (const name of ['Sen','Sel','Rab','Kam','Jum','Sab','Min']) grid.append(el('span',name,'ed-weekday'));
  const pad=(new Date(first+'T12:00:00Z').getUTCDay()+6)%7;
  for (let i=0;i<pad;i++) grid.append(el('span'));
  const selected=view.day || (view.today.startsWith(data.month) ? view.today : Object.keys(data.days).sort()[0] || first);
  const detail=section('Aktivitas harian');
  function choose(day) {
    view.day=day;
    for (const b of grid.querySelectorAll('button')) b.setAttribute('aria-pressed',String(b.dataset.day===day));
    const events=data.days[day] || [];
    const title=el('h2',calendarDate(day,{weekday:'long',day:'numeric',month:'long',year:'numeric'}));
    if (!events.length) { detail.replaceChildren(title,el('p','Belum ada aktivitas yang tercatat pada tanggal ini.','ed-empty'));return; }
    const list=el('ul',null,'ed-events');
    for (const row of events) {
      const li=el('li'),publicPost=row.source!=='planned' && row.is_published===1;
      li.append(publicPost && row.slug ? article(row.slug,row.title) : el('strong',row.title),
        el('small',publicPost ? 'Terbit · '+(row.language||'').toUpperCase() : row.source==='planned' ? 'Masuk antrean produksi' : 'Draf dibuat'));
      list.append(li);
    }
    detail.replaceChildren(title,list);
  }
  for (let i=1;i<=days;i++) {
    const day=data.month+'-'+String(i).padStart(2,'0'),count=data.days[day]?.length||0;
    const cell=button(String(i),()=>choose(day));cell.dataset.day=day;
    cell.setAttribute('aria-label',calendarDate(day,{day:'numeric',month:'long'})+' · '+count+' aktivitas');
    if (count) cell.append(el('small',String(count)));
    if (day===view.today) cell.setAttribute('aria-current','date');
    grid.append(cell);
  }
  choose(selected);month.append(grid);
  const columns=el('div',null,'ed-columns ed-calendar-layout');columns.append(month,detail);return [columns];
}
function discovery(data) {
  const reports=journeyCards(data);
  const labels={Write:'Produksi',Publish:'Terbit',Index:'Terlihat di Google',Rank:'Peringkat',Visit:'Kunjungan',Convert:'Konversi'};
  const report=section('Performa blog');
  const cards=el('dl',null,'ed-discovery');
  for (const [key,[value,detail]] of Object.entries(reports)) cards.append(pair(labels[key],value,detail));
  report.append(cards,routeLink('Buka inspeksi URL dan to-do GSC','gsc'));
  return [report];
}
function integrations(data) {
  const {ai}=data;
  const usage=section('Workers AI untuk Daniel Experience');
  usage.append(el('strong',ai.bound ? 'Binding AI tersedia' : 'Binding AI belum tersedia'),
    el('p','Di kartu Daniel Experience, tambahkan pengalaman dan tautan pendukung, lalu buat pratinjau. Editor dapat memeriksa hasilnya sebelum menerapkan revisi.'),
    el('p',ai.last_preview ? 'Pratinjau terakhir dibuat '+stamp(ai.last_preview)+'.' : 'Belum ada pratinjau regenerasi yang tercatat.'),
    ai.next_id ? routeLink('Buka '+workId(ai.next_id),'production',{item:ai.next_id}) : routeLink('Lihat papan produksi','production'));
  const pace=section('Pengaturan distribusi');
  pace.append(el('p',data.can_configure ? 'Target waktu indeks dan jumlah hari kuota penuh dapat diatur pada halaman Distribusi.' :
    'Lihat kuota harian dan hasil evaluasi indeks pada halaman Distribusi.'),routeLink('Buka Distribusi','distribution'));
  const group=el('div',null,'ed-columns ed-equal');group.append(usage,pace);
  return [metrics([['Menunggu Daniel',ai.waiting,'Kartu produksi'],['Pratinjau dibuat',ai.previews,'Revisi dengan konteks Daniel'],['Revisi diterapkan',ai.applied,'Tercatat pada draf']]),group];
}
function readError(view,error) {
  const message=error.status===403 ? 'Minta pengelola memeriksa izin baca editorial akun ini.' :
    error.status===401 ? 'Masuk kembali melalui Cloudflare Access untuk melihat data editorial.' : 'Periksa koneksi dan muat ulang data dashboard.';
  const box=view.route.page==='gsc' ? taskList([{title:'Periksa akses ke data indeks',text:message}]) : section('Data belum dapat dimuat');
  if (view.route.page!=='gsc') box.append(el('p',message));
  if (error.status===401) {
    const link=el('a','Masuk kembali');link.href=location.href;box.append(link);
  } else box.append(button('Muat ulang data',()=>void refresh(view)));
  return box;
}
async function refresh(view) {
  if (!view.body.isConnected) return;
  const run=++view.run;
  try {
    const {page,section,state}=view.route;
    let data;
    if (section==='calendar') data=await api({month:view.month},{},'/api/website/calendar');
    else if (section==='discovery') data=await api({},{},'/api/website/blog-discovery');
    else data=await api({screen:page,state,offset:view.offset});
    const paged=page==='distribution' ? data.distribution : data.warehouse;
    if (run!==view.run || !view.body.isConnected) return;
    if (view.offset && !paged.items.length) { view.offset=0; data=await api({screen:page,state}); }
    if (run!==view.run || !view.body.isConnected) return;
    const signature=JSON.stringify(data);
    if (view.signature===signature) return;
    const screens={ overview:()=>overview(data),warehouse:()=>warehouse(view,data),
      distribution:()=>distribution(view,data),gsc:()=>gscPage(data),settings:()=>integrations(data),
      calendar:()=>calendar(view,data),discovery:()=>discovery(data) };
    const nodes=screens[section==='calendar' || section==='discovery' ? section : page]();
    view.body.replaceChildren(...nodes);
    if (page==='distribution' && section==='releases' && data.can_configure) {
      view.form ||= settings(view,data);
      view.body.append(view.form);
      if (!view.form.open) {
        const fields=view.form.querySelectorAll('input'); fields[0].value=data.policy.normal_hours; fields[1].value=data.policy.required_days;
      }
    } else view.form=null;
    view.signature=signature;
  } catch (error) {
    if (run!==view.run || !view.body.isConnected) return;
    view.signature=null;view.form=null;view.body.replaceChildren(readError(view,error));
  }
}
function mountPage(body,route) {
  if (route.page==='lost-keywords') return mountLostKeywords(body);
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Makassar'}).format(new Date());
  const view={body,route,today,month:today.slice(0,7),day:'',offset:0,run:0};
  const loading=el('p','Memuat data…','ed-empty');loading.setAttribute('role','status');body.append(loading);
  void refresh(view);
  const update=()=>{ if (!document.hidden && !view.form?.open && !body.contains(document.activeElement)) void refresh(view); };
  const timer=setInterval(update,30000);document.addEventListener('visibilitychange',update);
  return ()=>{ view.run++;clearInterval(timer);document.removeEventListener('visibilitychange',update); };
}
let inspector;
function inspect(board) {
  const pane=board?.querySelector('.board-inspector');
  const id=Number(/^CW-(\d+)$/.exec(pane?.querySelector('.inspector-header > div > span')?.textContent.trim()||'')?.[1]);
  const host=pane?.querySelector('.inspector-body');
  if (id && inspector?.id===id && host?.contains(inspector.box)) return;
  inspector?.box.remove();inspector=null;
  if (!id || !host) return;
  const box=el('section',null,'ed-receipt');box.setAttribute('aria-label','Status gudang');box.hidden=true;host.prepend(box);
  const current={box,id};inspector=current;
  async function update() {
    const sequence=current.sequence=(current.sequence||0)+1;
    try {
      const {item}=await api({item_id:id});
      if (inspector!==current || sequence!==current.sequence) return;
      pane.dataset.stockItem=workId(id);pane.dataset.warehouseReceipt=item?.status || '';
      box.hidden=!['pending','needs_review','released'].includes(item?.status);
      if (!box.hidden) {
        const label={pending:'Tersimpan di gudang',needs_review:'Perlu ditinjau ulang',released:'Sudah dirilis dari gudang'}[item.status];
        box.replaceChildren(el('strong',label));
        if (item.note) box.append(el('p',item.note));
        box.append(routeLink(item.status==='released' ? 'Lihat distribusi' : 'Lihat gudang',item.status==='released' ? 'distribution' : 'warehouse'));
      }
    } catch { if (inspector===current) box.hidden=true; }
  }
  current.update=update;void update();
}
document.addEventListener('click',event=>{
  if (event.target.closest?.('.inspector-footer button')) {
    const current=inspector;
    for (const delay of [900,3500]) setTimeout(()=>{ if (current && current===inspector) void current.update(); },delay);
  }
});
setInterval(()=>{ if (!document.hidden) inspector?.update(); },30000);
startEditorial({mountPage,inspect});
