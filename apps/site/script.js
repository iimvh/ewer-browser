// Fills in the version, sizes and checksums of the current downloads from release.json.
// Without it the page keeps its static text, and the download links work either way.
const valid = release => /^\d+(\.\d+){1,3}$/.test(release?.version)
  && ['windows'].every(kind => {
    const file = release.files?.[kind];
    return /^[\w.-]+\.(zip|tar\.gz)$/.test(file?.name) && Number.isSafeInteger(file.size) && file.size > 0 && /^[0-9a-f]{64}$/.test(file.sha256);
  });

async function showRelease() {
  const response = await fetch('release.json', {cache: 'no-cache'});
  if (!response.ok) return;
  const release = await response.json();
  if (!valid(release)) return;
  const text = {version: 'v' + release.version};
  for (const [kind, file] of Object.entries(release.files)) {
    text[kind + '.name'] = file.name;
    text[kind + '.size'] = (file.size / 1048576).toFixed(2) + ' MB (' + file.size.toLocaleString('en-US') + ' bytes)';
    text[kind + '.sha256'] = file.sha256;
  }
  for (const node of document.querySelectorAll('[data-field]')) {
    if (Object.hasOwn(text, node.dataset.field)) node.textContent = text[node.dataset.field];
  }
}

// A network or parse failure leaves the static text in place.
showRelease().catch(() => {});

// Marks the section being read in the rail: the last one whose top passed the upper third.
const links = [...document.querySelectorAll('.rail ul a[href^="#"]')];
const sections = links.map(link => document.querySelector(link.hash));

function markSection() {
  const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
  const current = atEnd ? sections.length - 1
    : Math.max(0, sections.findLastIndex(section => section.getBoundingClientRect().top <= innerHeight / 3));
  links.forEach((link, i) => i === current ? link.setAttribute('aria-current', 'location') : link.removeAttribute('aria-current'));
}

addEventListener('scroll', markSection, {passive: true});
addEventListener('resize', markSection);
markSection();

