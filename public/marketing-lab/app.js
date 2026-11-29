import { buildPrompt } from './prompt.js';
const $ = id => document.getElementById(id);
const form = $('lab-form');
let modules = [], selected, states = {}, generated = false;
const contextIds = ['business','description','goal','evidence','constraints','language'];
function announce(message) { $('status').textContent = message; }
function remember() {
  if (selected) states[selected.id] = Object.fromEntries([...$('tool-fields').querySelectorAll('textarea')].map(el => [el.name,el.value]));
}
function invalidate() {
  if (generated) { $('copy').disabled = true; $('download').disabled = true; $('output-note').textContent = 'Isian berubah. Klik Buat prompt untuk memperbarui hasil.'; }
  const all = [...form.querySelectorAll('input,textarea')];
  $('completion').textContent = `${all.filter(e=>e.value.trim()).length} dari ${all.length} isian terisi`;
}
function choose(id) {
  remember(); selected = modules.find(m=>m.id === id) || modules[0];
  $('tool-name').textContent = selected.name; $('tool-intro').textContent = selected.intro;
  $('when').textContent = selected.when; $('data-help').textContent = selected.data;
  $('pdf-link').href = `/marketing-lab/pdf/${selected.id}.pdf`;
  $('pdf-link').setAttribute('download', `Alpha-${selected.id}.pdf`);
  $('tool-fields').replaceChildren();
  selected.fields.forEach(([label,hint],i)=> {
    const wrap=document.createElement('div'), lab=document.createElement('label'), help=document.createElement('p'), area=document.createElement('textarea');
    lab.htmlFor=`field${i}`; lab.textContent=label;
    help.id=`help${i}`; help.className='hint'; help.textContent=hint;
    area.id=area.name=`field${i}`; area.rows=3; area.maxLength=6000; area.setAttribute('aria-describedby',help.id);
    area.placeholder='Isi yang diketahui; kosongkan jika belum ada data.'; area.value=states[selected.id]?.[area.name]||'';
    wrap.append(lab,help,area); $('tool-fields').append(wrap);
  });
  document.querySelectorAll('[data-tool]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tool===selected.id)));
  history.replaceState(null,'',`#${selected.id}`);
  $('output').value=''; generated=false; $('copy').disabled=$('download').disabled=true;
  $('output-note').textContent='Prompt akan tampil setelah Anda mengisi konteks dan memilih Buat prompt.';
  invalidate();
}
form.addEventListener('input',invalidate);
form.addEventListener('submit',e=> {
  e.preventDefault();
  if(!form.reportValidity() || !selected) return;
  if(!['business','description','goal'].every(id=>$(id).value.trim())) { announce('Isi nama bisnis, deskripsi, dan tujuan dengan teks yang bermakna.'); return; }
  remember(); const context=Object.fromEntries(contextIds.map(id=>[id,$(id).value]));
  $('output').value=buildPrompt(selected,context,states[selected.id]||{}); generated=true;
  $('copy').disabled=$('download').disabled=false;
  $('output-note').textContent='Siap disalin ke AI pilihan Anda. Hasil ini adalah prompt, bukan hasil analisis AI.';
  announce('Prompt berhasil dibuat. Salin lalu tempel ke percakapan AI Anda.');
  $('result').scrollIntoView({behavior:'smooth',block:'start'});
});
$('copy').addEventListener('click',async()=> {
  try { await navigator.clipboard.writeText($('output').value); announce('Prompt sudah disalin.'); }
  catch { $('output').focus(); $('output').select(); announce('Clipboard tidak tersedia. Teks dipilih; gunakan Ctrl+C atau menu Salin pada perangkat Anda.'); }
});
$('download').addEventListener('click',()=> {
  const url=URL.createObjectURL(new Blob([$ ('output').value],{type:'text/plain;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=`Alpha-prompt-${selected.id}.txt`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
$('example').addEventListener('click',()=> {
  $('example-text').textContent=selected.example; $('example-panel').hidden=!$('example-panel').hidden;
  $('example').setAttribute('aria-expanded',String(!$('example-panel').hidden));
});
$('reset').addEventListener('click',()=> {
  if(!confirm('Hapus semua isian dan prompt untuk seluruh tools?'))return;
  HTMLFormElement.prototype.reset.call(form); states={}; selected=null; choose(modules[0].id); announce('Semua isian telah dihapus.');
});
try {
  const response=await fetch('/marketing-lab/modules.json'); if(!response.ok)throw new Error('load');
  modules=(await response.json()).slice(0,6);
  modules.forEach((m,i)=> {
    const b=document.createElement('button');b.type='button';b.dataset.tool=m.id;b.className='tool-button';
    const num=document.createElement('span'), title=document.createElement('strong'), sub=document.createElement('small');
    num.textContent=`0${i+1}`;title.textContent=m.name;sub.textContent=m.tag;b.append(num,title,sub);
    b.addEventListener('click',()=>{choose(m.id); $('example-panel').hidden=true; $('example').setAttribute('aria-expanded','false');}); $('tools').append(b);
  });
  choose(location.hash.slice(1)); $('workspace').hidden=false; $('loading').hidden=true;
} catch { $('loading').textContent='Form belum dapat dimuat. Muat ulang halaman atau gunakan PDF di bawah untuk melanjutkan latihan.'; }
