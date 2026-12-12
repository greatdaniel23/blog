export const pages = {
  overview: { label:'Ringkasan', title:'Ringkasan editorial', description:'Pantau pekerjaan yang perlu ditangani dan artikel yang sudah terbit.' },
  'lost-keywords': { label:'Discovery Kata Kunci', title:'Deteksi kata kunci yang hilang', description:'Bandingkan impresi kueri per halaman dan periksa perpindahan ke URL lain sebelum memilih konten untuk dioptimasi.' },
  ideas: { label:'Ide & Pilar', title:'Ide & Pilar', description:'Pilih topik, tentukan pilar, dan atur jumlah draf yang perlu dibuat setiap minggu.',
    sections:{ pillars:['Pilar & target','hub'], keywords:['Kata kunci','dataset'], calendar:['Kalender produksi'] } },
  production: { label:'Produksi & QC', title:'Produksi & QC', description:'Periksa draf, tambahkan pengalaman Daniel, lalu verifikasi pasangan Indonesia dan Inggris untuk masuk gudang.', native:'view_kanban' },
  warehouse: { label:'Gudang', title:'Gudang konten', description:'Lihat pasangan artikel yang siap didistribusikan dan kartu yang masih membutuhkan verifikasi.' },
  distribution: { label:'Distribusi', title:'Distribusi', description:'Pantau kapan artikel keluar dari gudang sesuai kuota harian dan sinyal indeks Google.',
    sections:{ releases:['Jadwal & rilis'], discovery:['Performa setelah terbit'] } },
  gsc: { label:'Indeks GSC', title:'Sinyal indeks Google Search Console', description:'Tinjau hasil inspeksi URL dan tindak lanjuti kendala pengindeksan.' },
  settings: { label:'Pengaturan', title:'Pengaturan', description:'Periksa koneksi Workers AI, penggunaan pada draf Daniel, dan data operasional blog.',
    sections:{ ai:['Workers AI'], debug:['Diagnostik','database'] } }
};
const aliases = { board:['production'], keywords:['ideas','keywords'], pillars:['ideas','pillars'], schedule:['distribution'], ai:['settings','ai'], debug:['settings','debug'] };
export const stockStates = { pending:'Siap distribusi', awaiting:'Menunggu verifikasi akhir', needs_review:'Perlu ditinjau ulang' };
export const workId = id => 'CW-'+String(id).padStart(6,'0');
export function readRoute(href = location.href) {
  const params = new URL(href).searchParams;
  const tab = params.get('tab');
  const alias = Object.hasOwn(aliases,tab) ? aliases[tab] : [];
  const page = Object.hasOwn(pages,tab) ? tab : (alias[0] || 'overview');
  const sections = pages[page].sections || {};
  const section = [params.get('section'),alias[1]].find(key => Object.hasOwn(sections,key)) || Object.keys(sections)[0] || '';
  const rawId = params.get('item');
  const item = page==='production' && /^\d+$/.test(rawId) && Number.isSafeInteger(Number(rawId)) ? Number(rawId) : 0;
  const state = page==='warehouse' && Object.hasOwn(stockStates,params.get('state')) ? params.get('state') : '';
  return { page, section, state, item, native:pages[page].native || sections[section]?.[1] || '' };
}
export function address(page, {section,state,item} = {}, href = location.href) {
  const url = new URL(href);
  for (const key of ['tab','section','state','item']) url.searchParams.delete(key);
  if (page!=='overview') url.searchParams.set('tab',page);
  if (section && section!==Object.keys(pages[page].sections || {})[0]) url.searchParams.set('section',section);
  if (state) url.searchParams.set('state',state);
  if (item) url.searchParams.set('item',String(item));
  url.hash='';
  return url.href;
}
export function el(tag, content, className) {
  const node=document.createElement(tag);
  if (content!=null) node.textContent=content;
  if (className) node.className=className;
  return node;
}
export function routeLink(text,page,options,style) {
  const link=el('a',text,style);
  link.href=address(page,options); link.dataset.editorialLink='';
  return link;
}
function publicBlog() {
  const link=el('a','Buka blog','ed-public-blog');
  link.href='https://alphadigitalagency.id/blog/'; link.target='_blank'; link.rel='noopener noreferrer';
  link.setAttribute('aria-label','Buka blog Alpha di tab baru');
  return link;
}
function shell(layout) {
  const aside=layout.querySelector(':scope > .website-command-sidebar');
  const original=aside?.querySelector('nav');
  const main=layout.querySelector(':scope > main');
  const top=layout.parentElement.querySelector(':scope > .website-command-header');
  if (!original || !main || !top) return;
  const brand=el('div',null,'ed-topbar');
  const name=routeLink('Alpha Digital Agency','overview',{},'ed-brand');
  brand.append(name,el('span','Redaksi','ed-desk'),publicBlog()); top.append(brand);
  const nav=el('nav',null,'ed-navigation');
  nav.setAttribute('aria-label','Menu editorial');
  nav.id='ed-workflow-menu';
  const toggle=el('button',null,'ed-menu-toggle'), current=el('strong');
  toggle.type='button';toggle.setAttribute('aria-controls',nav.id);
  toggle.append(el('span','Menu editorial'),current);
  function showMenu(open) { toggle.setAttribute('aria-expanded',String(open)); }
  showMenu(false);
  toggle.addEventListener('click',()=>showMenu(toggle.getAttribute('aria-expanded')!=='true'));
  aside.addEventListener('keydown',event=>{
    if (event.key==='Escape' && toggle.getAttribute('aria-expanded')==='true') {
      showMenu(false);toggle.focus();
    }
  });
  const links={};
  for (const [page,meta] of Object.entries(pages)) {
    if (page==='lost-keywords') nav.append(el('span','Alur konten','ed-nav-label'));
    if (page==='settings') nav.append(el('span','Administrasi','ed-nav-label'));
    links[page]=routeLink(meta.label,page);
    nav.append(links[page]);
  }
  aside.append(toggle,nav);
  const frame=el('div',null,'ed-frame'); main.before(frame);
  layout.dataset.editorial='';
  top.dataset.editorial='';
  return {layout,original,main,frame,links,current,showMenu,nativeKey:'view_kanban'};
}
function heading(frame,route) {
  const meta=pages[route.page];
  const head=el('header',null,'ed-heading');
  const title=el('h1',meta.title); title.id='editorial-page-title'; title.tabIndex=-1;
  head.append(title,el('p',meta.description));
  if (meta.sections) {
    const nav=el('nav',null,'ed-sections'); nav.setAttribute('aria-label','Bagian '+meta.label);
    for (const [key,[label]] of Object.entries(meta.sections)) {
      const link=routeLink(label,route.page,{section:key});
      if (route.section===key) link.setAttribute('aria-current','page');
      nav.append(link);
    }
    head.append(nav);
  }
  frame.replaceChildren(head);
  return title;
}
function setText(node,label) { if (node && node.textContent!==label) node.textContent=label; }
function relabel(node,labels) {
  for (const child of node?.childNodes || []) {
    if (child.nodeType!==Node.TEXT_NODE) continue;
    const value=child.data.trim();
    if (Object.hasOwn(labels,value)) child.data=child.data.replace(value,labels[value]);
  }
}
function alignPillars(main) {
  for (const title of main.querySelectorAll('h2,h3')) relabel(title,{
    'Pillar Schedule & SEO Config':'Target produksi & arahan SEO','Core SEO Pillars':'Pilar konten'
  });
  for (const input of main.querySelectorAll('label .toggle-switch > input')) {
    const label=input.closest('label');
    if (!/^(Auto-publish|Draft \(HERALD review\))$/i.test(label.textContent.trim())) continue;
    if (!label.hasAttribute('data-ed-omitted')) {
      label.setAttribute('data-ed-omitted','');
      label.after(el('span','Verifikasi editorial wajib sebelum masuk gudang.','ed-rule'));
    }
  }
  for (const range of main.querySelectorAll('input[type=range]')) {
    const field=range.parentElement;
    relabel(field?.previousElementSibling,{'Posts / week':'Target draf per minggu'});
    relabel(field?.querySelector('span'),{'posts/week':'draf/minggu'});
  }
}
const pillarInputs=new WeakSet();
async function loadBoardPillars(input) {
  if (!input || pillarInputs.has(input)) return;
  pillarInputs.add(input);
  try {
    const response=await fetch('/api/website/pillars',{credentials:'same-origin'});
    if (!response.ok) throw Error();
    const {data}=await response.json();
    const choices=new Map(data.map(row=>[row.pillar_id,row.title||row.pillar_id]));
    if (!input.isConnected) return;
    for (const option of input.options) {
      if (!option.value) continue;
      option.disabled=option.hidden=!choices.has(option.value);
      if (!option.hidden) { option.label=choices.get(option.value); choices.delete(option.value); }
    }
    for (const [value,label] of choices) input.add(new Option(label,value));
  } catch { input.addEventListener('focus',()=>{pillarInputs.delete(input);void loadBoardPillars(input);},{once:true}); }
}
function prepareBoard(board) {
  if (!board) return;
  void loadBoardPillars(board.querySelector('.board-filter-bar select[aria-label="Pillar"]'));
  const name='Verifikasi gudang';
  const column=board.querySelector('#column-publish_ready')?.closest('.kanban-column');
  setText(column?.querySelector('h2'),name);
  const empty=column?.querySelector('.kanban-empty > span');
  if (empty && /atomic publication|waits for.*publi/i.test(empty.textContent))
    setText(empty,'Pasangan yang lolos QC menunggu pemeriksaan akhir sebelum masuk gudang.');
  const pill=board.querySelector('.stage-minimap button[title*="Publish"],.stage-minimap button[data-warehouse]');
  if (pill) {
    pill.dataset.warehouse='';
    setText(pill.querySelector('span:nth-child(2)'),name);
    if (pill.title.includes('Publish')) pill.title=pill.title.replace('Publish',name);
  }
  for (const control of column?.querySelectorAll('input,button[aria-label]') || []) {
    for (const attribute of ['placeholder','aria-label']) {
      const value=control.getAttribute(attribute);
      if (value?.includes('Publish')) control.setAttribute(attribute,value.replace('Publish',name));
    }
  }
  const select=board.querySelector('.inspector-footer select');
  const stockOption=select?.querySelector('option[value="publish_twins"]');
  const inspector=select?.closest('.board-inspector');
  const stocked=inspector?.dataset.warehouseReceipt==='pending' &&
    inspector.dataset.stockItem===inspector.querySelector('.inspector-header > div > span')?.textContent.trim();
  if (stockOption) {
    setText(stockOption,stocked ? 'Tersimpan di gudang' : 'Verifikasi dan simpan ke gudang');
    if (stocked && !stockOption.disabled) { stockOption.disabled=true;stockOption.dataset.stocked=''; }
    else if (!stocked && stockOption.hasAttribute('data-stocked')) { stockOption.disabled=false;delete stockOption.dataset.stocked; }
    if (stocked && select.value==='publish_twins') {
      select.value=''; select.dispatchEvent(new Event('change',{bubbles:true}));
    }
  }
  for (const field of board.querySelectorAll('.inspector-sections dd')) if (field.textContent==='Publish') setText(field,name);
  const submit=board.querySelector('.inspector-footer button.board-primary-button');
  if (select?.value==='publish_twins' && submit && !submit.disabled) {
    if (!submit.dataset.stockLabel) submit.dataset.stockLabel=submit.textContent;
    setText(submit,'Simpan ke gudang');
  } else if (submit?.dataset.stockLabel && select?.value!=='publish_twins') {
    if (submit.textContent==='Simpan ke gudang') setText(submit,submit.dataset.stockLabel);
    delete submit.dataset.stockLabel;
  }
}
function alignNative(main,route) {
  if (route.section==='pillars') alignPillars(main);
  // Historic shared widgets contain absolute blog links. Only rewrite known blog hosts and paths.
  for (const link of main.querySelectorAll('a[href*="hireklame"]')) {
    const url=new URL(link.href);
    if (!['hireklame.com','www.hireklame.com','hireklame-system-staging.pages.dev'].includes(url.hostname) || !/^\/blog(?:\/|$)/.test(url.pathname)) continue;
    url.host='alphadigitalagency.id'; url.protocol='https:'; link.href=url.href;
    if (link.textContent.includes('hireklame.com/blog')) link.textContent=link.textContent.replace('hireklame.com','alphadigitalagency.id');
    if (link.textContent.toLowerCase().includes('staging')) {
      setText(link,'Buka blog Alpha'); setText(link.closest('dd')?.previousElementSibling,'Blog publik');
    }
  }
}

