import {spawn} from 'node:child_process';
import {readFileSync, appendFileSync} from 'node:fs';
import {createInterface} from 'node:readline';

const config = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const child = spawn(config.program, ['mcp'], {env: {...process.env, ...config.env}, stdio: ['pipe', 'pipe', 'inherit']});
const requests = new Map();
const completed = new Map();
let calls = 0, incoming = Promise.resolve(), outgoing = Promise.resolve();
const log = value => appendFileSync(config.log, JSON.stringify({...value, at: new Date().toISOString()}) + '\n');
async function observe(phase, request, response) {
  const reply = await fetch(config.observer, {method: 'POST', headers: {'content-type': 'application/json'},
    body: JSON.stringify({phase, request, response})});
  if (!reply.ok) throw Error('Browser observation failed');
}
function send(response) {
  log({direction: 'response', message: response});
  process.stdout.write(JSON.stringify(response) + '\n');
}
createInterface({input: process.stdin}).on('line', line => {
  incoming = incoming.then(async () => {
    const request = JSON.parse(line);
    log({direction: 'request', message: request});
    if (request.method === 'tools/call') {
      calls++;
      await observe('before', request);
      if (calls > config.maximumCalls) {
        const response = {jsonrpc: '2.0', id: request.id, result: {isError: true,
          content: [{type: 'text', text: 'Browser tool-call limit reached. No action executed.'}]}};
        await observe('after', request, response);
        send(response);
        return;
      }
    }
    requests.set(request.id, request);
    const done = request.method === 'tools/call' ? new Promise(resolve => completed.set(request.id, resolve)) : null;
    child.stdin.write(line + '\n');
    if (done) await done;
  }).catch(error => { console.error(error); child.kill(); process.exitCode = 1; });
}).on('close', () => incoming.finally(() => child.stdin.end()));
createInterface({input: child.stdout}).on('line', line => {
  outgoing = outgoing.then(async () => {
    const response = JSON.parse(line), request = requests.get(response.id);
    if (request?.method === 'tools/call') await observe('after', request, response);
    requests.delete(response.id);
    send(response);
    completed.get(response.id)?.();
    completed.delete(response.id);
  }).catch(error => { console.error(error); child.kill(); process.exitCode = 1; });
});
child.on('error', error => { console.error(error); process.exitCode = 1; });
child.on('close', code => { outgoing.finally(() => { process.exitCode = code ?? 1; }); });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
