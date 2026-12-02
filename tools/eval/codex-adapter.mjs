import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFile, writeFile} from 'node:fs/promises';
import {createWriteStream} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

export const model = 'gpt-5.6-luna';
export const effort = 'low';
// Pin tool metadata, not model identity or reasoning. Native tool transport avoids
// the model catalog's mandatory code-mode/delegation defaults in this CLI version.
export async function prepareCatalog(session) {
  const original = JSON.parse(await readFile(join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'models_cache.json'), 'utf8'));
  const selected = original.models.find(m => m.slug === model);
  if (!selected || !selected.supported_reasoning_levels.some(l => l.effort === effort)) throw Error('Requested model/effort missing from Codex catalog');
  await writeFile(join(session, 'model-catalog-original.json'), JSON.stringify(original, null, 2));
  const effective = structuredClone(original);
  const item = effective.models.find(m => m.slug === model);
  item.tool_mode = null;
  item.multi_agent_version = null;
  item.supports_search_tool = false;
  const path = join(session, 'model-catalog.json');
  await writeFile(path, JSON.stringify(effective, null, 2));
  return path;
}
export function settings(server) {
  return {
    model_reasoning_effort: effort, approval_policy: 'never', sandbox_mode: 'read-only',
    web_search: 'disabled', project_doc_max_bytes: 0,
    'features.shell_tool': false, 'features.unified_exec': false,
    'features.code_mode_host': false, 'features.code_mode': false, 'features.code_mode_only': false,
    'features.apps': false, 'features.plugins': false, 'features.remote_plugin': false,
    'features.browser_use': false, 'features.browser_use_external': false,
    'features.image_generation': false, 'features.view_image': false,
    'features.multi_agent': false, 'features.multi_agent_v2': false,
    'features.skill_search': false, 'features.skill_mcp_dependency_install': false,
    'features.sleep_tool': false, 'features.tool_suggest': false,
    'features.goals': false,
    'features.skip_host_skill_discovery': true, 'skills.include_instructions': false,
    'skills.bundled.enabled': false, 'tools.update_plan.enabled': false,
    'plugins._default.enabled': false,
    'mcp_servers.browser.command': server.command,
    'mcp_servers.browser.args': server.args,
    'mcp_servers.browser.tool_timeout_sec': 60,
    'mcp_servers.browser.required': true,
    'mcp_servers.browser.default_tools_approval_mode': 'approve',
  };
}

