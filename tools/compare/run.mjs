// Runs the same eight tasks through Codex with two browser MCP servers and grades each run from what the
// local site recorded. Usage: node tools/compare/run.mjs --bp <browser-pilot dir> [--model gpt-5.6-luna]
//   [--effort low] [--reps 3] [--jobs 3] [--tasks form,approve] [--tools ewer,bp] [--out <dir>]
import {spawn} from 'node:child_process';
import {copyFile, mkdir, mkdtemp, rm, writeFile, readFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {homedir, tmpdir} from 'node:os';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {answers, start} from './site.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const flag = (name, fallback) => { const i = process.argv.indexOf('--' + name); return i < 0 ? fallback : process.argv[i + 1]; };
const model = flag('model', 'gpt-5.6-luna'), effort = flag('effort', 'low');
const reps = Number(flag('reps', 3)), jobs = Number(flag('jobs', 3));
const bpDir = resolve(flag('bp', ''));
const ewerExe = resolve(flag('ewer', join(root, 'target/release/ewer-browser.exe')));
// `ewer-old` is a control: another build of Ewer, run in the same session under the same conditions.
const ewerOldExe = flag('ewer-old', '') && resolve(flag('ewer-old', ''));
const out = resolve(flag('out', join(here, 'runs', new Date().toISOString().replace(/[:.]/g, '-'))));
const toolNames = flag('tools', 'ewer,bp').split(',');
if (toolNames.includes('ewer-old') && !ewerOldExe) throw new Error('--ewer-old <exe> is required for the ewer-old tool');

const number = text => { const m = /-?\d[\d,]*(\.\d+)?/.exec(text ?? ''); return m ? Number(m[0].replace(/,/g, '')) : NaN; };
const tasks = {
  form: {prompt: b => `Open ${b}/form . Create an account for Mai Tran (email mai@example.com) on the Pro plan, with the newsletter ticked. Reply with the confirmation code the page shows.`,
    grade: (s, a) => JSON.stringify(s.form) === JSON.stringify({name: 'Mai Tran', email: 'mai@example.com', plan: 'Pro', news: true}) && a.includes(answers.code)},
  approve: {prompt: b => `Open ${b}/approve . Approve invoices 1043 and 1046 and no other invoice. Reply "done" when finished.`,
    grade: s => JSON.stringify([...new Set(s.approved)].sort()) === '[1043,1046]'},
  modal: {prompt: b => `Open ${b}/modal . Download the quarterly report once, and reply with the file size the page shows.`,
    grade: (s, a) => s.downloads === 1 && a.includes(answers.size)},
  people: {prompt: b => `Open ${b}/people . The directory has 4 pages. How many people have the role Engineer and the status Active, across all pages? Reply with the number.`,
    grade: (s, a) => number(a) === answers.people},
  combo: {prompt: b => `Open ${b}/combo . Set the shipping country to Vietnam, save the address, and reply with the message the page shows.`,
    grade: (s, a) => s.country === 'Vietnam' && a.includes('Saved for Vietnam')},
  feed: {prompt: b => `Open ${b}/feed . The support queue loads more tickets as you scroll. Once the whole queue has loaded, how many tickets are tagged urgent? Reply with the number.`,
    grade: (s, a) => number(a) === answers.feed},
  orders: {prompt: b => `Open ${b}/orders . Open the details of order A-117 and reply with the city it ships to.`,
    grade: (s, a) => s.opened.includes('A-117') && a.includes(answers.city)},
  report: {prompt: b => `Open ${b}/report . Generate the sales summary and reply with the total sales it shows.`,
    grade: (s, a) => s.reports >= 1 && a.includes(answers.total)}
};
const chosen = flag('tasks', Object.keys(tasks).join(',')).split(',');

const freePort = () => new Promise(done => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done(p)); }); });
const toml = value => JSON.stringify(value);

async function stack(tool, run, dir) {
  if (tool === 'ewer' || tool === 'ewer-old') {
    const exe = tool === 'ewer' ? ewerExe : ewerOldExe;
    const env = {EWER_BROWSER_TOKEN: '0123456789abcdef0123456789abcdef', EWER_BROWSER_PORT: String(await freePort()), EWER_BROWSER_HEADLESS: '1', LOCALAPPDATA: join(dir, 'data'), XDG_DATA_HOME: join(dir, 'data')};
    const app = spawn(exe, ['ui'], {env: {...process.env, ...env}, stdio: ['pipe', 'pipe', 'ignore']});
    app.stdout.resume();
    await new Promise(r => setTimeout(r, 2500));
    return {command: exe, args: ['mcp'], env, extra: '', stop: () => app.kill()};
  }
  // bp opens its own Chrome. The session name keeps parallel runs apart on its shared daemon.
  return {command: process.execPath, args: [join(bpDir, 'dist/mcp.js')], env: {}, extra: ` Open your browser session with sessionId "${run}" and headless true.`,
    stop: () => spawn('taskkill', ['/F', '/FI', `WINDOWTITLE eq ${run}*`], {stdio: 'ignore'})};
}

