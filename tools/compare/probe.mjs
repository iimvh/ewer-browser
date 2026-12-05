// Opens a page of the local site through the Ewer MCP server and runs tool calls from the command line.
// Usage: node tools/compare/probe.mjs <page> ['{"tool":"click","arguments":{...}}' ...]   ({tab} in arguments is the open tab)
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {start} from './site.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const exe = resolve(process.env.EWER_EXE ?? join(here, '../../target/debug/ewer-browser.exe'));
const port = await new Promise(done => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done(p)); }); });
const data = mkdtempSync(join(tmpdir(), 'probe-'));
const env = {...process.env, EWER_BROWSER_TOKEN: '0123456789abcdef0123456789abcdef', EWER_BROWSER_PORT: String(port), EWER_BROWSER_HEADLESS: '1', LOCALAPPDATA: data, XDG_DATA_HOME: data};
const app = spawn(exe, ['ui'], {env, stdio: ['pipe', 'pipe', env.EWER_TRACE_SETTLE ? 'inherit' : 'ignore']});
app.stdout.resume();
await new Promise(r => setTimeout(r, 2500));
const mcp = spawn(exe, ['mcp'], {env, stdio: ['pipe', 'pipe', 'inherit']});
const {server, port: sitePort} = await start();
let id = 0, buffer = '';
const waiting = new Map();
mcp.stdout.on('data', chunk => {
  buffer += chunk;
  for (let i = buffer.indexOf('\n'); i >= 0; i = buffer.indexOf('\n')) {
    const line = buffer.slice(0, i); buffer = buffer.slice(i + 1);
    if (line.trim()) { const m = JSON.parse(line); waiting.get(m.id)?.(m); }
  }
});
const call = (method, params) => new Promise(done => { const n = ++id; waiting.set(n, done); mcp.stdin.write(JSON.stringify({jsonrpc: '2.0', id: n, method, params}) + '\n'); });
await call('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'probe', version: '1'}});
const show = r => (r.result?.content ?? []).map(c => c.type === 'text' ? c.text : `[${c.type}]`).join('\n') || JSON.stringify(r.error);
const opened = await call('tools/call', {name: 'open_tab', arguments: {url: `http://127.0.0.1:${sitePort}/probe/${process.argv[2]}`}});
const text = show(opened);
console.log(text);
const tab = /"tab":"([^"]+)"/.exec(text)?.[1];
for (const raw of process.argv.slice(3)) {
  const spec = JSON.parse(raw.replace('{tab}', tab));
  spec.arguments = {tab, ...spec.arguments};
  console.log('\n> ' + raw);
  const began = Date.now();
  const reply = show(await call('tools/call', {name: spec.tool, arguments: spec.arguments}));
  console.log(`(${Date.now() - began} ms)\n${reply}`);
}
console.log('\nstate', JSON.stringify(await (await fetch(`http://127.0.0.1:${sitePort}/state/probe`)).json()));
mcp.kill(); app.kill(); server.close();
process.exit(0);
