// A stdio MCP boundary. Config and traffic stay outside the model's working directory.
import {spawn} from 'node:child_process';
import {readFileSync, appendFileSync} from 'node:fs';
import {createInterface} from 'node:readline';

const config = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const child = spawn(config.program, ['mcp'], {env: {...process.env, ...config.env}, stdio: ['pipe', 'pipe', 'inherit']});
const methods = new Map();
const log = message => appendFileSync(config.log, JSON.stringify({...message, at: new Date().toISOString()}) + '\n');
createInterface({input: process.stdin}).on('line', line => {
  const request = JSON.parse(line);
  log({direction: 'request', message: request});
  methods.set(request.id, request.method);
  if (config.variant === 'A' && request.method === 'tools/call' && request.params.name === 'collect') {
    const response = {jsonrpc: '2.0', id: request.id, error: {code: -32601, message: 'Unknown tool'}};
    log({direction: 'response', message: response});
    process.stdout.write(JSON.stringify(response) + '\n');
  } else child.stdin.write(line + '\n');
}).on('close', () => child.stdin.end());
createInterface({input: child.stdout}).on('line', line => {
  const response = JSON.parse(line);
  if (config.variant === 'A') {
    if (methods.get(response.id) === 'tools/list') response.result.tools = response.result.tools.filter(t => t.name !== 'collect');
    if (methods.get(response.id) === 'initialize' && response.result?.instructions) {
      response.result.instructions = response.result.instructions.replace('To count, list or filter the items of a list or table, use collect. ', '');
    }
  }
  log({direction: 'response', message: response});
  methods.delete(response.id);
  process.stdout.write(JSON.stringify(response) + '\n');
});
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('close', code => { process.exitCode = code ?? 1; });
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));
