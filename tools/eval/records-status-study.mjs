import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const base=new URL('./records-next-study.mjs',import.meta.url);
let wrapper=await readFile(base,'utf8');
wrapper=wrapper.replace("const base=new URL('./records-study.mjs',import.meta.url);",'const base=new URL('+JSON.stringify(new URL('./records-study.mjs',import.meta.url).href)+');');
assert(wrapper.includes('const base=new URL("file:'));
wrapper=wrapper.replace("from './records-next-variants.mjs'","from './records-status-variants.mjs'");
wrapper=wrapper.replace("const sourceFiles = ['records-next-protocol.md'", "const sourceFiles = ['records-status-protocol.md','records-status-study.mjs','records-status-variants.mjs','records-next-protocol.md'");
wrapper=wrapper.replaceAll('records-next-pages.mjs','records-status-pages.mjs');
wrapper=wrapper.replace("const site = phase === 'fresh' ? await (await import('./records-status-pages.mjs')).startPages()",
  "const site = phase === 'opened' ? await (await import('./records-next-pages.mjs')).startPages() : phase === 'fresh' ? await (await import('./records-status-pages.mjs')).startPages()");
wrapper=wrapper.replace("const cases = phase === 'independent' || phase === 'fresh' ?", "const cases = phase === 'opened' || phase === 'independent' || phase === 'fresh' ?");
wrapper=wrapper.replace("if (phase === 'fresh') sourceFiles.push('records-status-pages.mjs');", "if (phase === 'fresh') sourceFiles.push('records-status-pages.mjs'); if (phase === 'opened') sourceFiles.push('records-next-pages.mjs');");
await import('data:text/javascript;base64,'+Buffer.from(wrapper).toString('base64'));
