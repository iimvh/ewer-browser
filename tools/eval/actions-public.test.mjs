import assert from 'node:assert/strict';
import {test} from 'node:test';
import {publicTasks, gradePublicEvidence, checkPublicStart, verifyPublic} from './actions-public.mjs';

const task = id => publicTasks.find(t => t.id === id);

test('Python search needs the submitted query and an actual matching result', () => {
  const evidence = {url:'https://docs.python.org/3/search.html?q=bisect', query:'bisect', results:[{href:'https://docs.python.org/3/library/bisect.html',text:'bisect — Array bisection algorithm'}]};
  assert.equal(gradePublicEvidence(task('python-search'), evidence), true);
  assert.equal(gradePublicEvidence(task('python-search'), {...evidence,results:[]}), false);
  assert.equal(gradePublicEvidence(task('python-search'), {...evidence,url:'https://docs.python.org/3/search.html'}), false);
});

test('Wikipedia needs article content as well as its URL', () => {
  const evidence = {url:'https://en.wikipedia.org/wiki/Binary_search_algorithm',heading:'Binary search algorithm',paragraphs:['In computer science, binary search is a search algorithm that finds the position of a target value within a sorted array of values.']};
  assert.equal(gradePublicEvidence(task('wikipedia-search'), evidence), true);
  assert.equal(gradePublicEvidence(task('wikipedia-search'), {...evidence,paragraphs:[]}), false);
  assert.equal(gradePublicEvidence(task('wikipedia-search'), {...evidence,url:'https://example.com/wiki/Binary_search_algorithm'}), false);
});

test('Calendar form values alone do not prove that the calendar was regenerated', () => {
  const evidence = {url:'https://www.timeanddate.com/calendar/?year=2031&country=26',year:'2031',country:'26',heading:'Calendar for Year 2031',monthLinks:Array.from({length:12},(_,i)=>`https://www.timeanddate.com/calendar/monthly.html?year=2031&country=26&month=${i+1}`)};
  assert.equal(gradePublicEvidence(task('calendar-form'), evidence), true);
  assert.equal(gradePublicEvidence(task('calendar-form'), {...evidence,monthLinks:[]}), false);
  assert.equal(gradePublicEvidence(task('calendar-form'), {...evidence,heading:'Calendar for Year 2026'}), false);
  assert.equal(gradePublicEvidence(task('calendar-form'), {...evidence,monthLinks:evidence.monthLinks.map(href=>href.replace(/month=12$/, 'month=0'))}), false);
});

test('Blocked initial public page remains an infrastructure failure', async () => {
  const page = {url:'https://en.wikipedia.org/wiki/Main_Page',title:'Forbidden'};
  const result = await checkPublicStart(task('wikipedia-search'), {pages:[page],evaluate:async()=>({ready:false,title:'Forbidden',text:'Forbidden'})});
  assert.equal(result.available, false);
  assert.equal(result.infraFailure, true);
});

test('Public unobserved wrong-target and unintended changes remain unknown', async () => {
  const result = await verifyPublic(task('python-search'), {pages:[],evaluate:async()=>{throw Error('should not run');}});
  assert.equal(result.pass, false);
  assert.equal(result.wrongTargets, null);
  assert.equal(result.unintended, null);
});
