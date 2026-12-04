function mutationAge() {
  let watch = globalThis.__ewerMutations;
  if (!watch) {
    watch = globalThis.__ewerMutations = {last: performance.now()};
    new MutationObserver(records => {
      const ours = n => n.matches?.('[data-ewer-browser-cursor], [data-ewer-browser-control]');
      if (records.some(r => !(ours(r.target) || r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].every(ours)))) watch.last = performance.now();
    })
      .observe(document, {subtree: true, childList: true, attributes: true, characterData: true});
    return 0;
  }
  return performance.now() - watch.last;
}
