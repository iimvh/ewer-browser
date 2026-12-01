// Runs each task with the base build and the collect build on the two smallest Claude models.
// It calls the signed-in claude CLI, which costs money: about 5 USD for all 128 runs.
// Usage: node tools/eval/run.mjs <first repetition> <last repetition> [tasks] [builds] [models]
import {spawn} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {builds, live, startBrowser, stop} from './harness.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const [first, last] = [Number(process.argv[2]), Number(process.argv[3])];
const tasks = JSON.parse(await readFile(join(here, 'tasks.json'), 'utf8'));
const models = {h55: 'claude-haiku-5-5', h45: 'claude-haiku-4-5'};
// An empty folder, so no project instructions reach the model.
const runs = join(here, 'runs'), cwd = join(tmpdir(), 'ewer-eval-cwd');
await mkdir(runs, {recursive: true});
await mkdir(cwd, {recursive: true});
const only = index => process.argv[index]?.split(',');
const [onlyTasks, onlyBuilds, onlyModels] = [only(4), only(5), only(6)];
const wanted = onlyBuilds ?? ['base', 'spike'];
for (const name of wanted) if (!builds[name]) throw Error('No ' + name + ' build. Set EWER_EVAL_BASE to a checkout without collect.');
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE|CLAUDE_CODE_|EWER_)/i.test(k)));

function claude(prompt, model, mcp) {
  const args = ['-p', prompt, '--model', model, '--effort', 'low', '--setting-sources', 'project,local',
    '--strict-mcp-config', '--mcp-config', mcp, '--tools', 'Skill', '--allowedTools', 'Skill,mcp__ewer-browser',
    '--permission-mode', 'default', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--max-budget-usd', '0.6'];
  return new Promise(done => {
    const child = spawn('claude', args, {cwd, env, stdio: ['ignore', 'pipe', 'pipe']});
    let out = '', err = '';
    const timer = setTimeout(() => child.kill(), 480000);
    child.stdout.on('data', d => out += d);
    child.stderr.on('data', d => err += d);
    child.on('close', code => { clearTimeout(timer); done({out, err, code}); });
  });
}
const finished = file => existsSync(file) && readFileSync(file, 'utf8').includes('"type":"result"');
const jobs = [];
for (let rep = first; rep <= last; rep++) {
  for (const task of onlyTasks ?? Object.keys(tasks)) {
    for (const build of wanted) {
      // The older model costs about ten times more, so it gets three repetitions.
      for (const model of onlyModels ?? Object.keys(models).filter(m => m === 'h55' || rep <= 3)) {
        const file = join(runs, [task, build, model, rep].join('-') + '.jsonl');
        if (!finished(file)) jobs.push({task, build, model, rep, file});
      }
    }
  }
}
console.log(jobs.length, 'runs');
let spent = 0;
async function worker(slot) {
  for (let job; (job = jobs.shift());) {
    let state;
    try {
      state = await startBrowser(slot, builds[job.build]);
      const {out, err, code} = await claude(tasks[job.task], models[job.model], state.mcp);
      await writeFile(job.file, out);
      const result = out.split('\n').filter(l => l.includes('"type":"result"')).map(l => JSON.parse(l))[0];
      spent += result?.total_cost_usd ?? 0;
      console.log(job.task, job.build, job.model, job.rep, 'exit', code, result?.subtype, 'turns', result?.num_turns,
        '$' + result?.total_cost_usd?.toFixed(4), 'sum $' + spent.toFixed(2), result ? '' : err.slice(0, 300));
    } catch (e) {
      console.log(job.task, job.build, job.model, job.rep, 'HARNESS ERROR', e.message);
    } finally {
      if (state) await state.close();
      else for (const left of live) if (left.slot === slot) await stop(left);
    }
  }
}
try {
  await Promise.all([1, 2, 3, 4].map(worker));
} finally {
  await Promise.all([...live].map(stop));
}
process.exit(0);
