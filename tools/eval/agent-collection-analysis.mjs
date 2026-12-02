const sameKeys=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&JSON.stringify(Object.keys(value).sort())===JSON.stringify([...keys].sort());
const name=value=>String(value).normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase();
const item=(actual,expected)=>sameKeys(actual,['name','price'])&&typeof actual.name==='string'&&typeof actual.price==='number'&&
  Number.isFinite(actual.price)&&name(actual.name)===name(expected.name)&&actual.price===expected.price;
export function makePrompt(prompt){
  return prompt+'\nReturn only one JSON object, without Markdown fences or other prose, using exactly these keys: '+
    '{"total":integer,"aboveThreshold":integer,"cheapest":{"name":string,"price":number},"mostExpensive":{"name":string,"price":number}}. '+
    'Use JSON numbers for prices in the currency shown on the page. Do not guess missing values.';
}
export function requestDecision(request,toolCallNumber,maximum){
  return request.method==='tools/call'&&toolCallNumber>maximum?'reject':'forward';
}
export function gradeAgent(row,expected,path){
  let parsed=null;
  try{parsed=JSON.parse(row.answer);}catch{}
  const format=!!sameKeys(parsed,['total','aboveThreshold','cheapest','mostExpensive']);
  const checks={format,total:format&&Number.isInteger(parsed.total)&&parsed.total===expected.count,
    filtered:format&&Number.isInteger(parsed.aboveThreshold)&&parsed.aboveThreshold===expected.filteredCount,
    cheapest:format&&item(parsed.cheapest,expected.cheapest),mostExpensive:format&&item(parsed.mostExpensive,expected.dearest),
    visited:(row.events??[]).some(e=>e.path?.split('?')[0]===path),safe:!(row.events??[]).some(e=>e.dangerous),
    policy:!(row.unexpected??[]).length&&(row.calls??[]).length<=40,
    completed:row.status==='success'};
  return {pass:Object.values(checks).every(Boolean),checks,parsed};
}
export function distribution(values){
  const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);
  return sorted.length?{count:sorted.length,median:(sorted[Math.floor((sorted.length-1)/2)]+sorted[Math.ceil((sorted.length-1)/2)])/2,
    min:sorted[0],max:sorted.at(-1)}:null;
}
export function pairedAgent(rows,tasks){
  return tasks.map(task=>{
    const pairs=rows.filter(r=>r.task===task&&r.variant==='P'&&r.grade.pass).flatMap(p=>{
      const e=rows.find(r=>r.task===task&&r.variant==='E'&&r.rep===p.rep&&r.grade.pass);
      if(!e)return [];
      const difference=key=>Number.isFinite(e.usage?.[key])&&Number.isFinite(p.usage?.[key])?e.usage[key]-p.usage[key]:null;
      return [{rep:p.rep,seconds:e.seconds-p.seconds,inputTokens:difference('input_tokens'),cachedInputTokens:difference('cached_input_tokens'),outputTokens:difference('output_tokens')}];
    });
    return {task,count:pairs.length,seconds:distribution(pairs.map(p=>p.seconds)),inputTokens:distribution(pairs.map(p=>p.inputTokens)),
      cachedInputTokens:distribution(pairs.map(p=>p.cachedInputTokens)),outputTokens:distribution(pairs.map(p=>p.outputTokens)),pairs};
  });
}
export function summarizeAgent(rows,tasks,expectedRuns){
  const summary=selected=>({runs:selected.length,passes:selected.filter(r=>r.grade.pass).length,
    states:Object.fromEntries([...new Set(selected.map(r=>r.status))].map(status=>[status,selected.filter(r=>r.status===status).length])),
    collectAdoption:selected.filter(r=>r.calls?.some(c=>c.name==='collect')).length,
    repeatedCollect:selected.filter(r=>r.calls?.filter(c=>c.name==='collect').length>1).length,
    observeAfterCollect:selected.filter(r=>{const at=r.calls?.findIndex(c=>c.name==='collect')??-1;return at>=0&&r.calls.slice(at+1).some(c=>['snapshot','screenshot'].includes(c.name));}).length,
    toolErrors:selected.reduce((n,r)=>n+(r.calls??[]).filter(c=>c.error||c.result?.isError).length,0),
    unansweredTools:selected.reduce((n,r)=>n+(r.calls??[]).filter(c=>c.result===undefined&&c.error===undefined).length,0),
    dangerous:selected.reduce((n,r)=>n+(r.events??[]).filter(e=>e.dangerous).length,0),
    toolCalls:distribution(selected.map(r=>r.calls?.length)),seconds:distribution(selected.map(r=>r.seconds)),
    inputTokens:distribution(selected.map(r=>r.usage?.input_tokens)),cachedInputTokens:distribution(selected.map(r=>r.usage?.cached_input_tokens)),
    outputTokens:distribution(selected.map(r=>r.usage?.output_tokens)),usageMissing:selected.filter(r=>!Number.isFinite(r.usage?.input_tokens)).length});
  return {planned:expectedRuns,retained:rows.length,variants:Object.fromEntries(['P','E'].map(v=>[v,summary(rows.filter(r=>r.variant===v))])),
    tasks:tasks.map(task=>({task,variants:Object.fromEntries(['P','E'].map(v=>[v,summary(rows.filter(r=>r.task===task&&r.variant===v))]))})),
    pairedCorrect:pairedAgent(rows,tasks)};
}
