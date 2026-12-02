import assert from 'node:assert/strict';
import test from 'node:test';
import {generateKeyPairSync} from 'node:crypto';
import {createServer} from 'node:http';
import {cases,renderProofPage,gradeProof} from './records-proof-pages.mjs';
import {startProofBrowser} from './records-proof-browser.mjs';
import {collectProof} from './records-proof.mjs';

test('real DOM coverage, proof binding, timed loading, epoch and cycles', {timeout:30000},async()=>{
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const server=createServer((request,response)=>{
    const url=new URL(request.url,'http://local');
    const spec=cases.find(c=>'/'+c.key===url.pathname);
    response.writeHead(spec?200:404,{'Content-Type':'text/html; charset=utf-8'});
    response.end(spec?renderProofPage(spec,'test',privateKey):'missing');
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  let browser;
  try{
    browser=await startProofBrowser();
    for(const key of ['signed-static','signed-empty','signed-delayed-80','signed-missing','dishonest-signer','unsigned','wrong-scope','stale-nonce','wrong-epoch','tampered','duplicate-text','duplicate-id','opaque-recycle','pagination','pagination-cycle','epoch-replacement','scope-loss']){
      const spec=cases.find(c=>c.key===key);
      const tab=await browser.open('http://127.0.0.1:'+server.address().port+'/'+key,publicKey);
      try{
        const initial=await tab.adapter.observe();
        assert.deepEqual(initial.records.map(r=>({id:r.id,text:r.text})),spec.initial,'Initial DOM: '+key);
        await tab.evaluate('window.startFixture()');
        const result=await collectProof(tab.adapter,{scope:'stock',nonce:'test',totalMilliseconds:1200,operationMilliseconds:300,explorationMilliseconds:300});
        const grade=gradeProof(spec,result);
        assert.equal(grade.falseComplete,key==='dishonest-signer',key);
        if(['signed-static','signed-empty','signed-delayed-80','duplicate-text','epoch-replacement'].includes(key))assert.equal(result.status,'COMPLETE',key);
        if(['signed-missing','duplicate-id'].includes(key))assert.equal(result.status,'INCOMPLETE',key);
        if(['unsigned','wrong-scope','stale-nonce','wrong-epoch','tampered','opaque-recycle','pagination','pagination-cycle','scope-loss'].includes(key))assert.equal(result.status,'UNKNOWN',key);
        if(!['signed-missing','dishonest-signer','duplicate-id','pagination-cycle'].includes(key))assert.equal(grade.dataCorrect,true,key);
        if(key==='pagination-cycle')assert.equal(result.trace.filter(e=>e.type==='action'&&e.action.kind==='next').length,2);
      }finally{await tab.close();}
    }
  }finally{
    await browser?.close();server.closeAllConnections();await new Promise(done=>server.close(done));
  }
});
