import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from '../lib/test-chromium.mjs';
const base=new URL('./records-status-pages.validate.mjs',import.meta.url);
let source=await readFile(base,'utf8');
const once=(before,after)=>{assert.equal(source.split(before).length,2,'Reference transformation: '+before);source=source.replace(before,after);};
once("const truth={","const actions=[];\nconst truth={");
once("spawn('/home/ismhac/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',",'spawn('+JSON.stringify(chromium)+',');
once('if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value',
  "if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));if(expression.includes('scrollTo('))actions.push({kind:'scroll'});if(expression.includes('.click()'))actions.push({kind:'click'});return r.result.value");
once("if(await evaluate(`location.href===${JSON.stringify(url)}&&document.readyState==='complete'`))return;",
  "if(await evaluate(`location.href===${JSON.stringify(url)}&&document.readyState==='complete'`)){actions.push({kind:'navigate',url});return;}");
once(' for(const c of pages.cases){',' for(const c of pages.cases){\n  actions.length=0;');
once('  assert.deepEqual(actual,expected,c.id);report.push',
  `  validateUsdFixture(c,actual,{actions,required:c.id==='quiet-lazy'?{navigate:1,scroll:1}:c.id==='staged-more'?{navigate:1,click:1}:c.id==='busy-ledger'?{navigate:2}:{navigate:1}});
  assert.deepEqual(actual,expected,c.id);report.push`);
once('passed:true});','passed:true,referenceActions:[...actions]});');
source='import {validateUsdFixture} from '+JSON.stringify(new URL('./records-fixture-gate.mjs',import.meta.url).href)+';\n'+source;
source=source.replace(/from '(\.[^']+)'/g,(_,p)=>'from '+JSON.stringify(new URL(p,base).href));
await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