function setBoardSearch(input,value) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
  input.dispatchEvent(new Event('input',{bubbles:true}));
}
function openLinkedCard(board,route,state,frame) {
  const input=board?.querySelector('.board-search input');
  if (!route.item || !input) return;
  const id=workId(route.item);
  if (state.opened) {
    if (board.querySelector('.board-inspector')) { state.seen=true; return; }
    if (state.seen) {
      history.replaceState(history.state,'',address('production'));
      if (state.searched && input.value===id) setBoardSearch(input,'');
    }
    return;
  }
  const card=[...board.querySelectorAll('.kanban-card-id > span:first-child,.kanban-card-compact-sub > span:first-child')]
    .find(node=>node.textContent.trim()===id)?.closest('button');
  if (card) {
    state.opened=true;
    frame.querySelector('.ed-card-notice')?.remove();
    card.click();
    return;
  }
  if (!state.searched) {
    state.searched=true;
    setBoardSearch(input,id);
    const notice=el('p','Membuka '+id+'…','ed-card-notice'); notice.setAttribute('role','status'); frame.append(notice);
    // Distinguish a missing card from a slow response without touching the current board filters again.
    fetch('/api/website/content-board?q='+encodeURIComponent(id),{credentials:'same-origin'}).then(async response=>{
      if (!response.ok) throw Error();
      const {data}=await response.json();
      if (!data.columns.some(col=>col.items.some(row=>row.stable_id===id))) setText(notice,'Kartu '+id+' tidak ditemukan di papan aktif.');
    }).catch(()=>setText(notice,'Gagal membuka '+id+'. Muat ulang papan untuk mencoba lagi.'));
  }
}

