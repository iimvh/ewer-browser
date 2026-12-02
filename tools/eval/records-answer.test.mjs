import assert from 'node:assert/strict';
import test from 'node:test';
import {publicAnswer} from './records-answer.mjs';

const task = {expected: {texts: ['A $60', 'B $90'], matchedTexts: ['A $60', 'B $90'], filteredCount: 2}};
const row = {case: task, grade: {pass: true}, error: null,
  output: 'Collected 2 records from 1 page(s).\nMatched: 2 of 2.\nMatched records:\n1. A $60\n2. B $90'};

test('public answer grading detects a wrong list despite correct raw aggregates', () => {
  assert(publicAnswer(row).pass);
  assert.equal(publicAnswer({...row, output: row.output.replace('2. B $90', '2. C $90')}).pass, false);
});

test('public collected count and matched denominator cannot disagree with oracle', () => {
  for (const output of [row.output.replace('Collected 2', 'Collected 3'), row.output.replace('2 of 2', '2 of 3')]) {
    assert.equal(publicAnswer({...row, output}).pass, false);
  }
});

test('public grading preserves occurrence multiplicity', () => {
  const duplicate = {...row, case: {expected: {texts: ['A $60', 'A $60'], matchedTexts: ['A $60', 'A $60'], filteredCount: 2}}};
  assert.equal(publicAnswer(duplicate).pass, false);
  assert(publicAnswer({...duplicate, output: row.output.replace('B $90', 'A $60')}).pass);
});
