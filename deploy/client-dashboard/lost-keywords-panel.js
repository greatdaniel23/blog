import {el} from './editorial-navigation.js';

const endpoint='/api/website/gsc_detect_lost_keywords';
const classes={LOST:'Hilang',DECLINING:'Menurun',RANKING_LOST:'Peringkat turun',EXPOSURE_LOST:'Impresi turun dengan peringkat stabil',
  TRANSFERRED:'Berpindah URL',RECOVERED:'Muncul kembali',RETAINED:'Bertahan',NEW:'Baru teramati',INSUFFICIENT_DATA:'Data terbatas'};
const messages={waiting:'Menunggu sinkronisasi GSC pertama.',syncing:'Sedang mengambil riwayat kueri dari Google Search Console.',
  auth_unavailable:'Otorisasi Google belum tersedia.',access_denied:'Google menolak akses ke properti Alpha.',
  rate_limited:'Kuota Google tercapai. Sinkronisasi akan dicoba kembali.',no_recent_final_data:'Google belum menyediakan tanggal final yang cukup baru.',
  row_cap:'Batas baris harian Google tercapai. Periode ini belum lengkap.',incomplete:'Masih ada tanggal yang belum selesai dikumpulkan.',
  stale:'Pembaruan data terlambat. Hasil di bawah menggunakan periode terakhir yang tersedia.',
  invalid_data:'Format data dari Google belum dapat diproses.',provider_error:'Pengambilan data GSC belum berhasil. Sinkronisasi akan dicoba kembali.'};
