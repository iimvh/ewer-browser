// The reply renderer, run against a small stand-in DOM that records tags and text.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

class Node {
  constructor(tag) { this.nodeName = tag.toUpperCase(); this.childNodes = []; this.attributes = {}; this.dataset = {}; this.className = ''; }
  append(...items) {
    for (const item of items) {
      const node = typeof item === 'string' ? {text: item} : item;
      node.parentNode?.childNodes.splice(node.parentNode.childNodes.indexOf(node), 1);
      node.parentNode = this;
      this.childNodes.push(node);
    }
  }
  replaceWith(...items) {
    const list = this.parentNode.childNodes, at = list.indexOf(this);
    for (const item of items) item.parentNode = this.parentNode;
    list.splice(at, 1, ...items);
  }
  get firstChild() { return this.childNodes[0]; }
  set textContent(value) { this.childNodes = []; this.append(String(value)); }
  setAttribute(name, value) { this.attributes[name] = value; }
}
const context = vm.createContext({document: {createElement: tag => new Node(tag)}});
vm.runInContext(await readFile(new URL('../src/panel/markdown.js', import.meta.url), 'utf8') + ';globalThis.render = markdown;', context);

// HTML-like text of what was built; attributes only where they matter.
const show = node => 'text' in node ? node.text.replace(/</g, '&lt;') : (() => {
  const tag = node.nodeName.toLowerCase();
  const extra = (node.href ? ' href=' + node.href : '') + (node.className ? ' class=' + node.className : '') +
    (node.attributes.start ? ' start=' + node.attributes.start : '');
  return ['br', 'hr'].includes(tag) ? '<' + tag + '>' : '<' + tag + extra + '>' + node.childNodes.map(show).join('') + '</' + tag + '>';
})();
const html = text => { const root = new Node('div'); context.render(root, text); return root.childNodes.map(show).join(''); };
const check = cases => { for (const [text, expected] of cases) assert.equal(html(text), expected, JSON.stringify(text)); };

test('headings, paragraphs, rules and quotes', () => check([
  ['# Title ##\nline one\nline two', '<h3>Title</h3><p>line one<br>line two</p>'],
  ['###### Six', '<h6>Six</h6>'],
  ['a\n\n---\n\nb', '<p>a</p><hr><p>b</p>'],
  ['> quoted **bold**\ncontinued\n> > nested', '<blockquote><p>quoted <strong>bold</strong><br>continued</p><blockquote><p>nested</p></blockquote></blockquote>'],
  ['#hashtag', '<p>#hashtag</p>']
]));

test('lists, nesting, numbering and tasks', () => check([
  ['- one\n- two\n  - deeper\n- three', '<ul><li>one</li><li>two<ul><li>deeper</li></ul></li><li>three</li></ul>'],
  ['3. c\n4. d', '<ol start=3><li>c</li><li>d</li></ol>'],
  ['1. a\n\n2. b', '<ol><li><p>a</p></li><li><p>b</p></li></ol>'],
  ['Steps:\n1. go', '<p>Steps:</p><ol><li>go</li></ol>'],
  ['In\n2026. It rained', '<p>In<br>2026. It rained</p>'],
  ['- [x] done\n- [ ] open', '<ul><li class=task><span class=task-mark done>✓</span>done</li><li class=task><span class=task-mark></span>open</li></ul>'],
  ['- item\n\n  ```\n  code\n  ```', '<ul><li><p>item</p><pre><code>code</code></pre></li></ul>']
]));

test('tables with alignment and escaped pipes', () => check([
  ['| a | b | c |\n|---|:-:|--:|\n| 1 | x \\| y | 3 |\n| 4 |',
    '<div class=table-scroll><table><thead><tr><th>a</th><th class=align-center>b</th><th class=align-right>c</th></tr></thead>' +
    '<tbody><tr><td>1</td><td class=align-center>x | y</td><td class=align-right>3</td></tr>' +
    '<tr><td>4</td><td class=align-center></td><td class=align-right></td></tr></tbody></table></div>'],
  ['a | b\nnot a table', '<p>a | b<br>not a table</p>']
]));

test('code keeps its text, also when the fence is still open', () => check([
  ['```js\n**not bold**\n\n<b>\n```', '<pre><code>**not bold**\n\n&lt;b></code></pre>'],
  ['~~~\nstill streaming', '<pre><code>still streaming</code></pre>'],
  ['use `a*b*` and `` ` ``', '<p>use <code>a*b*</code> and <code>`</code></p>']
]));

test('emphasis follows word boundaries', () => check([
  ['**bold** *it* ~~gone~~ __also__ _too_', '<p><strong>bold</strong> <em>it</em> <del>gone</del> <strong>also</strong> <em>too</em></p>'],
  ['**a *b* c**', '<p><strong>a <em>b</em> c</strong></p>'],
  ['**a *b***', '<p><strong>a <em>b</em></strong></p>'],
  ['snake_case_name and 2 * 3 * 4', '<p>snake_case_name and 2 * 3 * 4</p>'],
  ['\\*literal\\* **open', '<p>*literal* **open</p>']
]));

test('only http links become links, and nothing is loaded or run', () => check([
  ['[docs](https://a.test/x_(y)) https://b.test/p.', '<p><a href=https://a.test/x_(y)>docs</a> <a href=https://b.test/p>https://b.test/p</a>.</p>'],
  ['<https://c.test> ![logo](https://d.test/i.png)', '<p><a href=https://c.test>https://c.test</a> <a href=https://d.test/i.png>logo</a></p>'],
  ['[x](javascript:alert(1)) [y](data:text/html,1)', '<p>[x](javascript:alert(1)) [y](data:text/html,1)</p>'],
  ['<img src=x onerror=alert(1)>', '<p>&lt;img src=x onerror=alert(1)></p>']
]));

test('hostile input renders quickly and without deep recursion', () => {
  const start = Date.now();
  for (const text of ['**a '.repeat(30000), '['.repeat(50000), '`a'.repeat(30000), '> '.repeat(20000) + 'x', '- '.repeat(2000) + 'x',
    '*_~'.repeat(20000), 'http://'.repeat(10000), '[a]('.repeat(20000)]) html(text);
  assert.ok(Date.now() - start < 4000, 'took ' + (Date.now() - start) + ' ms');
});
