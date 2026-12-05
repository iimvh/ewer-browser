// Counts the work a page schedules, so the tools learn when an action's effects have landed
// instead of waiting out a fixed quiet period. It runs in the page's own world, before the
// page's scripts where the engine allows that, and wraps timers, frames, message ports, fetch,
// response bodies and XHR. Only work created after the action counts, so a late install still
// sees it. A chain of timers or frames deeper than DEEP is a loop such as a poll or an animation,
// and stops counting. Anything not wrapped still shows up as a DOM change, which also keeps
// the page busy for another turn of the event loop.
(() => {
  if (Object.getOwnPropertyDescriptor(globalThis, '__ewerWork')) return;
  const SHORT = 300, DEEP = 3;
  const now = () => performance.now();
  const later = globalThis.setTimeout, draw = globalThis.requestAnimationFrame;
  const items = new Map();
  let next = 0, depth = 0, mutated = now();
  const begin = (life) => { const key = ++next; items.set(key, {started: now(), depth, until: now() + life}); return key; };
  const end = key => { items.delete(key); };
  const busy = since => {
    const at = now();
    for (const item of items.values()) if (item.started >= since && item.depth < DEEP && item.until > at) return true;
    return false;
  };

  // A wrapped function keeps the name, length and source text of the one it replaces.
  const source = Function.prototype.toString, real = new WeakMap();
  const replace = (target, name, make) => {
    const original = target?.[name];
    if (typeof original !== 'function') return;
    const fake = make(original);
    Object.defineProperty(fake, 'name', {value: original.name});
    Object.defineProperty(fake, 'length', {value: original.length});
    real.set(fake, original);
    try { target[name] = fake; } catch {}
  };
  replace(Function.prototype, 'toString', () => function toString() { return source.call(real.get(this) || this); });
  real.set(Function.prototype.toString, source);

  // The callback runs one level deeper than the code that scheduled it.
  const counted = (handler, item, key) => function () {
    end(key);
    const outer = depth;
    depth = item + 1;
    try { return handler.apply(this, arguments); } finally { depth = outer; }
  };
  const timers = new Map();
  replace(globalThis, 'setTimeout', original => function setTimeout(handler, delay, ...rest) {
    const ms = Number(delay) || 0;
    if (typeof handler !== 'function' || ms > SHORT) return original(handler, delay, ...rest);
    // A throttled background tab can run a timer late; it stops counting a second after it was due.
    const key = begin(ms + 1000), id = original(counted(handler, depth, key), delay, ...rest);
    timers.set(id, key);
    return id;
  });
  replace(globalThis, 'clearTimeout', original => function clearTimeout(id) {
    end(timers.get(id));
    timers.delete(id);
    return original(id);
  });
  const frames = new Map();
  replace(globalThis, 'requestAnimationFrame', original => function requestAnimationFrame(callback) {
    if (typeof callback !== 'function') return original(callback);
    // A hidden tab draws no frames, so a frame stops counting after 100 ms.
    const key = begin(100), id = original(counted(callback, depth, key));
    frames.set(id, key);
    return id;
  });
  replace(globalThis, 'cancelAnimationFrame', original => function cancelAnimationFrame(id) {
    end(frames.get(id));
    frames.delete(id);
    return original(id);
  });
  // A message is delivered as the next task; schedulers such as React's use it in place of a timer.
  replace(globalThis.MessagePort?.prototype, 'postMessage', original => function postMessage() {
    const key = begin(100);
    later(() => end(key), 0);
    return original.apply(this, arguments);
  });
  const settled = (promise, key) => { promise.then(() => end(key), () => end(key)); return promise; };
  replace(globalThis, 'fetch', original => function fetch() {
    const key = begin(5000);
    try { return settled(original.apply(this, arguments), key); } catch (e) { end(key); throw e; }
  });
  for (const name of ['arrayBuffer', 'blob', 'formData', 'json', 'text']) {
    replace(globalThis.Response?.prototype, name, original => function () {
      const key = begin(5000);
      try { return settled(original.apply(this, arguments), key); } catch (e) { end(key); throw e; }
    });
  }
  replace(globalThis.XMLHttpRequest?.prototype, 'send', original => function send() {
    const key = begin(5000);
    this.addEventListener('loadend', () => end(key), {once: true});
    try { return original.apply(this, arguments); } catch (e) { end(key); throw e; }
  });

  const ours = node => node.matches?.('[data-ewer-browser-cursor], [data-ewer-browser-control]');
  new MutationObserver(records => {
    if (records.some(r => !(ours(r.target) || r.type === 'childList' && [...r.addedNodes, ...r.removedNodes].every(ours)))) mutated = now();
  }).observe(document, {subtree: true, childList: true, attributes: true, characterData: true});

  // Resolves once no counted work is left and a turn of the event loop passed without a DOM
  // change, or after `limit` ms. `elapsed` is how long ago the action began.
  const wait = (elapsed, limit) => new Promise(done => {
    const since = now() - elapsed - 2, stop = now() + limit;
    let seen = mutated;
    const tick = () => {
      const working = busy(since);
      if (!working && mutated === seen && document.readyState !== 'loading') return done({idle: true});
      seen = mutated;
      if (now() > stop) return done({idle: false});
      later(tick, working ? 4 : 0);
    };
    later(tick, 0);
  });
  // `later` and `draw` are unwrapped, for the tools' own scripts that run in this world.
  Object.defineProperty(globalThis, '__ewerWork', {value: {wait, later, draw, age: () => now() - mutated}});
})();