const number=new Intl.NumberFormat('id-ID',{maximumFractionDigits:1});
const metric=value=>value==null?'—':number.format(value);
const percent=value=>value==null?'—':number.format(value*100)+'%';
const button=text=>{const node=el('button',text);node.type='button';return node;};
function input(label,name,type,value) {
  const wrap=el('label',label), field=el('input');field.type=type;field.name=name;field.value=value;wrap.append(field);
  return {wrap,field};
}
function link(url,label) {
  const a=el('a',label??url);a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;
}
async function read(params,signal) {
  const res=await fetch(endpoint+'?'+params,{credentials:'same-origin',cache:'no-store',signal});
  const data=await res.json().catch(()=>null);
  if (!res.ok || !data) throw new Error(data?.error?.message|| (typeof data?.error==='string'?data.error:null) ||
    (res.status===403?'Akun ini belum memiliki akses baca editorial.':'Laporan belum dapat dibaca.'));
  return data;
}
function filters() {
  const form=el('form',null,'ed-panel ed-keyword-filters'), line=el('div',null,'ed-keyword-controls');
  const query=input('Cari kueri atau URL','q','search',''), select=el('select'), label=el('label','Klasifikasi');
  select.name='classification';select.setAttribute('aria-label','Klasifikasi');label.append(select);
  for (const [key,text] of Object.entries({candidates:'Kandidat optimasi',all:'Semua pasangan',...classes})) select.add(new Option(text,key));
  const apply=el('button','Terapkan filter');apply.type='submit';line.append(query.wrap,label,apply);form.append(line);
  const details=el('details'),fields=el('div',null,'ed-keyword-controls');
  details.append(el('summary','Parameter deteksi'),fields);
  for (const [key,text,value,min,max,step] of [
    ['lookback_days','Riwayat (hari)',180,2,180,1],['baseline_days','Periode awal (hari)',28,1,179,1],
    ['comparison_days','Periode akhir (hari)',28,1,179,1],['minimum_impressions','Minimum impresi',10,1,1000000,1],
    ['minimum_visibility_days','Minimum hari terlihat',3,1,180,1],['lost_days','Hari tanpa impresi',14,1,180,1],
    ['drop_percent','Ambang penurunan (%)',70,1,100,1],['ranking_loss_positions','Penurunan posisi',3,1,100,1],
  ]) {
    const {wrap,field}=input(text,key,'number',value);Object.assign(field,{min,max,step,required:true});fields.append(wrap);
  }
  const path=input('Path halaman','page_filter','text','/blog/');path.field.required=true;fields.append(path.wrap);
  const brand=el('label','Kecualikan kueri merek Alpha'),check=el('input');check.type='checkbox';check.name='exclude_brand';check.checked=true;
  brand.prepend(check);fields.append(brand);form.append(details);return form;
}
function listMetrics(entries) {
  const dl=el('dl',null,'ed-metrics ed-panel');
  for(const [term,value] of entries){const div=el('div');div.append(el('dt',term),el('dd',metric(value)));dl.append(div);}
  return dl;
}
function detail(row,data,signal) {
  const box=el('details',null,'ed-keyword-detail');box.append(el('summary','Lihat bukti'));
  box.append(el('p','Pertama terlihat '+row.first_seen+' · Terakhir '+row.last_seen+' · Umur pengamatan '+row.keyword_age+' hari.'),
    el('p','Terlihat '+row.visibility_days+' hari · Puncak '+metric(row.peak_impressions)+' impresi/hari · CTR historis '+percent(row.historical_ctr)+'.'),
    el('p','Publikasi CMS '+(row.published_date??'belum terpetakan')+' · Keyakinan '+({HIGH:'tinggi',MEDIUM:'sedang',LOW:'rendah'}[row.confidence])+'.'),
    el('p','Klik '+metric(row.baseline.clicks)+' → '+metric(row.current.clicks)+' · CTR '+percent(row.baseline.ctr)+' → '+percent(row.current.ctr)+'.'));
  if(row.candidate)box.append(el('p','Prioritas didasarkan pada estimasi kehilangan '+metric(row.priority)+' impresi selama periode akhir.'));
  if(row.alternative_urls.length) {
    box.append(el('strong','URL lain untuk kueri ini'));const ul=el('ul');
    for(const other of row.alternative_urls){const li=el('li');li.append(link(other.url),document.createTextNode(' · '+metric(other.baseline.impressions)+' → '+metric(other.current.impressions)+' impresi'));ul.append(li);}box.append(ul);
  } else box.append(el('p','Belum ada URL alternatif yang terlihat untuk kueri ini pada periode akhir.'));
  let inspection=row.inspection;
  const canonical=el('p');canonical.setAttribute('aria-live','polite');
  function showCanonical(){
    canonical.textContent=inspection?'Canonical pilihan Google · '+(inspection.google_canonical??'belum dilaporkan')+' · '+new Date(inspection.inspected_at*1000).toISOString().slice(0,10):
      'Canonical URL sumber belum diperiksa.';
    if(inspection?.google_canonical && inspection.google_canonical!==row.source_url)canonical.append(' Periksa penggabungan URL sebelum mengubah isi artikel.');
  }
  const inspect=button('Periksa canonical'),download=button('Unduh bukti untuk analisis semantik');
  inspect.addEventListener('click',async()=>{
    inspect.disabled=true;canonical.textContent='Memeriksa URL di Google…';
    try {const result=await read(new URLSearchParams({inspect:row.source_url}),signal);if(!result.inspection) throw Error('Hasil inspeksi belum tersedia.');inspection=result.inspection;showCanonical();}
    catch(error){if(!signal.aborted)canonical.textContent=error.message;}
    finally{inspect.disabled=false;}
  });
  download.addEventListener('click',()=>{
    const payload={tool:'gsc_detect_lost_keywords',property:data.sync.property,period:data.period,parameters:data.options,
      ...row,inspection,review:['Periksa canonical dan cakupan konten yang sudah tersedia.','Pertimbangkan pola musiman dan kueri yang disembunyikan GSC.']};
    const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='discovery-kata-kunci.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  showCanonical();const actions=el('div',null,'ed-pager');actions.append(inspect,download);box.append(canonical,actions);return box;
}
function table(data,signal) {
  const wrap=el('div',null,'ed-table-wrap'),table=el('table'),head=table.createTHead().insertRow();
  wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label','Kueri dan bukti perubahan visibilitas');
  for(const label of ['Kueri dan halaman','Klasifikasi','Impresi awal → akhir','Perubahan per hari','Posisi awal → akhir','Hari sejak terlihat']) {
    const th=el('th',label);th.scope='col';head.append(th);
  }
  const tbody=table.createTBody();
  for(const row of data.results) {
    const tr=tbody.insertRow(),cell=tr.insertCell();
    cell.append(el('strong',row.keyword),el('br'),link(row.source_url,row.title??new URL(row.source_url).pathname),detail(row,data,signal));
    tr.insertCell().append(el('span',classes[row.classification],'ed-status'));
    for(const value of [metric(row.baseline.impressions)+' → '+metric(row.current.impressions),percent(row.impression_change),
      metric(row.baseline.position)+' → '+metric(row.current.position),metric(row.days_missing)])tr.insertCell().textContent=value;
  }
  wrap.append(table);return wrap;
}
export function mountLostKeywords(body) {
  const form=filters(),status=el('p'),content=el('div',null,'ed-keyword-results');status.setAttribute('role','status');
  body.append(form,status,content);
  const lifetime=new AbortController();let current,offset=0,applied;
  function settings(){
    const params=new URLSearchParams(new FormData(form));params.set('exclude_brand',String(form.elements.exclude_brand.checked));
    params.set('impression_drop_threshold',String(Number(params.get('drop_percent'))/100));params.delete('drop_percent');return params;
  }
  async function load(){
    current?.abort();const request=new AbortController();current=request;status.textContent='Memuat data Search Console…';
    content.replaceChildren();const params=new URLSearchParams(applied);params.set('offset',offset);
    try {
      const data=await read(params,request.signal);if(request.signal.aborted)return;
      const hint=messages[data.sync?.status];
      if(!data.period){
        status.textContent=hint??messages.waiting;
        const retry=button('Periksa lagi');retry.onclick=load;content.append(retry);return;
      }
      status.textContent=(hint?hint+' ':'')+'Data final GSC per '+data.period.end+' · '+data.sync.property;
      const section=el('section',null,'ed-panel');
      section.append(el('h2','Perubahan visibilitas'),el('p','Periode awal '+data.period.baseline_start+' – '+data.period.baseline_end+
        ' dibandingkan dengan '+data.period.comparison_start+' – '+data.period.end+'.'),
        el('p','GSC menyembunyikan sebagian kueri. Periksa URL lain, canonical, dan pola musiman sebelum mengoptimasi artikel.'));
      content.append(listMetrics([['Pasangan kueri–URL',data.total],['Kandidat optimasi',data.candidates],['Berpindah URL',data.counts.TRANSFERRED]]),section);
      if(!data.results.length) {section.append(el('p','Tidak ada pasangan kueri–URL yang cocok dengan filter ini.','ed-empty'));return;}
      section.append(table(data,lifetime.signal));
      const pager=el('div',null,'ed-pager'),prev=button('Sebelumnya'),next=button('Berikutnya');
      offset=data.offset;prev.disabled=offset===0;next.disabled=offset+data.results.length>=data.filtered;
      prev.onclick=()=>{offset-=data.size;load();};next.onclick=()=>{offset+=data.size;load();};
      pager.append(prev,el('span',(offset+1)+'–'+(offset+data.results.length)+' dari '+data.filtered),next);section.append(pager);
    } catch(error){if(!request.signal.aborted){status.textContent=error.message;const retry=button('Coba lagi');retry.onclick=load;content.append(retry);}}
  }
  form.onsubmit=event=>{event.preventDefault();offset=0;applied=settings();load();};
  applied=settings();load();return ()=>{current?.abort();lifetime.abort();};
}
