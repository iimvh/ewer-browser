import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {baseCommit} from './records-variants.mjs';

const clean = text => String(text).replace(/\s+/g, ' ').trim();
const display = text => clean(text).replaceAll(' | ', ' ');
const multiset = texts => texts.map(display).sort();
let stock;

function expectedMatches(task) {
  if (task.expected.matchedTexts) return task.expected.matchedTexts;
  if (!stock) {
    const source = execFileSync('git', ['show', baseCommit + ':tools/eval/fixtures.mjs'], {encoding: 'utf8'});
    const data = source.slice(source.indexOf('const names ='), source.indexOf('const routes ='));
    assert(data.includes('const stock ='));
    stock = Function(data + '\nreturn stock;')();
  }
  assert(stock[task.id], 'Known source oracle for ' + task.id);
  return stock[task.id].filter(item => item.price >= task.args.min).map(item => item.name + ' ' + (task.id === 'locale'
    ? '€ ' + item.price.toLocaleString('de-DE', {minimumFractionDigits: 2, maximumFractionDigits: 2})
    : '$' + item.price.toFixed(2)) + ' Handcrafted home goods. Available for delivery.');
}

export function publicAnswer(row) {
  const {output, case: task} = row;
  const collected = Number(output.match(/Collected (\d+) records/)?.[1]);
  const matches = output.match(/Matched: (\d+) of (\d+)/);
  const actual = [...output.matchAll(/^\d+\. (.*)$/gm)].map(m => m[1]);
  const expected = expectedMatches(task);
  const totalsCorrect = collected === task.expected.texts.length &&
    Number(matches?.[1]) === task.expected.filteredCount && Number(matches?.[2]) === task.expected.texts.length;
  const displayedRecordsCorrect = JSON.stringify(multiset(actual)) === JSON.stringify(multiset(expected));
  return {totalsCorrect, displayedRecordsCorrect, pass: !row.error && row.grade.pass && totalsCorrect && displayedRecordsCorrect};
}
