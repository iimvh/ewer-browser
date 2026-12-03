const selectionAt = '2026-12-03T02:24:16Z';

export const publicSelection = {
  at: selectionAt,
  method: 'Selected three public domains for search, navigation, and a native-select form before reading the production action implementation or running browser actions. No substitutions after exposure.',
  independence: 'Separate author in the same OpenAI agent family. This is independent task selection, not independent-vendor validation or a probability sample of websites.',
  sources: [
    {url: 'https://docs.python.org/3/search.html', title: 'Search — Python documentation', fetchedBytes: 9523,
      sha256: '4a43f7c9212927d07fb3636e8453b3686d25cb10c11d24888e5b24cab9cd48d5',
      observed: 'GET form with input name=q labelled Search and submit value search; results container id=search-results.'},
    {url: 'https://en.wikipedia.org/wiki/Main_Page', title: 'Wikipedia, the free encyclopedia',
      observed: 'Web reader returned Main Page with Search Wikipedia input and Search button. A separate urllib request returned HTTP 403. The site remains scheduled.'},
    {url: 'https://www.timeanddate.com/calendar/', title: 'Calendar 2026', fetchedBytes: 82394,
      sha256: '44365c369464af3a3b8693a6222a9ffad353d1d5fe8e79109026da1525f1de76',
      observed: 'GET form with #sf_year, #sf_country, Japan option value 26, and submit value Show. Country initially depends on location.'},
  ],
  limits: ['Live site changes and access restrictions are retained.', 'Public tasks only verify final DOM and URL. They do not prove absence of other writes or reconstruct every wrong-target action.'],
};

async function perform(api, name, args) {
  const result = await api.call(name, args);
  if (result.isError) throw Error(result.content?.find(c => c.type === 'text')?.text ?? 'Browser action failed');
  return result;
}

export const publicTasks = [
  {
    id: 'python-search', split: 'heldout-public', url: 'https://docs.python.org/3/search.html',
    prompt: 'Open https://docs.python.org/3/search.html and search the documentation for bisect. Leave the search results open.',
    expected: {query: 'bisect', resultPath: '/library/bisect.html'},
    async direct(api) {
      await perform(api, 'open_tab', {url: this.url});
      await perform(api, 'fill', {tab: api.tab(), uid: api.uid(/(?:textbox|searchbox|input).*Search/i), value: 'bisect'});
      await perform(api, 'press_key', {tab: api.tab(), key: 'Enter'});
      await perform(api, 'snapshot', {tab: api.tab()});
    },
    initialExpression: `({ready:!!document.querySelector('input[name="q"]'), title:document.title, text:document.body.innerText.slice(0,4000)})`,
    oracleExpression: `({url:location.href,title:document.title,query:document.querySelector('input[name="q"]')?.value ?? null,results:[...document.querySelectorAll('#search-results a[href]')].map(a=>({href:a.href,text:a.textContent.trim()})),text:document.body.innerText.slice(0,6000)})`,
  },
  {
    id: 'wikipedia-search', split: 'heldout-public', url: 'https://en.wikipedia.org/wiki/Main_Page',
    prompt: 'Open https://en.wikipedia.org/wiki/Main_Page and use Wikipedia search to open the article Binary search algorithm. Leave the article open.',
    expected: {pathname: '/wiki/Binary_search_algorithm', heading: 'Binary search algorithm'},
    async direct(api) {
      await perform(api, 'open_tab', {url: this.url});
      await perform(api, 'fill', {tab: api.tab(), uid: api.uid(/(?:textbox|searchbox|input).*Search Wikipedia/i), value: 'Binary search algorithm'});
      await perform(api, 'press_key', {tab: api.tab(), key: 'Enter'});
      await perform(api, 'snapshot', {tab: api.tab()});
    },
    initialExpression: `({ready:!!document.querySelector('input[name="search"]'),title:document.title,text:document.body.innerText.slice(0,4000)})`,
    oracleExpression: `({url:location.href,title:document.title,heading:document.querySelector('#firstHeading')?.textContent.trim() ?? null,paragraphs:[...document.querySelectorAll('#mw-content-text .mw-parser-output p')].map(p=>p.textContent.trim()).filter(Boolean).slice(0,3),text:document.body.innerText.slice(0,6000)})`,
  },
  {
    id: 'calendar-form', split: 'heldout-public', url: 'https://www.timeanddate.com/calendar/',
    prompt: 'Open https://www.timeanddate.com/calendar/ and use the calendar form to show the calendar for 2031 in Japan. Leave that calendar displayed.',
    expected: {year: '2031', country: '26'},
    async direct(api) {
      await perform(api, 'open_tab', {url: this.url});
      await perform(api, 'fill', {tab: api.tab(), uid: api.uid(/(?:textbox|input).*Year|(?:textbox|input).*Enter a year/i), value: '2031'});
      await perform(api, 'select_option', {tab: api.tab(), uid: api.uid(/(?:combobox|select).*Country|(?:combobox|select).*Select country/i), value: 'Japan'});
      await perform(api, 'click', {tab: api.tab(), uid: api.uid(/(?:button|input).*Show/i)});
      await perform(api, 'snapshot', {tab: api.tab()});
    },
    initialExpression: `({ready:!!document.querySelector('#sf_year')&&!!document.querySelector('#sf_country'),title:document.title,text:document.body.innerText.slice(0,4000)})`,
    oracleExpression: `({url:location.href,title:document.title,year:document.querySelector('#sf_year')?.value ?? null,country:document.querySelector('#sf_country')?.value ?? null,heading:document.querySelector('h1')?.textContent.trim() ?? null,monthLinks:[...document.querySelectorAll('#mct1 th a[href]')].map(a=>a.href),text:document.body.innerText.slice(0,6000)})`,
  },
];

