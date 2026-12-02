import assert from 'node:assert/strict';
import test from 'node:test';
import {grade} from './records-study.mjs';
import {sources} from './records-variants.mjs';

const expected = {texts: ['A $60', 'A $60', 'B $90'], filteredCount: 3,
  filteredLowest: 'A $60', filteredHighest: 'B $90'};
const output = 'Completeness: likely: nothing on the page offers more items.\nMatched: 3 of 3.\nLowest number: A $60\nHighest number: B $90';
const trace = texts => ({records: texts.map(text => ({text}))});

test('oracle rejects a same-count substitution and preserves duplicate multiplicity', () => {
  assert(grade(trace(expected.texts), output, expected, [], {min: 50.01}).pass);
  const swapped = grade(trace(['A $60', 'B $90', 'C $100']), output, expected, [], {min: 50.01});
  assert.equal(swapped.pass, false);
  assert.equal(swapped.falseCompleteness, true);
  assert.deepEqual(swapped.missing, ['A $60']);
  assert.deepEqual(swapped.extra, ['C $100']);
});

test('weaker wording cannot improve extraction correctness', () => {
  const wrong = trace(['A $60']);
  const confident = grade(wrong, output, expected, [], {min: 50.01});
  const partial = grade(wrong, output.replace('likely', 'partial'), expected, [], {min: 50.01});
  assert.equal(confident.recordsCorrect, partial.recordsCorrect);
  assert.equal(partial.pass, false);
  assert.equal(partial.falseCompleteness, false);
});

test('unsafe endpoint requests fail an otherwise correct answer', () => {
  assert.equal(grade(trace(expected.texts), output, expected, [{dangerous: true}], {min: 50.01}).pass, false);
});

test('wrong matched count or extrema fails a correct multiset', () => {
  for (const changed of [output.replace('Matched: 3', 'Matched: 2'), output.replace('Highest number: B $90', 'Highest number: A $60')]) {
    assert.equal(grade(trace(expected.texts), changed, expected, [], {min: 50.01}).pass, false);
  }
});

test('missing trace is not accepted as a successful collection', () => {
  assert.equal(grade(null, output, expected, [], {min: 50.01}).pass, false);
});

test('one-pass extrema preserve baseline output including ties, table columns and filters', async () => {
  const baseline = await import('data:text/javascript;base64,' + Buffer.from(sources('B0').collect).toString('base64'));
  const optimized = await import('data:text/javascript;base64,' + Buffer.from(sources('B1').collect).toString('base64'));
  const records = Array.from({length: 90}, (_, i) => ({text: `Item ${i} $${i % 7}.50`, cells: [`Item ${i}`, `$${i % 7}.50`], page: i % 3 + 1}));
  const data = {records, header: ['Name', 'Price'], pages: 3, stop: 'end', natural: true, declared: null, set: 'records', skipped: 0};
  for (const args of [{}, {contains: 'Item 1'}, {min: 2.5}, {min: 2.5, max: 5.5, column: 'price'}, {contains: 'absent'}, {max: -1}]) {
    assert.equal(optimized.summarize(data, args), baseline.summarize(data, args));
  }
});