// Keep the authenticated shared editors and their React state in their original mount.
// The workflow owns the outer navigation and all links are independently reloadable.
export function startEditorial({mountPage,inspect}) {
  let ui,activeHref='',route,cardState,focusOnChange=false,scheduled=false,destroy;
  function scan() {
    const layout=document.querySelector('.website-command-layout');
    if (!layout) return;
    if (ui?.layout!==layout) {
      destroy?.(); ui=shell(layout); activeHref='';
      if (!ui) return;
    }
    if (activeHref!==location.href) {
      const next=readRoute();
      if (route?.page==='production' && next.page!=='production') ui.main.querySelector('.inspector-header button')?.click();
      destroy?.(); destroy=null;
      route=next; cardState={}; activeHref=location.href;
      ui.showMenu(false);setText(ui.current,pages[route.page].label);
      ui.layout.dataset.page=route.page;
      ui.layout.toggleAttribute('data-ed-native',Boolean(route.native));
      for (const [key,link] of Object.entries(ui.links)) {
        if (key===route.page) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current');
      }
      const title=heading(ui.frame,route);
      document.title=pages[route.page].title+' · Alpha Digital Agency';
      if (route.native) {
        if (route.native!==ui.nativeKey) {
          const control=[...ui.original.querySelectorAll('button')].find(button=>button.querySelector('.material-symbols-outlined')?.textContent.trim()===route.native);
          if (control) { ui.nativeKey=route.native; control.click(); }
        }
        ui.main.setAttribute('aria-labelledby',title.id);
      } else {
        ui.main.removeAttribute('aria-labelledby');
        const body=el('main',null,'ed-body'); body.setAttribute('aria-labelledby',title.id); ui.frame.append(body);
        destroy=mountPage(body,route);
      }
      if (focusOnChange) {
        focusOnChange=false; title.focus({preventScroll:true});
        window.scrollTo({top:0,behavior:'instant'});
      }
    }
    if (route.native) alignNative(ui.main,route);
    const board=route.page==='production' ? ui.main.querySelector('.content-board-shell[aria-labelledby]') : null;
    prepareBoard(board); inspect(board); openLinkedCard(board,route,cardState,ui.frame);
  }
  function schedule() {
    if (scheduled) return;
    scheduled=true; requestAnimationFrame(()=>{ scheduled=false; scan(); });
  }
  document.addEventListener('click',event=>{
    const a=event.target.closest?.('a[data-editorial-link]');
    if (!a || event.defaultPrevented || event.button!==0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    // A direct card link starts the shared board with clean filters, including links to older cards.
    if (readRoute(a.href).item) return;
    event.preventDefault();
    if (a.href===location.href) {
      ui.showMenu(false);
      ui.frame.querySelector('h1')?.focus({preventScroll:true}); return;
    }
    history.pushState(null,'',a.href); focusOnChange=true; scan();
  });
  window.addEventListener('popstate',()=>{focusOnChange=true; scan();});
  window.addEventListener('pageshow',schedule);
  document.addEventListener('change',schedule);
  new MutationObserver(schedule).observe(document.body,{subtree:true,childList:true,characterData:true});
  scan();
}
