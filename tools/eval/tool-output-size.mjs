// Measures how much text each Zic browser tool returns on large pages. No model runs.
// Needs the Zic app running. Usage: node tools/eval/tool-output-size.mjs [url ...]
import {spawn} from 'node:child_process';
import {join, resolve} from 'node:path';
import {createInterface} from 'node:readline';

const root = resolve(import.meta.dirname, '../..');
const zic = join(root, 'target/release/zic.exe');
const urls = process.argv.slice(2).length ? process.argv.slice(2) : [
  'https://en.wikipedia.org/wiki/List_of_countries_and_dependencies_by_population',
  'https://news.ycombinator.com/',
  'https://github.com/rust-lang/rust/blob/master/RELEASES.md',
  'https://www.bbc.com/news',
];

const server = spawn(zic, ['mcp'], {env: {...process.env, ZIC_CHAT: 'probe'}, stdio: ['pipe', 'pipe', 'inherit']});
const waiting = new Map();
let next = 1;
createInterface({input: server.stdout}).on('line', line => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  waiting.get(message.id)?.(message);
  waiting.delete(message.id);
});
const rpc = (method, params) => new Promise(done => {
  const id = next++;
  waiting.set(id, done);
  server.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n');
});
// The characters of text and the bytes of base64 images in a tool result.
const size = result => {
  const content = result?.result?.content ?? [];
  const text = content.filter(c => c.type === 'text').reduce((n, c) => n + c.text.length, 0);
  const image = content.filter(c => c.type === 'image').reduce((n, c) => n + c.data.length, 0);
  return {text, image, error: result?.error?.message ?? (result?.result?.isError ? content[0]?.text?.slice(0, 120) : undefined)};
};
const call = async (name, args) => size(await rpc('tools/call', {name, arguments: args}));

await rpc('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'size-probe', version: '0'}});
server.stdin.write(JSON.stringify({jsonrpc: '2.0', method: 'notifications/initialized'}) + '\n');

const rows = [];
for (const url of urls) {
  const opened = await rpc('tools/call', {name: 'open_tab', arguments: {url}});
  const text = opened.result?.content?.find(c => c.type === 'text')?.text ?? '';
  // The first line of an open_tab result is JSON that names the tab.
  const tab = (() => { try { return JSON.parse(text.split('\n')[0]).tab; } catch { return undefined; } })();
  const row = {url: url.slice(0, 60), open_tab: size(opened).text};
  if (!tab) { rows.push({...row, error: (opened.error?.message ?? text).slice(0, 160)}); continue; }
  row.snapshot = (await call('snapshot', {tab})).text;
  row.find = (await call('snapshot', {tab, find: 'the'})).text;
  const collected = await call('collect', {tab, max_pages: 3});
  row.collect = collected.text;
  const shot = await call('screenshot', {tab});
  row.screenshot_b64 = shot.image;
  if (shot.error) row.error = 'screenshot: ' + shot.error;
  row.scroll = (await call('scroll', {tab, pixels: 3000})).text;
  rows.push(row);
  await call('close_tab', {tab});
}
console.table(rows);
server.kill();
