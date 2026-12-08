// フレームワークEOL一覧 — 画面ロジック（API: /api/items, /api/catalog, /api/sync）
{
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pd=s=>{if(!s)return null;const[y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d)};
const now=new Date(),T=new Date(now.getFullYear(),now.getMonth(),now.getDate());
const DAY=864e5,days=s=>{const d=pd(s);return d?Math.round((d-T)/DAY):null};
const fmt=s=>s?s.replaceAll('-','/'):'—';
const ST={exp:['EOL済み','var(--red)'],soon:['90日以内','var(--amb)'],year:['1年以内','#c9a000'],ok:['1年以上','var(--ok)'],none:['EOL未定','var(--none)']};
const st=it=>{const d=days(it.eol);return d==null?'none':d<0?'exp':d<=90?'soon':d<=365?'year':'ok'};
const rem=it=>{const d=days(it.eol);if(d==null)return'—';if(d<0)return(-d)+'日経過';return d<=730?d+'日':(d/365).toFixed(1)+'年'};
const byEol=(a,b)=>(days(a.eol)??1e9)-(days(b.eol)??1e9);

let items=[],filt='all',editing=null,undoOp=null,products=[],rels=null,lastSync=null;

// ---- API ----
async function call(method,url,data){
  const r=await fetch(url,{method,headers:data?{'content-type':'application/json'}:{},body:data?JSON.stringify(data):undefined});
  if(r.status===204)return null;
  const j=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(j.error||`HTTP ${r.status}`);
  return j;
}
const msg=t=>{$('save').textContent=t};
async function reload(){
  try{const j=await call('GET','/api/items');items=j.items;lastSync=j.lastSync;render()}
  catch(e){msg('読み込みに失敗しました: '+e.message)}
}

// ---- 表示 ----
function kpis(){
  const c={exp:0,soon:0,year:0,ok:0,none:0};items.forEach(i=>c[st(i)]++);
  const K=[['exp','EOL済み'],['soon','90日以内'],['year','1年以内'],['all','登録数']];
  $('kpis').innerHTML=K.map(([k,l])=>{const v=k==='all'?items.length:c[k];const hot=(k==='soon'&&v>0)||(k==='exp'&&v>0&&!c.soon);
    return`<button class="kpi${hot?' hot':''}" data-k="${k}" aria-pressed="${filt===k}"><b>${v}</b><span>${l}</span></button>`}).join('');
  const nx=items.filter(i=>(days(i.eol)??-1)>=0).sort(byEol)[0];
  $('headline').textContent=c.exp?`${c.exp}件がサポート終了済み`:nx?`次のEOLは${nx.fw} ${nx.ver}（あと${days(nx.eol)}日）`:'フレームワークEOL一覧';
  $('sub').textContent=`${T.getFullYear()}年${T.getMonth()+1}月${T.getDate()}日時点。`+(nx&&c.exp?`次のEOLは${nx.fw} ${nx.ver}、あと${days(nx.eol)}日。`:'')+'登録したバージョンのサポート終了までの残りを表示します。';
}
function view(){
  const q=$('q').value.trim().toLowerCase();
  return items.filter(i=>(filt==='all'||st(i)===filt)&&(!q||(i.fw+' '+i.ver+' '+i.note).toLowerCase().includes(q))).sort(byEol);
}
function timeline(){
  const v=view(),el=$('tl');
  if(!v.length){el.innerHTML=`<div class="empty">${items.length?'条件に合う項目がありません。':'まだ登録がありません。下のフォームから追加してください。'}</div>`;return}
  let s=new Date(T.getFullYear()-1,0,1),e=new Date(T.getFullYear()+2,0,1);
  v.forEach(i=>{const r=pd(i.rel),x=pd(i.eol);if(r&&r<s&&r>new Date(T.getFullYear()-4,0,1))s=new Date(r.getFullYear(),0,1);if(x&&x>=e)e=new Date(x.getFullYear()+1,0,1)});
  const span=e-s,P=d=>Math.max(0,Math.min(100,(d-s)/span*100));
  const narrow=el.clientWidth<520;let ticks='',grid='';
  for(let y=s.getFullYear();y<e.getFullYear();y++){const p=P(new Date(y,0,1));ticks+=`<span class="tick" style="left:${p}%">${narrow?"'"+String(y).slice(2):y}</span>`;grid+=`<span class="g" style="left:${p}%"></span>`}
  const tp=P(T);
  const rows=v.map(i=>{
    const [lab,c]=ST[st(i)],r=pd(i.rel)||s,x=pd(i.eol),a=pd(i.act);
    const l=P(r),rr=x?P(x):100,w=Math.max(rr-l,.6),aw=a?Math.max(0,Math.min(100,(P(a)-l)/w*100)):0;
    const txt=x?fmt(i.eol):'未定',right=rr>78;
    return`<div class="row" data-id="${esc(i.id)}" title="${esc(i.fw+' '+i.ver)}：${lab}"><div class="lab">${esc(i.fw)} ${esc(i.ver)}${i.note?`<small>${esc(i.note)}</small>`:''}</div><div class="track" style="--c:${c}"><div class="bar" style="left:${l}%;width:${w}%${x?'':';border-right-style:dashed;border-radius:4px 0 0 4px'}"><i style="width:${aw}%"></i></div><span class="eolt" style="${right?`right:${100-rr}%`:`left:${rr}%`}">${txt}</span></div></div>`}).join('');
  el.innerHTML=`<div class="grid">${grid}</div><div class="axis"><div class="lab"></div><div class="track">${ticks}</div></div>${rows}`;
  const tr=el.querySelector('.row .track'),box=el.getBoundingClientRect(),tb=tr.getBoundingClientRect();
  el.insertAdjacentHTML('beforeend',`<div class="today" style="left:${tb.left-box.left+tb.width*tp/100}px"><span>今日</span></div>`);
  const g=el.querySelector('.grid');g.style.left=(tb.left-box.left)+'px';g.style.width=tb.width+'px';
}
function table(){
  const v=view();
  $('tb').innerHTML=v.length?v.map(i=>{const k=st(i),[lab,c]=ST[k];const ae=days(i.act);
    return`<tr data-id="${esc(i.id)}" class="${editing===i.id?'sel':''}"><td><b>${esc(i.fw)} ${esc(i.ver)}</b><span class="tag">${i.auto?'自動':'手動'}</span></td><td><span class="pill${k==='year'?' y':''}" style="--c:${c}">${lab}</span></td><td class="n">${rem(i)}</td><td class="d">${fmt(i.eol)}</td><td class="d">${fmt(i.act)}${ae!=null&&ae<0?' <span class="mute">終了</span>':''}</td><td>${esc(i.note)}</td></tr>`}).join('')
  :`<tr><td colspan="6" class="mute">該当なし</td></tr>`;
}
function syncInfo(){
  const s=lastSync;let t='日程の出典: endoflife.date。「自動」の項目は毎日公式日程で更新されます。';
  if(s){const d=new Date(s.at);t+=` 最終更新: ${d.toLocaleString('ja-JP')}（${s.updated}件変更${s.errors?.length?`、警告${s.errors.length}件`:''}）`}
  $('syncinfo').textContent=t;
  if(s?.errors?.length)$('syncinfo').title=s.errors.join('\n');
}
function render(){kpis();timeline();table();syncInfo();
  $('json').value=JSON.stringify(items.map(({product,fw,ver,rel,act,eol,note,auto})=>({product,fw,ver,rel,act,eol,note,auto:!!auto})),null,1)}

// ---- カタログ（endoflife.date）----
async function loadProducts(){
  try{const j=await call('GET','/api/catalog');products=j.data||[];
    $('fwl').innerHTML=products.map(p=>`<option value="${esc(p.label)}">`).join('')}
  catch(e){products=[];$('auto').textContent='公式データ（endoflife.date）に接続できません: '+e.message}
}
const findProduct=name=>{const n=name.trim().toLowerCase();return products.find(p=>p.label.toLowerCase()===n||p.id===n)};
async function onFw(){
  const p=findProduct($('fw').value);rels=null;$('verl').innerHTML='';
  if(!p){$('autoc').checked=false;$('autoc').disabled=true;
    $('auto').textContent=!$('fw').value?'':!products.length?'公式データ（endoflife.date）に接続できていないため、自動更新は使えません。日付を手入力してください'
      :'公式データにない名前です。候補から選ぶと自動更新できます（そのまま登録すると手動扱い）';return}
  $('autoc').disabled=false;$('autoc').checked=true;
  try{const j=await call('GET','/api/catalog/'+encodeURIComponent(p.id));if(findProduct($('fw').value)!==p)return;
    rels=j.data;$('verl').innerHTML=rels.releases.map(r=>`<option value="${esc(r.ver)}">`).join('');onVer()}
  catch(e){$('auto').textContent='公式データを取得できませんでした: '+e.message}
}
function onVer(){
  const r=rels?.releases.find(x=>x.ver===$('ver').value.trim());
  if(r){$('rel').value=r.rel;$('act').value=r.act;$('eol').value=r.eol;$('autoc').checked=true;
    $('auto').textContent='公式日程を自動入力しました'+(r.eol?'':'（EOLは未発表）')}
  else if(rels)$('auto').textContent=$('ver').value?'このバージョンは公式データにありません（候補から選ぶと自動入力されます）':'';
}
$('fw').addEventListener('change',onFw);
$('fw').addEventListener('input',()=>{if(findProduct($('fw').value))onFw()});
$('ver').addEventListener('input',onVer);
for(const k of['rel','act','eol'])$(k).addEventListener('input',()=>{$('autoc').checked=false;$('auto').textContent='日付を手で変更したため、自動更新をオフにしました'});

// ---- 登録・編集 ----
const F=['fw','ver','rel','act','eol','note'];
function formData(){const o={};F.forEach(k=>o[k]=$(k).value.trim());const p=findProduct(o.fw);o.product=p?p.id:'';o.auto=!!p&&$('autoc').checked;return o}
function resetForm(){editing=null;$('f').reset();rels=null;$('auto').textContent='';$('autoc').disabled=false;$('ftitle').textContent='バージョンを登録';$('sub2').textContent='登録する';$('cancel').hidden=$('del').hidden=true;table()}
function edit(id){const it=items.find(i=>i.id===id);if(!it)return;editing=id;F.forEach(k=>$(k).value=it[k]||'');
  onFw().then(()=>{$('rel').value=it.rel;$('act').value=it.act;$('eol').value=it.eol;$('autoc').checked=!!it.auto;$('auto').textContent=''});
  $('ftitle').textContent=`${it.fw} ${it.ver} を編集`;$('sub2').textContent='更新する';$('cancel').hidden=$('del').hidden=false;table();
  if(innerWidth<900)$('f').scrollIntoView({behavior:'smooth',block:'start'})}
const strip=({product,fw,ver,rel,act,eol,note,auto})=>({product,fw,ver,rel,act,eol,note,auto:!!auto});
// fn は処理を行い、取り消し用の関数（なければ null）を返す
async function run(fn,label){
  try{msg('保存中…');const u=await fn();undoOp=u||null;$('undo').hidden=!u;msg(label);await reload()}
  catch(e){msg('保存に失敗しました: '+e.message)}
}
$('f').addEventListener('submit',e=>{e.preventDefault();const o=formData();if(!o.fw||!o.ver)return;const id=editing;
  if(id){const before=strip(items.find(i=>i.id===id));run(async()=>{await call('PUT','/api/items/'+id,o);return()=>call('PUT','/api/items/'+id,before)},'更新しました')}
  else run(async()=>{const c=await call('POST','/api/items',o);return()=>call('DELETE','/api/items/'+c.id)},'登録しました');
  resetForm()});
$('cancel').onclick=resetForm;
$('del').onclick=()=>{const id=editing,it=items.find(i=>i.id===id);resetForm();
  run(async()=>{await call('DELETE','/api/items/'+id);return()=>call('POST','/api/items',strip(it))},`${it.fw} ${it.ver} を削除しました`)};
$('undo').onclick=()=>{const u=undoOp;if(!u)return;undoOp=null;$('undo').hidden=true;run(async()=>{await u();return null},'元に戻しました')};
$('sync').onclick=async()=>{const b=$('sync');b.disabled=true;msg('公式日程を取得中…');
  try{const r=await call('POST','/api/sync');msg(`更新完了：${r.checked}件確認、${r.updated}件変更`+(r.errors.length?`、警告${r.errors.length}件`:''));await reload()}
  catch(e){msg('更新に失敗しました: '+e.message)}finally{b.disabled=false}};

document.addEventListener('click',e=>{const r=e.target.closest('[data-id]');if(r&&!r.closest('form'))edit(r.dataset.id);
  const k=e.target.closest('.kpi');if(k){filt=filt===k.dataset.k||k.dataset.k==='all'?'all':k.dataset.k;render()}});
$('q').addEventListener('input',()=>{timeline();table()});

// ---- JSON 入出力 ----
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText($('json').value);$('jmsg').textContent='コピーしました'}catch(e){$('json').select();$('jmsg').textContent='選択しました。Ctrl+Cでコピーしてください'}};
$('load').onclick=async()=>{
  let a;try{a=JSON.parse($('json').value);if(!Array.isArray(a))throw 0}catch(e){$('jmsg').textContent='JSONの形式が正しくありません';return}
  if(!window.confirm(`${a.length}件で一覧全体を置き換えます。よろしいですか？`))return;
  // 旧形式（product なし）は名前から製品IDを補う
  const list=a.filter(x=>x&&x.fw&&x.ver).map(x=>{const p=x.product?{id:x.product}:findProduct(String(x.fw));
    return{...x,product:p?p.id:'',auto:x.auto??!!p}});
  try{await call('PUT','/api/items',{items:list});$('jmsg').textContent=`${list.length}件を読み込みました`;await reload()}
  catch(e){$('jmsg').textContent='読み込みに失敗しました: '+e.message}};

// ---- 起動 ----
const ro=new ResizeObserver(()=>timeline());ro.observe($('tl'));
render();reload();loadProducts();
setInterval(()=>{if(!document.hidden&&!editing)reload()},60000);
addEventListener('focus',()=>{if(!editing)reload()});
}
