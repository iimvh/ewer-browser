import {spawn} from 'node:child_process';
import {readFileSync,appendFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {requestDecision} from './agent-collection-analysis.mjs';

const config=JSON.parse(readFileSync(process.argv[2],'utf8'));
const child=spawn(config.program,['mcp'],{env:{...process.env,...config.env},stdio:['pipe','pipe','inherit']});
const log=value=>appendFileSync(config.log,JSON.stringify({...value,at:new Date().toISOString()})+'\n');
let calls=0;
createInterface({input:process.stdin}).on('line',line=>{
  const request=JSON.parse(line);log({direction:'request',message:request});
  if(request.method==='tools/call')calls++;
  if(requestDecision(request,calls,config.maximumCalls)==='reject'){
    const response={jsonrpc:'2.0',id:request.id,error:{code:-32000,message:'Browser tool-call budget exhausted. No action executed.'}};
    log({direction:'response',message:response});process.stdout.write(JSON.stringify(response)+'\n');
  }else child.stdin.write(line+'\n');
}).on('close',()=>child.stdin.end());
createInterface({input:child.stdout}).on('line',line=>{
  const response=JSON.parse(line);log({direction:'response',message:response});process.stdout.write(line+'\n');
});
child.on('error',error=>{console.error(error.message);process.exitCode=1;});
child.on('close',code=>{process.exitCode=code??1;});
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>child.kill(signal));
