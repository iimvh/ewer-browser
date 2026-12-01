#!/usr/bin/env node
const fs = require('fs'), {spawn} = require('child_process'), {createInterface} = require('readline');
const args = process.argv.slice(2);
const send = message => process.stdout.write(JSON.stringify({jsonrpc: '2.0', ...message}) + '\n');
if (args[0] === 'mcp') {
  const path = require('path'), file = path.join(process.cwd(), 'mcp-state');
  if (args[1] === 'list') console.log('search: ' + (fs.existsSync(file) ? 'ready' : 'disabled'));
  else if (args[1] === 'enable') fs.writeFileSync(file, '');
  else fs.rmSync(file, {force: true});
  process.exit(0);
}
fs.appendFileSync(process.cwd() + '/starts', 'x');
const options = [{id: 'model', category: 'model', currentValue: 'default', options: []}];
let browser, replies = new Map(), next = 0;
// Like Cursor, it starts a session's MCP server with a few variables of its own plus the given ones.
function startBrowser(server) {
  const env = {HOME: process.env.HOME, PATH: process.env.PATH};
  for (const {name, value} of server.env) env[name] = value;
  browser = spawn(server.command, server.args, {env, stdio: ['pipe', 'pipe', 'inherit']});
  createInterface({input: browser.stdout}).on('line', line => { const m = JSON.parse(line); replies.get(m.id)?.(m); });
  rpc('initialize', {protocolVersion: '2025-06-18', capabilities: {}, clientInfo: {name: 'fake', version: '1'}});
}
const rpc = (method, params) => new Promise(resolve => {
  const id = ++next; replies.set(id, resolve); browser.stdin.write(JSON.stringify({jsonrpc: '2.0', id, method, params}) + '\n');
});
let answer;
createInterface({input: process.stdin}).on('line', async line => {
  const m = JSON.parse(line);
  const reply = result => send({id: m.id, result});
  if (!m.method) return answer?.(m.result);
  if (m.method === 'initialize') return reply({});
  if (m.method === 'cursor/list_available_models') return reply({models: [{value: 'default', configOptions: []},
    {value: 'gpt-9', configOptions: [{id: 'effort', category: 'thought_level', currentValue: 'high', options: [{value: 'low'}, {value: 'high'}]}]}]});
  if (m.method === 'session/new') { startBrowser(m.params.mcpServers[0]); return reply({sessionId: 's1', configOptions: options}); }
  if (m.method !== 'session/prompt') return reply({configOptions: options});
  const text = m.params.prompt[0].text.split('[User]').pop();
  const update = body => send({method: 'session/update', params: {sessionId: 's1', update: body}});
  const say = text => update({sessionUpdate: 'agent_message_chunk', content: {type: 'text', text}});
  const done = () => reply({stopReason: 'end_turn'});
  if (text.includes('hang')) {
    const child = spawn('sleep', ['600']);
    return fs.writeFileSync('child.pid', String(child.pid));
  }
  if (text.includes('ask')) {
    answer = result => { say('You chose `' + result.outcome.answers[0].selectedOptionIds[0] + '`.'); done(); };
    return send({id: 900, method: 'cursor/ask_question', params: {toolCallId: 'q', title: 'Colour',
      questions: [{id: 'c', prompt: 'Which colour?', options: [{id: 'red', label: 'Red'}, {id: 'blue', label: 'Blue'}]}]}});
  }
  const url = /http:\S+/.exec(text)[0], call = 'c' + (++next);
  const rawInput = {providerIdentifier: 'ewer-browser', toolName: 'open_tab', args: {url}};
  update({sessionUpdate: 'tool_call', toolCallId: call, kind: 'other', status: 'pending', rawInput});
  update({sessionUpdate: 'tool_call_update', toolCallId: call, status: 'in_progress'});
  const result = (await rpc('tools/call', {name: 'open_tab', arguments: {url}})).result;
  update({sessionUpdate: 'tool_call_update', toolCallId: call, status: 'completed',
    rawOutput: result.isError ? {error: result.content[0].text} : {success: true}});
  say('## Opened\n\n| page | state |\n|---|---|\n| shop | **ready** |\n');
  done();
});
