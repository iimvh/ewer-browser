import assert from 'node:assert/strict';
import test from 'node:test';
import {parseTraffic} from './agent-collection-report.mjs';

test('overlapping MCP requests count union time; unanswered requests stay visible',()=>{
  const request=(id,at)=>({direction:'request',at,message:{id,method:'tools/call',params:{name:'snapshot',arguments:{tab:'x'}}}});
  const response=(id,at)=>({direction:'response',at,message:{id,result:{content:[]}}});
  const records=[request(1,'2026-12-02T00:00:00.000Z'),request(2,'2026-12-02T00:00:00.500Z'),
    response(1,'2026-12-02T00:00:01.000Z'),response(2,'2026-12-02T00:00:02.000Z'),request(3,'2026-12-02T00:00:03.000Z')];
  const parsed=parseTraffic(records.map(JSON.stringify).join('\n'));
  assert.equal(parsed.unionToolSeconds,2);assert.equal(parsed.calls.length,3);
  assert.equal(parsed.calls[2].result,undefined);
});
