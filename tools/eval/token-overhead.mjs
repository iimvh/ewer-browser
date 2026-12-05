// Measures the input tokens that Zic adds to a Codex turn, compared with Codex run directly.
// Usage: node tools/eval/token-overhead.mjs [repetitions]
// Each arm runs a thread of two turns with a one-word prompt. The first turn uses exec and the
// second uses exec resume. The numbers show fixed overhead and cache reuse, not task work.
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const model = 'gpt-5.6-luna', effort = 'low';
const repetitions = Number(process.argv[2] || 2);
const zic = join(root, 'target/release/zic.exe');
const codex = join(dirname(process.execPath), 'node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe');

const chat = readFileSync(join(root, 'apps/host/src/chat/mod.rs'), 'utf8');
const instructions = chat.match(/const INSTRUCTIONS: &str = "([\s\S]*?)";/)[1]
  .replace(/\\\r?\n\s*/g, '').replace(/\\"/g, '"');
const tools = readFileSync(join(root, 'apps/host/src/mcp/tools.rs'), 'utf8');
const names = [...tools.matchAll(/name: "(\w+)"/g)].map(m => m[1]);
const ask = tools.match(/const ASK: &str = "(\w+)"/)?.[1];
if (ask && !names.includes(ask)) names.push(ask);

const toml = value => JSON.stringify(value);
const browserContext = 'Tabs you control in this chat:\n- tab "t1": "Example Domain" "https://example.com/"  <- the user\'s current tab';

const arms = {
  // Codex as a user runs it, with its default tools.
  direct: {settings: [], wrap: text => text},
  // Zic's browser mode, with Zic's instructions and MCP server and without a shell.
  zic: {
    settings: [
      ['developer_instructions', toml(instructions)],
      ['mcp_servers.zic.command', toml(zic)],
      ['mcp_servers.zic.args', toml(['mcp'])],
      ['mcp_servers.zic.env', '{ZIC_CHAT="probe"}'],
      ['mcp_servers.zic.enabled_tools', toml(names)],
      ['sandbox_mode', toml('read-only')],
      ['features.shell_tool', 'false'],
    ],
    wrap: text => `[Browser]\n${browserContext}\n\n[User]\n${text}`,
  },
};

function run(arm, text, session, cwd) {
  const args = ['exec', ...(session ? ['resume'] : []), '--json', '--skip-git-repo-check', '--ignore-user-config',
    '-m', model, '-c', `model_reasoning_effort=${toml(effort)}`];
  for (const [key, value] of arm.settings) args.push('-c', `${key}=${value}`);
  if (session) args.push(session);
  args.push('-');
  const out = spawnSync(codex, args, {cwd, input: arm.wrap(text), encoding: 'utf8', timeout: 180000});
  const events = out.stdout.split('\n').filter(Boolean).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
  const thread = events.find(e => e.type === 'thread.started')?.thread_id ?? session;
  const usage = events.find(e => e.type === 'turn.completed')?.usage;
  const errors = events.filter(e => /error|fail/i.test(e.type) || /mcp/i.test(JSON.stringify(e.item?.type ?? ''))).map(e => JSON.stringify(e).slice(0, 200));
  if (!usage) throw new Error(`no usage: ${out.stderr.slice(-800)}`);
  return {thread, usage, errors};
}

// The zic MCP server answers only while the Zic app runs. Without the app, the zic arm has no browser tools.
const probe = spawnSync(zic, ['mcp'], {encoding: 'utf8', timeout: 20000, env: {...process.env, ZIC_CHAT: 'probe'},
  input: [{jsonrpc: '2.0', id: 1, method: 'initialize', params: {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'probe', version: '0'}}},
    {jsonrpc: '2.0', method: 'notifications/initialized'}, {jsonrpc: '2.0', id: 2, method: 'tools/list'}].map(m => JSON.stringify(m)).join('\n') + '\n'});
const listed = probe.stdout.split('\n').flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } }).find(m => m.id === 2);
if (!listed?.result?.tools?.length) throw new Error(`Start the Zic app first: ${(probe.stderr || probe.stdout).trim()}`);
console.log(`zic tools: ${listed.result.tools.length}, ${JSON.stringify(listed.result).length} bytes`);

const rows = [];
for (let r = 1; r <= repetitions; r++) {
  for (const [name, arm] of Object.entries(arms)) {
    const cwd = mkdtempSync(join(tmpdir(), 'zic-tokens-'));
    const first = run(arm, 'Reply with the single word OK.', null, cwd);
    const second = run(arm, 'Reply with the single word YES.', first.thread, cwd);
    // Codex reports usage for the whole thread, so the usage of a resumed turn is the difference.
    const before = {input_tokens: 0, cached_input_tokens: 0, output_tokens: 0};
    for (const [turn, result, prior] of [[1, first, before], [2, second, first.usage]]) {
      const u = Object.fromEntries(Object.keys(before).map(key => [key, result.usage[key] - prior[key]]));
      rows.push({arm: name, repetition: r, turn, input: u.input_tokens, cached: u.cached_input_tokens,
        uncached: u.input_tokens - u.cached_input_tokens, output: u.output_tokens, errors: result.errors});
    }
  }
}
console.table(rows.map(({errors, ...row}) => row));
for (const row of rows) if (row.errors.length) console.log(row.arm, row.turn, row.errors);
const out = join(mkdtempSync(join(tmpdir(), 'zic-tokens-out-')), 'rows.json');
writeFileSync(out, JSON.stringify(rows, null, 2));
console.log(out);
