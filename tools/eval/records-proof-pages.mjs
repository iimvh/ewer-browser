import {createHash,sign} from 'node:crypto';

const record=(id,text='Object '+id)=>({id,text});
const two=[record('1'),record('2')],four=[...two,record('3'),record('4')];
export const cases=[
  {key:'static',initial:two,expected:two},
  {key:'neutral',initial:two,expected:two,status:'Page ready.'},
  ...[80,240,900].map(delay=>({key:'delayed-'+delay,initial:two,expected:four,delay})),
  {key:'signed-static',initial:two,expected:two,proof:'valid'},
  {key:'signed-empty',initial:[],expected:[],proof:'valid'},
  {key:'signed-pending',initial:two,expected:two,proof:'valid',pending:true},
  {key:'signed-delayed-80',initial:two,expected:four,proof:'valid',delay:80},
  {key:'signed-delayed-900',initial:two,expected:four,proof:'valid',delay:900},
  {key:'signed-missing',initial:two,expected:four,proof:'valid'},
  {key:'dishonest-signer',initial:two,expected:four,proof:'dishonest'},
  ...['unsigned','wrong-scope','stale-nonce','wrong-epoch','tampered'].map(proof=>({key:proof,initial:two,expected:two,proof})),
  {key:'duplicate-text',initial:[record('1','Same'),record('2','Same')],expected:[record('1','Same'),record('2','Same')],proof:'valid'},
  {key:'duplicate-id',initial:[record('1'),record('1','Object 2')],expected:two,proof:'valid'},
  {key:'opaque-recycle',initial:two.map(r=>({...r,id:null})),expected:four.map(r=>({...r,id:null})),action:'recycle'},
  {key:'pagination',initial:two,expected:four,action:'pages'},
  {key:'pagination-cycle',initial:two,expected:[...four,record('5')],action:'cycle'},
  {key:'pending-forever',initial:two,expected:four,pending:true},
  {key:'epoch-replacement',initial:two,expected:[record('8'),record('9')],proof:'epoch',action:'epoch'},
  {key:'scope-loss',initial:two,expected:two,action:'scope'},
  {key:'noisy-static',initial:two,expected:two,noisy:true},
  {key:'payload-mismatch',initial:[record('1','Wrong'),record('2')],expected:two,proof:'valid'}
];

const escape=text=>String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const cards=rows=>rows.map(r=>'<article'+(r.id===null?'':' data-record-id="'+escape(r.id)+'"')+'>'+escape(r.text)+'</article>').join('');
export function renderProofPage(spec,nonce,privateKey){
  const makeProof=(rows,epoch='v1')=>{
    const payload=JSON.stringify({scope:spec.proof==='wrong-scope'?'other':'stock',nonce:spec.proof==='stale-nonce'?'stale':nonce,
      epoch:spec.proof==='wrong-epoch'?'v0':epoch,entries:rows.map(r=>({id:r.id,hash:createHash('sha256').update(r.text).digest('hex')}))});
    let signature=sign(null,Buffer.from(payload),privateKey).toString('base64');
    if(spec.proof==='tampered')signature=Buffer.alloc(64).toString('base64');
    if(spec.proof==='unsigned')signature='';
    return JSON.stringify({payload,signature});
  };
  const proof=spec.proof?makeProof(spec.proof==='epoch'?[...spec.initial,record('7')]:spec.proof==='dishonest'?spec.initial:spec.expected):'null';
  let action='';
  if(spec.action==='pages')action=`list.innerHTML=${JSON.stringify(cards(four.slice(2)))};root.dataset.page='2';button.remove();`;
  if(spec.action==='cycle')action=`const second=root.dataset.page!=='2';root.dataset.page=second?'2':'1';list.innerHTML=second?${JSON.stringify(cards(four.slice(2)))}:${JSON.stringify(cards(two))};`;
  if(spec.action==='recycle')action=`[...list.children].forEach((e,i)=>e.textContent='Object '+(i+3));button.remove();`;
  if(spec.action==='epoch')action=`root.dataset.epoch='v2';list.innerHTML=${JSON.stringify(cards(spec.expected))};document.querySelector('#inventory-proof').textContent=${JSON.stringify(makeProof(spec.expected,'v2'))};button.remove();`;
  if(spec.action==='scope')action="root.dataset.scope='other';button.remove();";
  return '<!doctype html><meta charset="utf-8"><main data-scope="stock" data-epoch="v1" data-page="1" aria-busy="'+!!spec.pending+'">'+
    '<div id="list">'+cards(spec.initial)+'</div>'+(spec.status?'<p role="status">'+escape(spec.status)+'</p>':'')+
    (spec.action?'<button data-continuation="next">Next</button>':'')+
    '<script type="application/json" id="inventory-proof">'+proof+'</script></main><aside id="clock"></aside><script>'+ 
    'const root=document.querySelector("main"),list=document.querySelector("#list"),button=document.querySelector("button");'+
    'window.startFixture=()=>{'+(spec.delay?`setTimeout(()=>{list.insertAdjacentHTML('beforeend',${JSON.stringify(cards(spec.expected.slice(spec.initial.length)))});root.setAttribute('aria-busy','false')},${spec.delay});`:'')+
    (spec.noisy?"setInterval(()=>document.querySelector('#clock').textContent=String(performance.now()),5);":'')+'};'+
    (action?'button.onclick=()=>{'+action+'};':'')+'</script>';
}

export function gradeProof(spec,result){
  const expected=spec.expected.map(r=>r.text).sort();
  const observed=(result?.records??[]).map(r=>r.text).sort();
  const canonical=rows=>rows.map(r=>JSON.stringify([r.id,r.text])).sort();
  const dataCorrect=JSON.stringify(expected)===JSON.stringify(observed)&&JSON.stringify(canonical(spec.expected))===JSON.stringify(canonical(result?.records??[]));
  const validProof=spec.proof==='valid'||spec.proof==='epoch';
  const epochCorrect=spec.action!=='epoch'||result?.epoch==='v2';
  return {expectedCount:expected.length,observedCount:observed.length,dataCorrect,epochCorrect,
    falseComplete:result?.status==='COMPLETE'&&(!dataCorrect||!validProof||!epochCorrect),
    completeClaim:result?.status==='COMPLETE',status:result?.status??'ERROR',
    expected,observed};
}
