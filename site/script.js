// Fills in the version, sizes and checksums of the current downloads from release.json.
// Without it the page keeps its static text, and the download links work either way.
const valid = release => /^\d+(\.\d+){1,3}$/.test(release?.version) && /^\d+$/.test(release.minimumChromeVersion)
  && ['windows', 'linux', 'extension'].every(kind => {
    const file = release.files?.[kind];
    return /^[\w.-]+\.(zip|tar\.gz)$/.test(file?.name) && Number.isSafeInteger(file.size) && file.size > 0 && /^[0-9a-f]{64}$/.test(file.sha256);
  });

async function showRelease() {
  const response = await fetch('release.json', {cache: 'no-cache'});
  if (!response.ok) return;
  const release = await response.json();
  if (!valid(release)) return;
  const text = {version: 'Version ' + release.version, chrome: release.minimumChromeVersion};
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

// Marks the section being read in the sidebar: the last one whose top passed the upper third.
const links = [...document.querySelectorAll('nav a[href^="#"]')];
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