export async function invoke({cwd, prompt, server, prefix, timeout = 480000, overrides = {}}) {
  const config = {...settings(server), ...overrides};
  config.model_catalog_json = server.modelCatalog;
  const args = ['exec', '--ignore-user-config', '--ignore-rules', '--ephemeral', '--skip-git-repo-check',
    '--json', '--color', 'never', '-m', model, '-C', cwd];
  for (const [key, value] of Object.entries(config)) args.push('-c', `${key}=${JSON.stringify(value)}`);
  args.push('-');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(EWER_|CLAUDE|ANTHROPIC|CODEX_THREAD|CODEX_ROLLOUT|CODEX_INTERNAL)/.test(k)));
  const started = performance.now();
  const child = spawn('codex', args, {env, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe']});
  const stdout = createWriteStream(prefix + '.jsonl'), stderr = createWriteStream(prefix + '.stderr');
  let out = '', err = '', timedOut = false;
  const terminate = () => {
    try { if (process.platform === 'win32') child.kill('SIGKILL'); else process.kill(-child.pid, 'SIGKILL'); } catch {}
  };
  const timer = setTimeout(() => { timedOut = true; terminate(); }, timeout);
  const interrupt = () => terminate();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  child.stdout.on('data', d => {out += d; stdout.write(d);});
  child.stderr.on('data', d => {err += d; stderr.write(d);});
  const code = await new Promise((resolve, reject) => {child.once('error', reject); child.once('close', resolve); child.stdin.end(prompt);})
    .finally(() => {clearTimeout(timer); stdout.end(); stderr.end(); process.removeListener('SIGINT', interrupt); process.removeListener('SIGTERM', interrupt);});
  const seconds = (performance.now() - started) / 1000;
  const events = out.split('\n').filter(Boolean).map(line => {try { return JSON.parse(line); } catch { return {type: 'invalid_json', line}; }});
  const completed = events.findLast(e => e.type === 'turn.completed');
  const answer = events.findLast(e => e.type === 'item.completed' && e.item?.type === 'agent_message')?.item.text ?? '';
  const errors = events.filter(e => e.type === 'error' || e.type === 'turn.failed');
  const unexpected = events.filter(e => e.type === 'item.started' && !['mcp_tool_call', 'agent_message', 'reasoning'].includes(e.item?.type));
  const status = timedOut ? 'timeout' : unexpected.length ? 'tool_policy_error' : code === 0 && completed && answer ? 'success' : 'model_error';
  return {status, answer, usage: completed?.usage ?? {}, seconds, code, error: errors.length ? errors : status === 'success' ? null : err.slice(-3000), unexpected};
}

// A local Responses endpoint captures the actual tool catalog without spending a model turn.
export async function inspectCatalog(options) {
  let captured;
  const endpoint = createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    if (req.method === 'POST') {
      const body = Buffer.concat(parts);
      captured = JSON.parse(req.headers['content-encoding'] === 'zstd'
        ? (await import('node:zlib')).zstdDecompressSync(body).toString() : body.toString());
    }
    res.writeHead(400, {'content-type': 'application/json'});
    res.end(JSON.stringify({error: {message: 'Catalog captured; no model execution', type: 'invalid_request_error'}}));
  }).listen(0, '127.0.0.1');
  await once(endpoint, 'listening');
  try {
    await invoke({...options, prompt: 'Open the shop page.', timeout: 30000, overrides: {
      model_provider: 'capture', 'model_providers.capture.name': 'Capture',
      'model_providers.capture.base_url': `http://127.0.0.1:${endpoint.address().port}/v1`,
      'model_providers.capture.wire_api': 'responses',
      'model_providers.capture.requires_openai_auth': false,
      'model_providers.capture.request_max_retries': 0,
    }});
    if (!captured) throw Error('No Responses request captured; tool isolation is unverified');
    await writeFile(options.prefix + '.request.json', JSON.stringify(captured, null, 2));
    const tools = [...(captured.tools ?? []), ...(captured.input ?? []).flatMap(i => i.type === 'additional_tools' ? i.tools ?? [] : [])];
    const flat = tools.flatMap(t => t.type === 'namespace' ? t.tools.map(x => ({...x, namespace: t.name})) : [t]);
    const names = flat.map(t => t.namespace === 'mcp__browser' ? 'mcp__browser__' + t.name : t.name ?? t.type);
    // Codex always advertises these readonly/unusable support tools. They cannot
    // supply another browser or model. Any non-MCP execution invalidates a run.
    const support = ['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource', 'request_user_input', 'apply_patch'];
    if (!names.length || names.some(n => !n.startsWith('mcp__browser__') && !support.includes(n))) throw Error('Unexpected exposed tools: ' + names.join(', '));
    const deferred = (captured.input ?? []).flatMap(i => i.content ?? []).map(c => c.text ?? '').filter(t => t.startsWith('<tools>')).join('\n');
    if (/multi_agent|mcp__(?!browser\b)/.test(deferred)) throw Error('Unexpected deferred tool namespace: ' + deferred);
    if (captured.reasoning?.effort !== effort || captured.model !== model) throw Error('Model or reasoning effort differs from requested settings');
    return {names, supportTools: names.filter(n => support.includes(n)), model: captured.model, effort: captured.reasoning.effort,
      limitation: 'Codex exposes support tools in read-only sandbox; non-browser execution fails run policy.'};
  } finally {endpoint.close(); endpoint.closeAllConnections();}
}

export async function traffic(path) {
  const lines = (await readFile(path, 'utf8')).split('\n').filter(Boolean).map(JSON.parse);
  const responses = new Map(lines.filter(l => l.direction === 'response').map(l => [l.message.id, l.message]));
  return lines.filter(l => l.direction === 'request' && l.message.method === 'tools/call').map(l => ({
    name: l.message.params.name, arguments: l.message.params.arguments,
    result: responses.get(l.message.id)?.result, error: responses.get(l.message.id)?.error,
  }));
}
