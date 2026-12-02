export function scrollInstruction(value){
  const text=String(value??'').replace(/\s+/g,' ').trim();
  for(const clause of text.toLowerCase().split(/[.!?;]+/).map(s=>s.trim())){
    if(/\b(?:no more|nothing more|do not|don't|never)\b/.test(clause))continue;
    if(/^(?:please\s+)?(?:(?:keep|continue)\s+)?scroll(?:ing)?\b/.test(clause)&&! /\b(?:up|upwards|back|top)\b/.test(clause))return {kind:'instruction',text};
    if(/^(?:there (?:are|is) )?(?:more|remaining|additional|the rest)\b/.test(clause)&&/\b(?:below|ahead|further down)\b/.test(clause))return {kind:'continuation-claim',text};
  }
  return null;
}

export function loadingDeclaration(value){
  const text=String(value??'').replace(/\s+/g,' ').trim();
  if(/\b(?:complete[ds]?|finished|done|not loading|no longer|all .{0,70}(?:shown|loaded|displayed))\b/i.test(text))return false;
  return /^(?:loading|fetching|updating)\b|^please wait\b/i.test(text);
}

export function decideContinuation(observation,covered){
  if(observation.scopeLost)return null;
  if(observation.pending.length)return {kind:'wait',evidence:observation.pending};
  const more=observation.offers.find(o=>o.kind==='more');
  if(more)return more;
  const scroll=observation.offers.find(o=>o.kind==='scroll');
  if(scroll&&!covered)return scroll;
  return observation.offers.find(o=>o.kind==='next')??null;
}

export function activationBudget(decision,remaining,deadlineRemaining){
  if(!decision)return 0;
  return Math.max(0,Math.min(decision.kind==='wait'||decision.kind==='more'?2500:remaining,2500,deadlineRemaining));
}
