import {createHash} from 'node:crypto';

const hash=text=>createHash('sha256').update(text).digest('hex');

export async function collectProof(adapter,options){
  const {scope,nonce,totalMilliseconds,operationMilliseconds,explorationMilliseconds,certificates=true}=options;
  for(const value of [totalMilliseconds,operationMilliseconds,explorationMilliseconds]){
    if(!Number.isFinite(value)||value<0)throw Error('Invalid time budget');
  }
  if(operationMilliseconds===0)throw Error('Operation budget must be positive');
  const started=performance.now(),deadline=started+totalMilliseconds;
  let budget=explorationMilliseconds,epoch=null,epochChanges=0,proof=null;
  const ledger=new Map(),conflicts=new Set(),attempts=new Set(),trace=[];
  const remaining=()=>Math.max(0,deadline-performance.now());
  const bounded=(operation,limit)=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('deadline')),Math.max(0,limit));
    Promise.resolve().then(operation).then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
  });
  const verify=()=>{
    if(!proof)return {status:'UNKNOWN',missing:[]};
    const missing=proof.entries.filter(entry=>{
      const record=ledger.get('id:'+entry.id);
      return !record||hash(record.text)!==entry.hash||conflicts.has(entry.id);
    }).map(entry=>entry.id);
    const exact=ledger.size===proof.entries.length&&[...ledger.values()].every(r=>r.id!==null&&proof.entries.some(e=>e.id===r.id&&e.hash===hash(r.text)));
    return {status:missing.length?'INCOMPLETE':exact&&!conflicts.size?'COMPLETE':'UNKNOWN',missing};
  };
  const result=(reason,forceUnknown=false)=>({...verify(),...(forceUnknown?{status:'UNKNOWN'}:{}),reason,
    records:[...ledger.values()],epoch,epochChanges,explorationRemaining:budget,
    elapsedMilliseconds:performance.now()-started,trace});
  for(let iteration=0;iteration<256;iteration++){
    if(!remaining())return result('deadline');
    let observation;
    try{observation=await bounded(()=>adapter.observe(deadline),remaining());}
    catch(error){return {...result(error.message==='deadline'?'deadline':'observation_error'),error:String(error)};}
    trace.push({type:'observation',at:performance.now()-started,value:observation});
    if(observation.scope!==scope)return result('scope_lost',true);
    if(epoch!==observation.epoch){
      if(epoch!==null)epochChanges++;
      epoch=observation.epoch;ledger.clear();conflicts.clear();attempts.clear();proof=null;
    }
    for(const record of observation.records){
      const key=record.id!==null?'id:'+record.id:'occurrence:'+observation.view+':'+record.occurrence+':'+hash(record.text);
      const previous=ledger.get(key);
      if(previous&&record.id!==null&&previous.text!==record.text)conflicts.add(record.id);
      ledger.set(key,record);
    }
    proof=null;
    if(certificates&&observation.certificate){
      let candidate;
      try{candidate=await bounded(()=>adapter.verify(observation.certificate),remaining());}
      catch(error){if(error.message==='deadline')return result('deadline');trace.push({type:'invalid_certificate',error:String(error)});}
      if(candidate&&candidate.scope===scope&&candidate.nonce===nonce&&candidate.epoch===epoch&&
        Array.isArray(candidate.entries)&&candidate.entries.every(e=>typeof e.id==='string'&&typeof e.hash==='string')&&
        new Set(candidate.entries.map(e=>e.id)).size===candidate.entries.length)proof=candidate;
    }
    if(verify().status==='COMPLETE')return result('coverage_proven');
    const fingerprint=hash(JSON.stringify({epoch,view:observation.view,records:observation.records.map(r=>r.id===null?r:{id:r.id,text:r.text}),pending:observation.pending,offers:observation.offers,proof}));
    const actions=[...(observation.pending?[{kind:'wait',target:'pending'}]:[]),
      ...(!observation.pending?observation.offers:[])];
    let action=actions.find(a=>!attempts.has(fingerprint+JSON.stringify(a)));
    if(!action&&budget>0)action={kind:'probe',target:'scope'};
    if(!action)return result('no_action');
    if(!remaining())return result('deadline');
    const limit=Math.min(operationMilliseconds,remaining(),action.kind==='probe'?budget:Infinity);
    if(limit<=0)return result('deadline');
    attempts.add(fingerprint+JSON.stringify(action));
    const before=performance.now();
    let outcome;
    try{outcome=await bounded(()=>adapter.execute(action,limit,deadline,observation),Math.min(limit,remaining()));}
    catch(error){outcome={error:String(error)};}
    const elapsed=performance.now()-before;
    const unconfirmed=Math.max(0,Number(outcome?.unconfirmedMilliseconds)||0,action.kind==='probe'?elapsed:0);
    budget=Math.max(0,budget-unconfirmed);
    trace.push({type:'action',at:performance.now()-started,action,limit,elapsed,unconfirmed,outcome});
  }
  return result('iteration_limit');
}
