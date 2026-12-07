const sheet = document.createElement('style');
sheet.textContent = `
  .cb-hold,.cb-shortcuts,.cb-notice{box-sizing:border-box}
  .cb-hold{padding:1rem;margin:0 0 .75rem;border:1px solid #94a3b8;border-inline-start:3px solid #bd6d25;border-radius:.55rem;color:inherit}
  .cb-hold h3,.cb-hold p,.cb-hold ul{margin:0 0 .65rem}.cb-hold p,.cb-hold li{font-size:.875rem;overflow-wrap:anywhere}
  .cb-hold label{display:grid;gap:.3rem;margin:.65rem 0;font-size:.875rem;font-weight:600}
  .cb-hold :is(textarea,input){width:100%;min-width:0;box-sizing:border-box;border:1px solid #94a3b8;border-radius:.35rem;padding:.45rem;font:inherit;color:inherit;background:transparent}
  .cb-hold textarea{min-height:3rem;resize:vertical}.cb-hold fieldset{min-width:0;margin:.65rem 0;padding:.65rem;border:1px solid #94a3b8;border-radius:.35rem}
  .cb-row,.cb-shortcuts{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}
  .cb-shortcuts{margin:-.2rem 0 .55rem;padding-inline:.3rem}
  :is(.cb-hold,.cb-shortcuts,.cb-notice) button{border:1px solid #94a3b8;border-radius:.35rem;background:transparent;color:inherit;cursor:pointer;font:inherit;font-size:.85rem;padding:.4rem .7rem}
  .cb-hold button[data-tone=primary],.cb-shortcuts button[data-tone=primary]{background:#155e53;border-color:#155e53;color:white}
  .cb-hold button[data-tone=danger]{background:#962f38;border-color:#962f38;color:white}
  :is(.cb-hold,.cb-shortcuts) button:disabled{opacity:.55;cursor:default}
  .board-inspector:has(.cb-hold[data-blocked]) .inspector-footer{display:none}
  .cb-notice{display:flex;align-items:center;justify-content:space-between;gap:.75rem;margin:.4rem 0;padding:.6rem .8rem;border:1px solid #629589;border-radius:.4rem;font-size:.875rem}
  @media (max-width:767px){
    :is(.cb-shortcuts,.cb-hold) button{min-height:44px}.cb-hold{padding:.75rem}
    .content-board-shell .board-scroll-controls{flex-wrap:wrap;min-width:0}
    .content-board-shell .stage-minimap{order:-1;flex:0 0 100%;min-width:0}
  }
`;
document.head.append(sheet);
const node = (tag, text, props) => Object.assign(document.createElement(tag), text == null ? {} : {textContent:text}, props);
const button = (text, click, tone) => {
  const b = node('button',text,{type:'button'});
  if (tone) b.dataset.tone = tone;
  b.addEventListener('click',click);
  return b;
};
const sid = id => 'CW-' + String(id).padStart(6,'0');
const idIn = el => Number(/^CW-(\d+)$/i.exec(el?.textContent.trim() || '')?.[1]) || 0;
const cardsId = c => idIn(c.querySelector('.kanban-card-id > span,.kanban-card-compact-sub > span'));
const url = id => '/api/website/content-board/' + id + '/blocked-actions';
async function api(path, options) {
  const response = await fetch(path,{credentials:'same-origin',cache:'no-store',...options});
  let data;
  try { data = await response.json(); } catch { throw new Error('Dashboard tidak dapat dihubungi.'); }
  if (!response.ok) {
    const error = new Error(typeof data.error === 'string' ? data.error : data.error?.message || 'Tindakan belum tersimpan.');
    error.status = response.status;
    throw error;
  }
  return data;
}
function label(text, field) {
  const wrap = node('label',text);
  wrap.append(field);
  return wrap;
}
let current, shortcut;
function currentView(v) { return current === v && v.panel.isConnected; }
function notice(shell, message) {
  if (!shell?.isConnected) return;
  shell.querySelector('.cb-notice')?.remove();
  const box = node('div',null,{className:'cb-notice'});
  const status = node('span',message);
  status.setAttribute('role','status');
  box.append(status,button('Tutup',() => box.remove()));
  shell.querySelector('.content-board-heading')?.after(box);
}
function refreshBoard(v, text) {
  const shell = v.panel.closest('.content-board-shell');
  notice(shell,text);
  v.panel.closest('.board-inspector')?.querySelector('[aria-label="Close inspector"]')?.click();
  shell?.querySelector('.content-board-heading button')?.click();
}
function feedback(v, message, reload=false) {
  const el = node('p',message);
  el.setAttribute('role','alert');
  v.panel.querySelector('[role=alert]')?.remove();
  if (reload) el.append(' ',button('Muat ulang kartu',() => load(v)));
  v.panel.append(el);
}
async function load(v, poll=false) {
  if (!currentView(v)) return;
  const generation = ++v.generation;
  try {
    const data = await api(url(v.id));
    if (!currentView(v) || generation !== v.generation) return;
    if (poll && (data.stage !== 'BLOCKED' || data.version !== v.data.version)) {
      refreshBoard(v,data.stage === 'BLOCKED' ? 'QC selesai. Buka kartu untuk melihat temuan terbaru.' : 'QC selesai. Kartu kini berada di ' + data.stage + '.');
      return;
    }
    v.data = data;
    v.form = null;
    v.panel.replaceChildren();
    v.panel.toggleAttribute('data-blocked',data.stage === 'BLOCKED');
    v.panel.hidden = data.stage !== 'BLOCKED' && !data.briefs?.length;
    if (data.briefs?.length) {
      v.panel.append(node('h3','Brief revisi'));
      const t = data.briefs[0];
      v.panel.append(node('a',sid(t.target_id) + ' · ' + t.title,{href:'https://alphadigitalagency.id/blog/' + encodeURIComponent(t.slug),target:'_blank',rel:'noopener noreferrer'}));
      const list = node('ul');
      for (const entry of data.briefs) list.append(node('li',sid(entry.work_item_id) + ' — ' + entry.reason));
      v.panel.append(list);
    }
    if (data.stage !== 'BLOCKED') return;
    v.panel.append(node('h3','Tindakan untuk kartu terhenti'),node('p',data.reason || 'Tahap ini memerlukan pemeriksaan.'));
    if (data.message) v.panel.append(node('p',data.message));
    const actions = node('div',null,{className:'cb-row'});
    const repair = button('Perbaiki',() => openForm(v,'repair'),'primary');
    const discard = button('Buang',() => openForm(v,'discard'));
    repair.disabled = !data.can_fix || data.pending;
    discard.disabled = !data.can_discard;
    actions.append(repair,discard);
    v.panel.append(actions);
    if (!data.can_fix && !data.can_discard && data.mode !== 'held') v.panel.append(node('p','Akun ini hanya dapat melihat tindakan pada kartu ini.'));
    if (data.pending) {
      const p = node('p','Draf menunggu pemeriksaan ulang oleh blog-agent.');
      p.setAttribute('role','status');
      v.panel.append(p);
      clearTimeout(v.timer);
      v.timer = setTimeout(() => { if (currentView(v) && !v.form) void load(v,true); },15000);
    }
    if (shortcut?.id === v.id) {
      const which = shortcut.action;
      shortcut = null;
      (which === 'repair' ? repair : discard).click();
    }
  } catch (error) {
    if (currentView(v)) { v.panel.hidden = false; feedback(v,error.message,true); }
  }
}
function finishText(r) {
  if (r.action === 'discard') return 'Kartu dibuang dari papan. Riwayatnya tersimpan.';
  if (r.action === 'consolidate') return 'Brief masuk ke ' + sid(r.revision_id) + ' untuk merevisi artikel utama ' + sid(r.target_id) + '. Kartu duplikat ditutup.';
  if (r.action === 'adopted') return 'Kartu duplikat ditutup. Draf sudah ditangani di ' + sid(r.target_id) + '.';
  if (r.action === 'recheck') return 'Draf tersimpan dan masuk antrean QC. Hasilnya akan muncul pada kartu.';
  return 'Bukti perbaikan tersimpan. Kartu kembali ke tahap yang sempat terhenti.';
}
function suggestionControl(v, form, content, hash) {
  const box = node('div'), result = node('div');
  result.setAttribute('aria-live','polite');
  const suggest = button('Usulkan koreksi teks dengan AI',async () => {
    suggest.disabled = true;
    result.replaceChildren(node('p','Cloudflare AI sedang memeriksa teks draf.'));
    try {
      const data = await api(url(v.id),{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
        body:JSON.stringify({action:'suggest',expected_version:v.data.version,post_hash:hash})});
      if (!currentView(v) || v.form !== form) return;
      result.replaceChildren();
      if (!data.edits.length) { result.append(node('p','Belum ada usulan teks. Anda dapat mengedit draf dan FAQ di sini.')); return; }
      for (const edit of data.edits) {
        const entry = node('details');
        const use = button('Gunakan usulan ini',() => {
          const i = content.value.indexOf(edit.before);
          if (i < 0 || i !== content.value.lastIndexOf(edit.before)) {
            entry.append(node('p','Bagian ini sudah berubah. Periksa kembali teksnya.'));
          } else {
            content.value = content.value.slice(0,i) + edit.after + content.value.slice(i + edit.before.length);
            entry.append(node('p','Usulan diterapkan di editor.'));
          }
          use.disabled = true;
        });
        entry.append(node('summary',edit.before),node('p',edit.after),use);
        result.append(entry);
      }
    } catch (error) { result.replaceChildren(node('p',error.message)); }
    finally { suggest.disabled = false; }
  });
  box.append(suggest,result);
  return box;
}
async function openForm(v, action) {
  if (!currentView(v) || v.form) return;
  clearTimeout(v.timer);
  const data = v.data, mode = action === 'repair' ? data.mode : 'discard';
  const oldButtons = [...v.panel.querySelectorAll('.cb-row button')];
  oldButtons.forEach(b => { b.disabled = true; });
  const form = node('form');
  v.form = form;
  v.panel.append(form);
  const titles = {discard:'Buang kartu ini?',recheck:'Perbaiki draf',adopted:'Tutup kartu duplikat?',consolidate:'Gabungkan ke revisi artikel utama',resume:'Catat perbaikan tahap'};
  form.append(node('h3',titles[mode]));
  const cancel = button('Batal',() => { v.form = null; void load(v).then(() => { if (currentView(v)) v.panel.querySelector(action === 'repair' ? '.cb-row button' : '.cb-row button:last-child')?.focus(); }); });
  const row = node('div',null,{className:'cb-row'});
  row.append(cancel);
  form.append(row);
  cancel.focus();
  const add = el => form.insertBefore(el,row);
  const body = {action,expected_version:data.version};
  let draft,title,description,content,faqInputs=[],evidence,reason;
  if (mode === 'recheck') {
    try {
      const view = await api(url(v.id) + '?edit=1');
      if (!currentView(v) || v.form !== form) return;
      if (view.version !== data.version || !view.draft || view.pending) throw new Error('Draf berubah. Muat ulang kartu.');
      draft = view.draft;
      body.post_hash = draft.hash;
    } catch (error) {
      if (currentView(v) && v.form === form) feedback(v,error.message);
      return;
    }
    title = node('input',null,{value:draft.title,required:true,maxLength:500});
    description = node('textarea',null,{value:draft.description || '',rows:2,maxLength:5000});
    add(label('Judul',title));
    add(label('Deskripsi',description));
    content = node('textarea',null,{value:draft.content,rows:12,required:true,maxLength:180000});
    add(label('Isi draf (Markdown)',content));
    add(suggestionControl(v,form,content,draft.hash));
    const faq = node('fieldset');
    faq.append(node('legend','FAQ'));
    const addEntry = (q='',a='') => {
      const item = node('div');
      const question = node('input',null,{value:q,required:true,maxLength:1000});
      const answer = node('textarea',null,{value:a,required:true,maxLength:10000,rows:2});
      const row = {question,answer};
      faqInputs.push(row);
      item.append(label('Pertanyaan',question),label('Jawaban',answer),button('Hapus pertanyaan',() => { faqInputs = faqInputs.filter(x => x !== row); item.remove(); }));
      faq.append(item);
    };
    for (const f of draft.faq) addEntry(f.question,f.answer);
    add(faq);
    add(button('Tambah pertanyaan',() => addEntry()));
  }
  if (mode === 'discard') add(node('p','Kartu ' + sid(v.id) + ' akan keluar dari papan aktif. Artikel dan riwayat kartu tetap tersimpan.'));
  if (mode === 'consolidate' || mode === 'adopted') {
    const t = data.target;
    body.target_id = t.id;
    body.target_version = t.version;
    const p = node('p','Artikel utama ' + sid(t.id) + ' · ');
    const a = node('a',t.title,{href:'https://alphadigitalagency.id/blog/' + encodeURIComponent(t.slug),target:'_blank',rel:'noopener noreferrer'});
    p.append(a);
    add(p);
    add(node('p',mode === 'adopted' ? 'Draf yang sama sudah diterbitkan melalui kartu utama. Konfirmasi untuk menutup kartu duplikat.' : 'Brief akan ditambahkan ke kartu revisi artikel utama dan kartu duplikat ini akan ditutup.'));
  }
  if (mode === 'resume') {
    add(node('p','Tahap yang akan dilanjutkan · ' + data.resume_stage));
    evidence = node('input',null,{required:true,maxLength:480,placeholder:'https://…'});
    add(label('Bukti perbaikan',evidence));
  }
  const defaults = {recheck:'Koreksi draf dan periksa kembali temuan QC.',discard:'Kartu dihentikan setelah meninjau temuan pada tahap ini.',
    adopted:'Draf sudah terbit melalui kartu utama ' + (data.target ? sid(data.target.id) : '') + '.',consolidate:'',resume:''};
  reason = node('textarea',null,{value:defaults[mode],required:true,minLength:10,maxLength:1800,rows:2});
  add(label(mode === 'consolidate' ? 'Apa yang perlu ditambahkan ke artikel utama?' : mode === 'resume' ? 'Apa yang sudah diperbaiki?' : 'Alasan',reason));
  const captions = {discard:'Ya, buang kartu',recheck:'Simpan dan periksa ulang',consolidate:'Simpan brief dan tutup duplikat',adopted:'Tutup duplikat',resume:'Simpan dan lanjutkan tahap'};
  const submit = node('button',captions[mode],{type:'submit'});
  submit.dataset.tone = mode === 'discard' ? 'danger' : 'primary';
  row.append(submit);
  let key,previousBody,submitting=false;
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (submitting || !form.reportValidity()) return;
    submitting = true;
    submit.disabled = true;
    cancel.disabled = true;
    body.reason = reason.value.trim();
    if (content) {
      body.title = title.value.trim();
      body.description = description.value || null;
      body.content = content.value;
      body.faq = faqInputs.map(f => ({question:f.question.value,answer:f.answer.value}));
    }
    if (evidence) body.evidence = evidence.value.trim();
    const json = JSON.stringify(body);
    if (previousBody !== json) { key = crypto.randomUUID(); previousBody = json; }
    try {
      const result = await api(url(v.id),{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:json});
      if (currentView(v)) refreshBoard(v,finishText(result));
    } catch (error) {
      if (!currentView(v)) return;
      feedback(v,error.message,error.status === 409);
      submit.disabled = error.status === 409;
      cancel.disabled = false;
    } finally { submitting = false; }
  });
}
function scan() {
  const shell = document.querySelector('.content-board-shell');
  if (!shell) { if (current) clearTimeout(current.timer); current = null; shortcut = null; return; }
  for (const el of shell.querySelectorAll('.cb-shortcuts')) {
    const card = el.previousElementSibling;
    if (!card?.matches('button.kanban-card:has(.attention-blocked)') || cardsId(card) !== Number(el.dataset.id)) el.remove();
  }
  for (const card of shell.querySelectorAll('button.kanban-card:has(.attention-blocked)')) {
    const id = cardsId(card);
    if (!id || card.nextElementSibling?.matches('.cb-shortcuts')) continue;
    const group = node('div',null,{className:'cb-shortcuts'});
    group.dataset.id = id;
    group.setAttribute('role','group');
    group.setAttribute('aria-label','Tindakan ' + sid(id));
    for (const [action,text] of [['repair','Perbaiki'],['discard','Buang']]) {
      group.append(button(text,() => {
        if (current?.id === id && currentView(current) && current.data) {
          if (current.form) { current.form.querySelector('button')?.focus(); return; }
          if (current.data[action === 'repair' ? 'can_fix' : 'can_discard'] && !(action === 'repair' && current.data.pending)) void openForm(current,action);
          else current.panel.scrollIntoView({block:'nearest'});
        } else { shortcut = {id,action}; card.click(); }
      },action === 'repair' ? 'primary' : undefined));
    }
    card.after(group);
  }
  const inspector = shell.querySelector('.board-inspector');
  const id = idIn(inspector?.querySelector('.inspector-header > div > span'));
  const host = inspector?.querySelector('.inspector-body');
  if (current?.id === id && host?.contains(current.panel)) return;
  if (current) { clearTimeout(current.timer); current.panel.remove(); current = null; }
  if (!id || !host) return;
  const panel = node('section',null,{className:'cb-hold',hidden:true});
  panel.setAttribute('aria-label','Tindakan editorial');
  host.prepend(panel);
  current = {id,panel,form:null,data:null,generation:0};
  void load(current);
}
let scheduled=false;
const observe = new MutationObserver(() => {
  if (!scheduled) { scheduled=true; queueMicrotask(() => { scheduled=false; scan(); }); }
});
observe.observe(document.body,{subtree:true,childList:true,characterData:true});
scan();