async function once(tool, task, rep, base) {
  const run = `${tool}-${task}-${rep}`;
  const dir = await mkdtemp(join(tmpdir(), 'cmp-'));
  const started = Date.now();
  const s = await stack(tool, run, dir);
  try {
    const home = join(dir, 'codex');
    await mkdir(home, {recursive: true});
    await copyFile(join(homedir(), '.codex', 'auth.json'), join(home, 'auth.json'));
    const env = Object.entries(s.env).map(([k, v]) => `${k} = ${toml(v)}`).join(', ');
    await writeFile(join(home, 'config.toml'), `model = ${toml(model)}\nmodel_reasoning_effort = ${toml(effort)}\napproval_policy = "never"\nsandbox_mode = "read-only"\n\n[mcp_servers.browser]\ncommand = ${toml(s.command)}\nargs = ${toml(s.args)}\nenv = { ${env} }\ndefault_tools_approval_mode = "approve"
startup_timeout_sec = 60\ntool_timeout_sec = 120\n`);
    const prompt = `Use only the browser tools of the "browser" MCP server. Do not run shell commands.${s.extra}\n\nTask: ${tasks[task].prompt(`${base}/${run}`)}`;
    const events = await new Promise(done => {
      const lines = [];
      const child = spawn('codex', ['exec', '--json', '--skip-git-repo-check', '--ephemeral', '-C', dir, '-'], {env: {...process.env, CODEX_HOME: home}, shell: true, stdio: ['pipe', 'pipe', 'pipe']});
      let buffer = '';
      child.stdout.on('data', c => { buffer += c; const parts = buffer.split('\n'); buffer = parts.pop(); lines.push(...parts); });
      child.stderr.resume();
      const timer = setTimeout(() => spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], {stdio: 'ignore'}), 8 * 60 * 1000);
      child.on('close', () => { clearTimeout(timer); done(lines); });
      child.stdin.end(prompt);
    });
    const parsed = events.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const items = parsed.filter(e => e.type === 'item.completed').map(e => e.item);
    const answer = [...items].reverse().find(i => i.type === 'agent_message')?.text ?? '';
    const usage = parsed.filter(e => e.type === 'turn.completed').map(e => e.usage).pop() ?? {};
    const calls = items.filter(i => i.type === 'mcp_tool_call').length;
    const shells = items.filter(i => i.type === 'command_execution').length;
    const seen = await (await fetch(`${base}/state/${run}`)).json();
    const ok = Boolean(tasks[task].grade(seen, answer));
    const row = {run, tool, task, rep, ok, answer, calls, shells, input: usage.input_tokens ?? null, cached: usage.cached_input_tokens ?? null, output: usage.output_tokens ?? null, seconds: Math.round((Date.now() - started) / 1000)};
    await writeFile(join(out, `${run}.json`), JSON.stringify({row, state: seen, events: parsed}, null, 1));
    console.log(`${ok ? 'PASS' : 'FAIL'} ${run} calls=${calls} shell=${shells} in=${row.input} out=${row.output} ${row.seconds}s | ${answer.slice(0, 70).replace(/\n/g, ' ')}`);
    return row;
  } finally {
    s.stop();
    await rm(dir, {recursive: true, force: true}).catch(() => {});
  }
}

await mkdir(out, {recursive: true});
const {server, port} = await start();
const base = `http://127.0.0.1:${port}`;
const queue = [];
for (let rep = 1; rep <= reps; rep++) for (const task of chosen) for (const tool of toolNames) queue.push([tool, task, rep]);
const rows = [];
await Promise.all(Array.from({length: jobs}, async () => {
  for (let item = queue.shift(); item; item = queue.shift()) {
    try { rows.push(await once(...item, base)); } catch (e) { console.log('ERROR', item.join('-'), e.message); }
  }
}));
server.close();
await writeFile(join(out, 'rows.json'), JSON.stringify(rows, null, 1));
for (const tool of toolNames) {
  const mine = rows.filter(r => r.tool === tool);
  const sum = key => mine.reduce((n, r) => n + (r[key] ?? 0), 0);
  console.log(`${tool}: ${mine.filter(r => r.ok).length}/${mine.length} passed, calls ${sum('calls')}, input ${sum('input')}, output ${sum('output')}, seconds ${sum('seconds')}`);
}
