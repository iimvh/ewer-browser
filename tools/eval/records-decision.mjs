import assert from 'node:assert/strict';
import {appendFile,mkdir,stat} from 'node:fs/promises';
import {dirname} from 'node:path';
const [file,...cells]=process.argv.slice(2);
assert(file&&cells.length===5,'Usage: records-decision.mjs FILE PHASE DECISION WHY EVIDENCE RESULT');
await mkdir(dirname(file),{recursive:true});
if(!await stat(file).catch(()=>null))await appendFile(file,'ts\tphase\tdecision\twhy\tevidence\tresult\n');
const clean=value=>{const text=value.replace(/[\t\r\n]+/g,' ');return /^[=+@-]/.test(text)?"'"+text:text;};
await appendFile(file,[new Date().toISOString(),...cells.map(clean)].join('\t')+'\n');
