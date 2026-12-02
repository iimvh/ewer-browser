import assert from 'node:assert/strict';
const clean=text=>String(text).replace(/\s+/g,' ').trim();
const multiset=texts=>texts.map(clean).sort();
export function validateUsdFixture(task,actual,reference){
  const url=new URL(task.url);assert(['http:','https:'].includes(url.protocol),'Fixture URL must be absolute HTTP');
  assert(Array.isArray(task.expected.texts)&&task.expected.texts.every(t=>typeof t==='string'),'Full oracle text strings');
  assert(Array.isArray(actual)&&actual.every(t=>typeof t==='string'),'Actual rendered text strings');
  assert.deepEqual(multiset(actual),multiset(task.expected.texts),'Exact rendered record multiset');
  const price=text=>{const match=text.match(/\$\s*([\d,]+(?:\.\d+)?)/);assert(match,'USD reference record has a price');return Number(match[1].replaceAll(',',''));};
  assert(task.args.column===undefined,'USD fixture gate does not infer table column semantics');
  const matched=task.expected.texts.filter(text=>(!task.args.contains||text.toLowerCase().includes(task.args.contains.toLowerCase()))&&
    (task.args.min===undefined||price(text)>=task.args.min)&&(task.args.max===undefined||price(text)<=task.args.max));
  assert.deepEqual(multiset(task.expected.matchedTexts),multiset(matched),'Saved matched multiset');
  assert.equal(task.expected.filteredCount,matched.length,'Saved matched count');
  assert.equal(typeof task.expected.filteredLowest,'string','Lowest must be a record string');
  assert.equal(typeof task.expected.filteredHighest,'string','Highest must be a record string');
  if(matched.length){
    const prices=matched.map(price),low=Math.min(...prices),high=Math.max(...prices);
    assert(matched.some(t=>clean(t)===clean(task.expected.filteredLowest)&&price(t)===low),'Lowest full reference record');
    assert(matched.some(t=>clean(t)===clean(task.expected.filteredHighest)&&price(t)===high),'Highest full reference record');
  }else{assert.equal(task.expected.filteredLowest,'');assert.equal(task.expected.filteredHighest,'');}
  assert(reference.required.navigate>=1,'A reference must require navigation');
  assert(reference.actions.some(a=>a.kind==='navigate'&&a.url===task.url),'A reference must navigate to the declared fixture');
  for(const[kind,count]of Object.entries(reference.required)){
    assert(['navigate','click','scroll'].includes(kind)&&Number.isInteger(count)&&count>0,'Declared reference action');
    assert(reference.actions.filter(a=>a.kind===kind).length>=count,'Required reference action: '+kind);
  }
  return true;
}
