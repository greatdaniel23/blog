const sheet = document.createElement('style');
sheet.textContent = `
  .cb-hold,.cb-shortcuts,.cb-notice{box-sizing:border-box}
  .cb-hold{padding:1rem;margin:0 0 .75rem;border:1px solid #94a3b8;border-inline-start:3px solid #bd6d25;border-radius:.55rem;color:inherit}
  .cb-hold h3,.cb-hold p,.cb-hold ul{margin:0 0 .65rem}.cb-hold p,.cb-hold li{font-size:.875rem;overflow-wrap:anywhere}
  .cb-hold label{display:grid;gap:.3rem;margin:.65rem 0;font-size:.875rem;font-weight:600}
  .cb-hold :is(textarea,input){width:100%;min-width:0;box-sizing:border-box;border:1px solid #94a3b8;border-radius:.35rem;padding:.45rem;font:inherit;color:inherit;background:transparent}
  .cb-hold textarea{min-height:3rem;resize:vertical}.cb-hold fieldset{min-width:0;margin:.65rem 0;padding:.65rem;border:1px solid #94a3b8;border-radius:.35rem}
  .cb-hold .experience-preview{max-height:30rem;overflow:auto;padding:.7rem;border:1px solid #94a3b8;border-radius:.35rem;margin:.6rem 0}.cb-hold .experience-preview h5{font-size:1rem;margin:.8rem 0 .35rem}.cb-hold .experience-preview a{text-decoration:underline}\n  .cb-hold .experience-text{white-space:pre-wrap}.cb-hold .experience-draft{max-height:18rem;overflow:auto;margin-top:.5rem}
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
function notice(shell, message, result) {
  if (!shell?.isConnected) return;
  shell.querySelector('.cb-notice')?.remove();
  const box = node('div',null,{className:'cb-notice'});
  const status = node('span',message);
  status.setAttribute('role','status');
  box.append(status);
  if (result) addProof(box,result);
  box.append(button('Tutup',() => box.remove()));
  shell.querySelector('.content-board-heading')?.after(box);
}
function refreshBoard(v, text, result) {
  const shell = v.panel.closest('.content-board-shell');
  notice(shell,text,result);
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
function addProof(host,result) {
  const e=result.evidence || {};
  const proof=node('details');
  proof.append(node('summary','Lihat bukti pemeriksaan'));
  if (e.slug) proof.append(node('a','Artikel utama '+sid(result.target_id),{href:'https://alphadigitalagency.id/blog/'+encodeURIComponent(e.slug),target:'_blank',rel:'noopener noreferrer'}));
  for (const m of e.matches || []) proof.append(node('p',m.need),node('blockquote',m.target));
  if (e.before?.length) proof.append(node('p','Temuan awal · '+e.before.join(' · ')));
  if (e.unsourced_before!==undefined) proof.append(node('p','Klaim angka tanpa sumber · '+e.unsourced_before+' → '+e.unsourced_after));
  for (const text of e.applied || []) proof.append(node('p',text));
  if (e.gate) proof.append(node('p','Pemeriksaan · '+e.gate+(result.status==='verified'?' · lulus':'')));
  for (const g of e.gates || []) proof.append(node('p',g.gate+' · bukti #'+g.id));
  if (proof.childNodes.length>1) host.append(proof);
}
function resultText(r) {
  if (r.action==='discard') return 'Kartu dibuang dari papan. Riwayatnya tersimpan.';
  if (r.status==='verified') return r.evidence.summary || 'Temuan teratasi. Draf lulus QC dan diteruskan ke HERALD Review.';
  if (r.status==='awaiting_revision') return 'Belum selesai. Kartu menunggu revisi artikel utama di '+sid(r.revision_id)+'.';
  if (r.status==='needs_input') return r.evidence.next || r.evidence.summary || 'Pemeriksaan masih menemukan masalah.';
  if (r.status==='cancelled') return 'Permintaan perbaikan dibatalkan.';
  if (r.status==='unverified_brief') return 'Brief revisi tercatat di '+sid(r.revision_id)+'. Penyelesaian temuan ini belum diverifikasi.';
  return 'Perbaikan masuk antrean. Hasil pemeriksaan akan tampil di kartu ini.';
}
const rewriteURL=id=>'/api/website/content-board/'+id+'/daniel-experience';
const linkLines=links=>(links||[]).map(s=>s.label+' | '+s.url).join('\n');
function showExperience(v,e) {
  v.panel.append(node('h3','Daniel Experience'));
  if (e.saved) {
    v.panel.append(node('p',e.saved.point_of_view_id,{className:'experience-text',lang:'id'}));
    if (e.saved.point_of_view_en) v.panel.append(node('p',e.saved.point_of_view_en,{className:'experience-text',lang:'en'}));
    return;
  }
  if (e.herald_revision) {
    v.panel.append(node('p','HERALD meminta revisi. Tambahkan pengamatan Daniel dan lampirkan bukti proyek yang mendukungnya sebelum mengirim draf kembali ke QC.'));
    if (e.review_reason) v.panel.append(node('p',e.review_reason));
  }
  if (!e.can_record) {v.panel.append(node('p',e.message));return;}
  const draft=node('details');
  draft.append(node('summary','Baca draf saat ini'),node('strong',e.draft.title),node('p',e.draft.content,{className:'experience-text experience-draft',lang:'id'}));
  const previous=e.preview||e.integrated;
  const form=node('form'),ctx=node('textarea',null,{rows:5,required:true,maxLength:6000,lang:'id',value:v.context??previous?.context??''});
  const refs=node('textarea',null,{rows:3,maxLength:16000,value:v.links??linkLines(previous?.links),placeholder:'Judul sumber | https://contoh.id/panduan'});
  const generate=node('button','Generate ulang konten',{type:'submit'});
  generate.dataset.tone='primary';
  form.append(label('Konteks pengalaman Daniel',ctx),node('p','Apa yang Anda amati, keputusan apa yang Anda ambil, dan apa yang Anda pelajari? Berikan detail yang boleh dibagikan kepada pembaca.'),
    label('Tautan informasi pendukung (opsional)',refs),node('p','Masukkan satu URL per baris. Jika kosong, sistem mencari bacaan terkait di blog. Tautan dalam draf tetap dipertahankan.'),generate);
  const status=node('p');status.setAttribute('role','status');
  v.panel.append(draft,form,status);
  const review=node('div');
  const approve=button('Setujui versi ini dan lanjut ke Twin Building',()=>void confirmIntegrated(),'primary');
  if(e.integrated && !e.herald_revision) v.panel.append(node('p','Versi yang memuat pengalaman Daniel sudah kembali dari pemeriksaan.'),approve);
  const evidence=node('fieldset'),source=node('input',null,{maxLength:500}),date=node('input',null,{type:'date'}),quote=node('textarea',null,{rows:3,maxLength:8000});
  evidence.append(node('legend','Bukti proyek untuk HERALD (opsional)'),node('p','Salin kutipan dari catatan proyek asli yang boleh ditinjau. Lampiran ini hanya dibaca peninjau.'),
    label('Rujukan dokumen atau URL',source),label('Tanggal pengamatan',date),label('Kutipan asli dari catatan proyek',quote));
  v.panel.append(review);v.form=form;
  let active=e.preview;
  let inputAtPreview=active?JSON.stringify([active.context,linkLines(active.links)]):'';
  const inputKey=()=>JSON.stringify([ctx.value.trim(),refs.value.trim()]);
  function sync() {
    v.context=ctx.value;v.links=refs.value;
    generate.disabled=!!v.sending||!ctx.value.trim();ctx.readOnly=refs.readOnly=!!v.sending;
    review.hidden=!active||inputKey()!==inputAtPreview;
    approve.hidden=e.herald_revision||!e.integrated||!review.hidden || inputKey()!==JSON.stringify([e.integrated.context,linkLines(e.integrated.links)]);
    approve.disabled=!!v.sending;
    evidence.disabled=!!v.sending;
    review.querySelectorAll('button').forEach(b=>b.disabled=!!v.sending);
  }
  function display() {
    review.replaceChildren();
    if(!active)return;
    review.append(node('h4','Pratinjau artikel'),node('strong',e.draft.title));
    const body=node('div',null,{className:'experience-preview',lang:'id'});body.tabIndex=0;
    body.setAttribute('aria-label','Isi artikel hasil penulisan ulang');
    for(const block of active.reader||[]) {
      const line=node(block.heading?'h5':'p');
      for(const part of block.parts) line.append(part.url?node('a',part.text,{href:part.url,target:'_blank',rel:'noopener noreferrer'}):document.createTextNode(part.text));
      body.append(line);
    }
    if(!body.childNodes.length) body.append(node('p',active.content,{className:'experience-text'}));
    review.append(body,node('p',active.preserved+' tautan lama dipertahankan. '+active.added.length+' tautan pendukung baru ditambahkan.'));
    if(active.added.length) {
      const list=node('ul');
      for(const ref of active.added){const li=node('li');li.append(node('a',ref.label,{href:ref.url,target:'_blank',rel:'noopener noreferrer'}));list.append(li);}
      review.append(list);
    }
    review.append(evidence,button('Gunakan versi ini dan kirim ke QC',()=>void apply(),'primary'));
  }
  const initial={expected_version:v.data.version,source_hash:e.source_hash};
  async function run(working,action) {
    if(v.sending||!currentView(v))return;
    v.sending=true;sync();status.textContent=working;v.panel.querySelector('[role=alert]')?.remove();
    try{await action();}
    catch(error){if(currentView(v)){status.textContent='';feedback(v,error.message,error.status===409);}}
    finally{v.sending=false;if(currentView(v))sync();}
  }
  form.addEventListener('input',()=>{status.textContent='';sync();});
  form.addEventListener('submit',event=>{
    event.preventDefault();if(!form.reportValidity()||!ctx.value.trim())return;
    void run('Workers AI sedang menulis ulang draf…',async()=>{
      const key=inputKey();
      if(v.pendingInput!==key){v.generationKey=crypto.randomUUID();v.pendingInput=key;}
      const res=await api(rewriteURL(v.id),{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':v.generationKey},
        body:JSON.stringify({...initial,action:'generate',context:ctx.value.trim(),links:refs.value.trim()})});
      if(!currentView(v))return;
      v.pendingInput=null;active=res.preview;inputAtPreview=key;
      display();status.textContent='Pratinjau siap dibaca. Draf asli masih tersimpan.';
    });
  });
  async function apply() {
    if(!active||inputKey()!==inputAtPreview)return;
    const hasEvidence=!!(source.value.trim()||date.value||quote.value.trim());
    const proof=hasEvidence?{source_ref:source.value.trim(),observed_at:date.value,body:quote.value.trim()}:null;
    if (proof && (proof.source_ref.length<3 || !proof.observed_at || proof.body.length<40)) {
      feedback(v,'Lengkapi rujukan, tanggal pengamatan, dan minimal 40 karakter kutipan asli.');
      return;
    }
    await run('Menyimpan versi yang dipilih…',async()=>{
      await api(rewriteURL(v.id),{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({...initial,action:'apply',preview_id:active.id,project_evidence:proof})});
      if(currentView(v))refreshBoard(v,'Versi yang dipilih untuk '+sid(v.id)+' tersimpan dan masuk QC ulang.');
    });
  }
  async function confirmIntegrated() {
    if(!e.integrated||approve.hidden)return;
    await run('Menyimpan persetujuan…',async()=>{
      v.approvalKey??=crypto.randomUUID();
      await api('/api/website/content-board/'+v.id+'/transitions',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':v.approvalKey},
        body:JSON.stringify({action:'daniel_approve',from_stage:'DANIEL_REVIEW',to_stage:'TWIN_BUILDING',expected_version:v.data.version,
          experience:{source_hash:e.source_hash,text_id:e.integrated.excerpt}})});
      if(currentView(v))refreshBoard(v,'Versi artikel '+sid(v.id)+' disetujui untuk Twin Building.');
    });
  }
  display();sync();
}
async function load(v,poll=false) {
  if (!currentView(v)) return;
  const generation=++v.generation;
  try {
    const data=await api(url(v.id));
    if (!currentView(v) || generation!==v.generation) return;
    if (poll && data.stage!=='BLOCKED' && data.resolution?.status==='verified') {
      refreshBoard(v,resultText(data.resolution),data.resolution);
      return;
    }
    v.data=data; v.form=null;
    v.panel.replaceChildren();
    v.panel.toggleAttribute('data-blocked',data.stage==='BLOCKED');
    v.panel.hidden=data.stage!=='BLOCKED' && !data.briefs?.length && !data.resolution && !data.experience;
    if (data.experience) showExperience(v,data.experience);
    if (data.briefs?.length) {
      v.panel.append(node('h3','Revisi artikel utama'));
      const t=data.briefs[0];
      v.panel.append(node('a',sid(t.target_id)+' · '+t.title,{href:'https://alphadigitalagency.id/blog/'+encodeURIComponent(t.slug),target:'_blank',rel:'noopener noreferrer'}));
      const list=node('ul');
      for (const b of data.briefs) {
        const state=b.status==='verified'?'Terverifikasi pada artikel utama':b.status==='awaiting_revision'?'Menunggu revisi terverifikasi':'Brief lama, penyelesaian belum diverifikasi';
        list.append(node('li',sid(b.work_item_id)+' — '+b.reason+' · '+state));
      }
      v.panel.append(list);
    }
    if (data.stage==='BLOCKED') {
      v.panel.append(node('h3','Masalah yang menghentikan kartu'),node('p',data.reason || 'Menunggu verifikasi tahap editorial.'));
      if (data.criteria) v.panel.append(node('p','Syarat selesai · '+data.criteria));
    }
    const r=data.resolution;
    if (r) {
      const message=node('p',resultText(r)); message.setAttribute('role','status'); v.panel.append(message);
      for (const g of r.evidence.gaps || []) v.panel.append(node('p',g));
      if (r.status==='needs_input' && r.evidence.trial?.length) v.panel.append(node('p','Masih gagal saat diuji · '+r.evidence.trial.join(' · ')));
      addProof(v.panel,r);
    }
    if (data.stage!=='BLOCKED') return;
    if (data.message) v.panel.append(node('p',data.message));
    if (data.pending && !r) v.panel.append(node('p','Menunggu hasil QC yang sedang berjalan.'));
    const actions=node('div',null,{className:'cb-row'});
    const repair=button('Perbaiki',()=>openForm(v,'repair'),'primary');
    const discard=button('Buang',()=>openForm(v,'discard'));
    repair.disabled=!data.can_fix||data.pending; discard.disabled=!data.can_discard;
    actions.append(repair,discard); v.panel.append(actions);
    if (!data.can_fix && !data.can_discard && data.mode!=='held') v.panel.append(node('p','Akun ini hanya dapat melihat tindakan pada kartu ini.'));
    clearTimeout(v.timer);
    if (data.pending) v.timer=setTimeout(()=>{if(currentView(v)&&!v.form)void load(v,true);},10000);
    if (shortcut?.id===v.id) { const which=shortcut.action;shortcut=null;(which==='repair'?repair:discard).click(); }
  } catch(error) { if(currentView(v)){v.panel.hidden=false;feedback(v,error.message,true);} }
}
async function send(v,body) {
  if (!currentView(v)||v.sending) return;
  const json=JSON.stringify(body);
  if (json!==v.lastJSON) {v.key=crypto.randomUUID();v.lastJSON=json;}
  v.sending=true;
  const controls=[...v.panel.querySelectorAll('button')];
  const disabled=controls.map(b=>b.disabled);
  controls.forEach(b=>{b.disabled=true;});
  const working=node('p',body.action==='discard'?'Mengarsipkan kartu…':v.data.target?'Memeriksa artikel utama dan bukti isinya…':'Memulai pemeriksaan…');
  working.setAttribute('role','status');v.panel.append(working);
  try {
    const r=await api(url(v.id),{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':v.key},body:json});
    if (!currentView(v)) return;
    v.lastJSON=null;
    if (r.action==='discard'||r.status==='verified'){refreshBoard(v,resultText(r),r);return;}
    await load(v);
  } catch(error) {
    if (currentView(v)) {
      controls.forEach((b,i)=>{b.disabled=disabled[i];}); working.remove();
      feedback(v,error.message,error.status===409);
    }
  } finally {v.sending=false;}
}
async function openForm(v,action) {
  if (!currentView(v)||v.form||v.sending) return;
  const d=v.data, body={action,expected_version:d.version}, r=d.resolution;
  const targeted=action==='repair' && d.mode==='recheck' && r?.status==='needs_input' &&
    (r.evidence.fields?.length||r.evidence.faq_required);
  if (action==='repair' && !d.target && !targeted) { await send(v,body);return; }
  clearTimeout(v.timer);
  v.panel.querySelectorAll('.cb-row button').forEach(b=>{b.disabled=true;});
  const form=node('form');v.form=form; v.panel.append(form);
  const row=node('div',null,{className:'cb-row'});
  const cancel=button('Batal',()=>load(v));
  const draftFields=[]; let reason,faqFields;
  let caption;
  if (action==='discard') {
    form.append(node('h3','Buang kartu ini?'),node('p','Kartu '+sid(v.id)+' akan diarsipkan dari papan aktif.'));
    reason=node('textarea',null,{value:'Kartu dihentikan setelah meninjau temuan pada tahap ini.',required:true,minLength:10,maxLength:1800});
    form.append(label('Alasan',reason)); caption='Ya, buang kartu';
  } else if (d.target) {
    const t=d.target;
    body.target_id=t.id;body.target_version=t.version;
    form.append(node('h3','Verifikasi artikel utama'),node('a',t.title,{href:'https://alphadigitalagency.id/blog/'+encodeURIComponent(t.slug),target:'_blank',rel:'noopener noreferrer'}));
    form.append(node('p',d.mode==='adopted'?'Kartu duplikat dapat ditutup setelah ID draf cocok dengan artikel yang telah terbit.':'Kartu duplikat dapat ditutup setelah isi artikel utama terbukti mencakup kebutuhan pembaca. Bagian yang masih kurang akan masuk ke revisi dan kartu ini tetap terbuka.'));
    caption='Verifikasi dan selesaikan';
  } else {
    form.append(node('h3','Tindak lanjuti temuan QC'));
    for(const field of r.evidence.fields||[]) {
      const input=node('textarea',null,{value:field.text,rows:3,maxLength:3200});
      form.append(label('Bagian '+(field.id+1)+' yang memuat klaim tanpa sumber',input));draftFields.push({field,input});
    }
    if(r.evidence.faq_required) {
      faqFields=[];
      const faq=(d.faq||[]).slice();
      while(faq.length<3) faq.push({question:'',answer:''});
      for(const f of faq) {
        const q=node('input',null,{value:f.question,maxLength:1000});
        const a=node('textarea',null,{value:f.answer,maxLength:10000,rows:2});
        form.append(label('Pertanyaan FAQ',q),label('Jawaban FAQ',a));faqFields.push({q,a});
      }
    }
    caption='Periksa kembali penyelesaian';
  }
  const submit=node('button',caption,{type:'submit'});submit.dataset.tone=action==='discard'?'danger':'primary';
  row.append(cancel,submit);form.append(row);cancel.focus();
  form.addEventListener('submit',event=>{
    event.preventDefault(); if(!form.reportValidity())return;
    if(reason) body.reason=reason.value.trim();
    if(targeted) {
      const passages=draftFields.filter(({input,field})=>input.value!==field.text).map(({input,field})=>({id:field.id,original:field.text,text:input.value.trim()}));
      const faq=faqFields?.map(({q,a})=>({question:q.value,answer:a.value}));
      body.input=passages.length||faq?{passages,faq}:undefined;
    }
    void send(v,body);
  });
}
function experienceLabels(shell) {
  const column=shell.querySelector('[aria-labelledby="column-daniel_approval"]');
  const mini=shell.querySelector('.stage-minimap button[title*="Daniel Approval"]');
  const rename=text=>text.replace('Daniel Approval','Daniel Experience');
  const renameAttribute=(el,attr)=>{const old=el?.getAttribute(attr);if(old?.includes('Daniel Approval'))el.setAttribute(attr,rename(old));};
  const renameText=el=>{if(el?.textContent.includes('Daniel Approval'))el.textContent=rename(el.textContent);};
  renameAttribute(mini,'title');renameText(mini?.querySelector('span:nth-child(2)'));
  renameText(column?.querySelector('h2'));
  renameText(shell.querySelector('option[value="daniel_approval"]'));
  const empty=column?.querySelector('.kanban-empty span');
  if (empty?.textContent==='ATELIER-passed drafts wait for an explicit decision.') empty.textContent='Draf yang lolos ATELIER menunggu sudut pandang Daniel.';
  else renameText(empty);
  const filter=column?.querySelector('.column-quick-filter input');
  renameAttribute(filter,'aria-label');renameAttribute(filter,'placeholder');
  for (const card of column?.querySelectorAll('button[aria-label*="Daniel Approval"]')||[]) renameAttribute(card,'aria-label');
  for (const fact of column?.querySelectorAll('.kanban-card-fact')||[]) if (fact.textContent==='Awaiting decision') fact.textContent='Menunggu sudut pandang Daniel';
  for (const field of shell.querySelectorAll('.inspector-sections dd')) if (field.textContent==='Daniel Approval') renameText(field);
  const approve=shell.querySelector('.inspector-footer option[value="daniel_approve"]');
  if (approve) {approve.hidden=true;approve.disabled=true;}
}
function scan() {
  const shell = document.querySelector('.content-board-shell');
  if (!shell) { if (current) clearTimeout(current.timer); current = null; shortcut = null; return; }
  experienceLabels(shell);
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