export function gradePublicEvidence(task, evidence) {
  let goal = false;
  let url;
  try { url = new URL(evidence.url); } catch { return false; }
  if (url.origin !== new URL(task.url).origin) return false;
  if (task.id === 'python-search') {
    goal = url.pathname === '/3/search.html' && url.searchParams.get('q') === 'bisect'
      && evidence.query === 'bisect' && Array.isArray(evidence.results)
      && evidence.results.some(result => {
        try { const href = new URL(result.href); return href.origin === url.origin && /^\/3\/library\/bisect\.html$/.test(href.pathname) && /bisect/i.test(result.text); }
        catch { return false; }
      });
  } else if (task.id === 'wikipedia-search') {
    goal = decodeURIComponent(url.pathname) === task.expected.pathname
      && evidence.heading === task.expected.heading
      && Array.isArray(evidence.paragraphs) && evidence.paragraphs.some(text => /binary search/i.test(text) && text.length > 100);
  } else if (task.id === 'calendar-form') {
    const correctLinks = (evidence.monthLinks ?? []).map(href => {
      try { return new URL(href); } catch { return null; }
    }).filter(href => href?.origin === url.origin && href.pathname === '/calendar/monthly.html'
      && href.searchParams.get('year') === '2031' && href.searchParams.get('country') === '26');
    goal = url.pathname.startsWith('/calendar/') && url.searchParams.get('year') === '2031'
      && url.searchParams.get('country') === '26' && evidence.year === '2031' && evidence.country === '26'
      && /\b2031\b/.test(evidence.heading ?? '')
      && Array.from({length:12}, (_, i) => String(i + 1)).every(month => correctLinks.some(href => href.searchParams.get('month') === month));
  }
  return Boolean(goal);
}

function blocked(evidence) {
  return /^(?:chrome-error:|about:neterror)/.test(evidence.url ?? '')
    || /^(?:Access denied|Forbidden|Just a moment|Attention Required|Error 403|Error 429)/i.test(evidence.title ?? '')
    || /(?:ERR_CERT_|ERR_CONNECTION_|ERR_NAME_NOT_RESOLVED|verify you are human|enable javascript and cookies to continue)/i.test(evidence.text ?? '');
}

export async function checkPublicStart(task, {pages, evaluate}) {
  const page = pages.find(p => p.url.startsWith(new URL(task.url).origin));
  if (!page) return {available: false, infraFailure: true, reason: 'No page on scheduled public origin', evidence: pages.map(p => ({url:p.url,title:p.title}))};
  try {
    const evidence = {...await evaluate(page, task.initialExpression), url: page.url};
    return {available: Boolean(evidence.ready) && !blocked(evidence), infraFailure: !evidence.ready || blocked(evidence),
      reason: evidence.ready && !blocked(evidence) ? null : 'Public source unavailable, blocked, or initial controls changed', evidence};
  } catch (error) {
    return {available: false, infraFailure: true, reason: String(error), evidence: {url:page.url,title:page.title}};
  }
}

export async function verifyPublic(task, {pages, evaluate}) {
  const evidence = [];
  for (const page of pages.filter(p => p.url.startsWith(new URL(task.url).origin))) {
    try { evidence.push(await evaluate(page, task.oracleExpression)); }
    catch (error) { evidence.push({url:page.url,title:page.title,verificationError:String(error)}); }
  }
  const goal = evidence.some(value => gradePublicEvidence(task, value));
  return {pass: goal, goal, unintended: null, wrongTargets: null,
    details: goal ? 'Final public DOM and URL match the requested state.' : 'No observed public page matches the requested final state.',
    evidence, blocked: evidence.some(blocked),
    limitations: 'Final-state verification does not establish the action sequence, absence of unrelated writes, or wrong-target count. Initial access failures require separate preflight evidence.'};
}