// Motion. Only transform and opacity move, so scrolling stays on the compositor.
// With a reduced motion preference, or if GSAP failed to load, the page keeps its final state.
function motion() {
  const {gsap, ScrollTrigger} = window;
  if (!gsap || !ScrollTrigger || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  gsap.registerPlugin(ScrollTrigger);
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const clear = {clearProps: 'transform,opacity'};

  // Intro.
  const intro = gsap.timeline({defaults: {ease: 'power3.out'}});
  intro.from('.hero .tag, .hero .line, .hero .lead, .hero .actions, .hero .fine', {y: 26, opacity: 0, duration: .8, stagger: .08, ...clear})
    .from('.ring', {scale: .86, opacity: 0, duration: 1.1, stagger: .12, ...clear}, .1)
    .from('.emblem-logo', {scale: .88, opacity: 0, duration: .9, ...clear}, .25)
    .from('.pointer, .etag', {opacity: 0, y: 10, duration: .6, stagger: .1, ...clear}, .9);

  // Ambient loops, paused while the banner is out of view.
  const ambient = gsap.timeline({paused: true});
  ambient.to('.g1', {x: -50, y: 30, duration: 9, ease: 'sine.inOut', repeat: -1, yoyo: true}, 0)
    .to('.g2', {x: 40, y: -26, duration: 11, ease: 'sine.inOut', repeat: -1, yoyo: true}, 0)
    .to('.r2', {scale: 1.035, duration: 4, ease: 'sine.inOut', repeat: -1, yoyo: true}, 0)
    .to('.r3', {scale: .965, duration: 5, ease: 'sine.inOut', repeat: -1, yoyo: true}, 0)
    .to('.emblem-logo', {y: -6, duration: 3.2, ease: 'sine.inOut', repeat: -1, yoyo: true}, 0);
  const pointer = gsap.timeline({paused: true, repeat: -1, repeatDelay: 1.4, defaults: {ease: 'power2.inOut'}});
  pointer.to('.pointer', {x: 56, y: -52, duration: 1.1})
    .fromTo('.etag', {scale: .9}, {scale: 1.06, duration: .18, yoyo: true, repeat: 1}, '-=.1')
    .to('.pointer', {x: 0, y: 0, duration: 1.3}, '+=.8');
  ScrollTrigger.create({trigger: '.hero', start: 'top bottom', end: 'bottom top',
    onToggle: self => { ambient.paused(!self.isActive); pointer.paused(!self.isActive); }});

  // Rows and panels appear as they scroll in.
  const revealed = $$('[data-reveal]');
  gsap.set(revealed, {opacity: 0, y: 22});
  ScrollTrigger.batch(revealed, {start: 'top 92%', once: true,
    onEnter: batch => gsap.to(batch, {opacity: 1, y: 0, duration: .7, stagger: .09, ease: 'power2.out', overwrite: true, ...clear})});
  gsap.from('.head', {opacity: 0, y: 16, duration: .6, ease: 'power2.out', stagger: .05, ...clear,
    scrollTrigger: {trigger: '.head', start: 'top 92%', once: true}});

  // How it works: the three scenes play one after another as the section scrolls past.
  const stage = $('.stage');
  const typed = $('.typed');
  const text = typed.dataset.text;
  const count = {n: text.length};
  const tl = gsap.timeline({defaults: {ease: 'none'},
    scrollTrigger: {trigger: stage, start: 'top 72%', end: 'bottom 62%', scrub: .6}});
  tl.fromTo('.rail-fill', {scaleX: 0}, {scaleX: 1, duration: 3}, 0)
    .fromTo('.d2', {backgroundColor: '#0c0c0f', borderColor: 'rgba(255,255,255,.4)'}, {backgroundColor: '#fff', borderColor: '#fff', duration: .05}, 1)
    .fromTo('.d3', {backgroundColor: '#0c0c0f', borderColor: 'rgba(255,255,255,.4)'}, {backgroundColor: '#fff', borderColor: '#fff', duration: .05}, 2)
    // 1 Connect
    .fromTo('.agent', {opacity: .35}, {opacity: 1, duration: .25}, 0)
    .fromTo('.link-live', {scaleX: 0}, {scaleX: 1, duration: .7}, .1)
    .fromTo('.pulse', {left: '0%', opacity: 1}, {left: 'calc(100% - 10px)', duration: .7}, .1)
    .fromTo('.app', {opacity: .35, scale: .88}, {opacity: 1, scale: 1, duration: .25}, .75)
    // 2 Ask
    .fromTo('.prompt', {borderColor: 'rgba(255,255,255,.1)'}, {borderColor: 'rgba(255,255,255,.4)', duration: .2}, 1)
    .fromTo(count, {n: 0}, {n: text.length, duration: .7, onUpdate: () => { typed.textContent = text.slice(0, Math.round(count.n)); }}, 1.1)
    .fromTo('.send', {scale: .6, opacity: .3}, {scale: 1, opacity: 1, duration: .15}, 1.85)
    // 3 Watch
    .fromTo('.mcursor', {x: -150, y: -70, opacity: 0}, {x: 0, y: 0, opacity: 1, duration: .6, ease: 'power2.out'}, 2)
    .fromTo('.target', {backgroundColor: 'rgba(255,255,255,.16)'}, {backgroundColor: 'rgba(255,255,255,.3)', duration: .1}, 2.6)
    .fromTo('.focus', {opacity: 0, scale: 1.3}, {opacity: 1, scale: 1, duration: .25}, 2.6)
    .fromTo('.mtag', {opacity: 0, y: 8}, {opacity: 1, y: 0, duration: .2}, 2.8);
  // The timeline has just emptied the prompt. It fills as the scene plays.
  typed.textContent = text.slice(0, Math.round(count.n));
}

try { motion(); } catch (error) { console.error(error); }
