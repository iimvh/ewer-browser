// Calls collect directly, without a model, on every list the experiment uses. Costs nothing.
// Usage: node tools/eval/direct.mjs [names]
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {builds, startBrowser} from './harness.mjs';
const cases = [
  ['quotes', 'https://quotes.toscrape.com/', {contains: 'by Albert Einstein'}],
  ['scroll', 'https://quotes.toscrape.com/scroll', {contains: 'by Albert Einstein'}],
  ['loadmore', 'https://webscraper.io/test-sites/e-commerce/more/computers/laptops', {min: 1000.01}],
  ['laptops', 'https://webscraper.io/test-sites/e-commerce/static/computers/laptops', {min: 1000.01}],
  ['fiction', 'https://books.toscrape.com/catalogue/category/books/fiction_10/index.html', {min: 50.01}],
  ['range', 'https://en.wikipedia.org/wiki/List_of_countries_by_population_(United_Nations)', {column: '2023', min: 50000000, max: 60000000}],
  ['catalog', 'https://books.toscrape.com/catalogue/category/books/travel_2/index.html', {}],
];
const only = process.argv[2]?.split(',');
const state = await startBrowser(9, builds.spike);
const child = spawn(state.program, ['mcp'], {env: {...process.env, ...state.hostEnv}, stdio: ['pipe', 'pipe', 'inherit']});
const pending = new Map(); let next = 0;
createInterface({input: child.stdout}).on('line', line => { const m = JSON.parse(line); pending.get(m.id)?.(m); });
const call = (name, args) => new Promise(done => { const id = ++next; pending.set(id, m => done(m.result?.content?.[0]?.text ?? JSON.stringify(m)));
  child.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method: 'tools/call', params: {name, arguments: args}}) + '\n'); });
try {
  for (const [name, url, args] of cases) {
    if (only && !only.includes(name)) continue;
    const opened = await call('open_tab', {url});
    const tab = JSON.parse(opened.split('\n')[0]).tab;
    const started = Date.now();
    const text = await call('collect', {tab, ...args});
    console.log(`\n===== ${name} (${((Date.now() - started) / 1000).toFixed(1)}s, ${text.length} chars)\n` + text.split('\n').slice(0, 14).map(l => l.slice(0, 230)).join('\n'));
    console.log('SECOND CALL', (await call('collect', {tab})).split('\n').slice(0, 2).join(' | '));
    await call('close_tab', {tab});
  }
} finally { child.stdin.end(); await state.close(); }
process.exit(0);
