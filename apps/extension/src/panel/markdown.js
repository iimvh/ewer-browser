// Markdown for agent replies: headings, paragraphs, lists and task lists, tables, quotes,
// rules, fenced and inline code, emphasis, strikethrough and http(s) links. Everything is built
// with DOM nodes and text, never HTML, because the text comes from web pages through the agent.
// Raw HTML shows as written, and images are links, so nothing is fetched by showing a reply.
const markdown = (() => {
  // Deeper quotes, lists and emphasis show as plain text.
  const DEPTH = 8;
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^`\s]*)[^`]*$/;
  const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
  const RULE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;
  const QUOTE = /^ {0,3}> ?/;
  const ITEM = /^( *)([-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;
  const DIVIDER = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

  // Cells of a table row. "\|" is a pipe inside a cell.
  function cells(line) {
    const found = [];
    let cell = '';
    const text = line.trim();
    for (let i = text.startsWith('|') ? 1 : 0; i < text.length; i++) {
      if (text[i] === '\\' && text[i + 1] === '|') { cell += '|'; i++; }
      else if (text[i] === '|') { found.push(cell.trim()); cell = ''; }
      else cell += text[i];
    }
    if (cell.trim() || !text.endsWith('|')) found.push(cell.trim());
    return found;
  }
  const isTable = (lines, at) => lines[at].includes('|') && at + 1 < lines.length && lines[at + 1].includes('-') &&
    DIVIDER.test(lines[at + 1]) && cells(lines[at]).length === cells(lines[at + 1]).length;
  const startsBlock = (lines, at) => {
    const line = lines[at];
    return FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || isTable(lines, at) ||
      // As in CommonMark, only a list that starts at 1 may interrupt a paragraph.
      /^ {0,3}(?:[-*+]|1[.)])[ \t]+\S/.test(line);
  };

  function blocks(parent, lines, depth) {
    let at = 0;
    while (at < lines.length) {
      const line = lines[at];
      let found;
      if (!line.trim()) { at++; continue; }
      if ((found = line.match(FENCE))) {
        const [, fence, language] = found;
        const indent = line.length - line.trimStart().length;
        const body = [];
        const close = new RegExp('^ {0,3}' + fence[0] + '{' + fence.length + ',}[ \\t]*$');
        for (at++; at < lines.length && !close.test(lines[at]); at++) {
          body.push(lines[at].slice(Math.min(indent, lines[at].length - lines[at].trimStart().length)));
        }
        at++;
        const pre = make('pre');
        if (language) pre.dataset.language = language.slice(0, 24);
        pre.append(make('code', '', body.join('\n')));
        parent.append(pre);
      } else if ((found = line.match(HEADING))) {
        // The panel's own headings come first, so a reply starts at the third level.
        const heading = make('h' + Math.min(6, found[1].length + 2));
        inline(heading, (found[2] ?? '').replace(/[ \t]+#+[ \t]*$/, ''), depth);
        parent.append(heading);
        at++;
      } else if (RULE.test(line)) {
        parent.append(make('hr'));
        at++;
      } else if (depth < DEPTH && QUOTE.test(line)) {
        const body = [];
        for (; at < lines.length && lines[at].trim() && (QUOTE.test(lines[at]) || !startsBlock(lines, at)); at++) {
          body.push(lines[at].replace(QUOTE, ''));
        }
        const quote = make('blockquote');
        blocks(quote, body, depth + 1);
        parent.append(quote);
      } else if (isTable(lines, at)) {
        at = table(parent, lines, at, depth);
      } else if (depth < DEPTH && ITEM.test(line)) {
        at = list(parent, lines, at, depth);
      } else {
        const body = [line.trim()];
        for (at++; at < lines.length && lines[at].trim() && !startsBlock(lines, at); at++) body.push(lines[at].trim());
        const paragraph = make('p');
        body.forEach((text, i) => {
          if (i) paragraph.append(make('br'));
          inline(paragraph, text.replace(/\\$/, ''), depth);
        });
        parent.append(paragraph);
      }
    }
  }

  function table(parent, lines, at, depth) {
    const head = cells(lines[at]);
    const align = cells(lines[at + 1]).map(c => c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : '');
    const node = make('table');
    const row = (values, tag, into) => {
      const tr = make('tr');
      head.forEach((_, i) => {
        const cell = make(tag, align[i] ? 'align-' + align[i] : '');
        inline(cell, values[i] ?? '', depth);
        tr.append(cell);
      });
      into.append(tr);
    };
    const header = make('thead'), body = make('tbody');
    row(head, 'th', header);
    for (at += 2; at < lines.length && lines[at].trim() && lines[at].includes('|'); at++) row(cells(lines[at]), 'td', body);
    node.append(header, body);
    // A wide table scrolls on its own, so the panel never does.
    const box = make('div', 'table-scroll');
    box.append(node);
    parent.append(box);
    return at;
  }

  function list(parent, lines, at, depth) {
    const first = lines[at].match(ITEM);
    const indent = first[1].length;
    const ordered = /\d/.test(first[2]);
    const node = make(ordered ? 'ol' : 'ul');
    if (ordered && parseInt(first[2], 10) !== 1) node.setAttribute('start', String(parseInt(first[2], 10)));
    let loose = false;
    const items = [];
    while (at < lines.length) {
      const found = lines[at].match(ITEM);
      if (!found || RULE.test(lines[at]) || found[1].length !== indent || /\d/.test(found[2]) !== ordered) break;
      const width = found[0].length;
      const body = [lines[at].slice(width)];
      for (at++; at < lines.length; at++) {
        const line = lines[at];
        if (!line.trim()) {
          // A blank line stays in the item only if indented text follows.
          let next = at + 1;
          while (next < lines.length && !lines[next].trim()) next++;
          if (next === lines.length) break;
          const deeper = lines[next].length - lines[next].trimStart().length > indent;
          const sibling = lines[next].match(ITEM);
          if (!deeper) { if (sibling && sibling[1].length === indent) loose = true; at = next; break; }
          body.push('');
          continue;
        }
        const spaces = line.length - line.trimStart().length;
        if (spaces > indent) body.push(line.slice(Math.min(spaces, width)));
        else if (ITEM.test(line) || startsBlock(lines, at)) break;
        else body.push(line.trim());
      }
      items.push(body);
    }
    for (const body of items) {
      const item = make('li');
      const task = body[0].match(/^\[([ xX])\](?:[ \t]+|$)/);
      if (task) {
        item.className = 'task';
        const done = task[1] !== ' ';
        const mark = make('span', done ? 'task-mark done' : 'task-mark', done ? '✓' : '');
        mark.setAttribute('role', 'img');
        mark.setAttribute('aria-label', done ? 'Done' : 'Not done');
        item.append(mark);
        body[0] = body[0].slice(task[0].length);
      }
      const content = make('div');
      blocks(content, body, depth + 1);
      // A tight list shows its first paragraph without paragraph spacing.
      if (!loose && !body.includes('') && content.firstChild?.nodeName === 'P') {
        const paragraph = content.firstChild;
        paragraph.replaceWith(...paragraph.childNodes);
      }
      item.append(...content.childNodes);
      node.append(item);
    }
    parent.append(node);
    return at;
  }

  function link(parent, label, url, depth) {
    const node = make('a');
    node.href = url;
    node.target = '_blank';
    node.rel = 'noreferrer';
    if (label === url) node.textContent = url;
    else inline(node, label, depth + 1, true);
    parent.append(node);
  }

  const word = ch => ch != null && /[\p{L}\p{N}]/u.test(ch);
  const space = ch => ch == null || /\s/.test(ch);
  // Longer marks first, so "**" is not read as two "*".
  const MARKS = [['**', 'strong'], ['__', 'strong'], ['~~', 'del'], ['*', 'em'], ['_', 'em']];
  const URL_AT = /https?:\/\/[^\s<>()\[\]`]*(?:\([^\s<>()`]*\)[^\s<>()\[\]`]*)*/y;
  const LINK_AT = /!?\[((?:[^\[\]\\]|\\.|\[[^\[\]]*\])*)\]\([ \t]*<?(https?:\/\/(?:[^\s()<>]|\([^\s()<>]*\))+)>?(?:[ \t]+"[^"]*")?[ \t]*\)/y;
  const ANGLE_AT = /<(https?:\/\/[^\s<>]+)>/y;

  // Where a mark closes, or -1. A search that found nothing is remembered, so a reply full of
  // unmatched marks still renders in linear time.
  function closing(text, mark, from, missing) {
    if (missing.has(mark)) return -1;
    for (let at = text.indexOf(mark, from); at >= 0; at = text.indexOf(mark, at + 1)) {
      const before = text[at - 1], after = text[at + mark.length];
      if (space(before) || before === '\\') continue;
      if (mark[0] === '_' && word(after)) continue;
      // The end of a run, so that "**a *b***" closes the inner mark first.
      if (after === mark[0]) continue;
      if (mark.length === 1 && before === mark && text[at - 2] !== mark) continue;
      return at;
    }
    missing.add(mark);
    return -1;
  }

  function inline(parent, text, depth, inLink = false) {
    let plain = '';
    const flush = () => { if (plain) parent.append(plain); plain = ''; };
    const missing = new Set();
    let at = 0;
    const sticky = (pattern) => { pattern.lastIndex = at; return pattern.exec(text); };
    while (at < text.length) {
      const ch = text[at];
      let found;
      if (ch === '\\' && /[!-\/:-@\[-`{-~]/.test(text[at + 1] ?? '')) {
        plain += text[at + 1];
        at += 2;
        continue;
      }
      if (ch === '`') {
        let run = 1;
        while (text[at + run] === '`') run++;
        const ticks = '`'.repeat(run);
        let end = missing.has(ticks) ? -1 : text.indexOf(ticks, at + run);
        while (end >= 0 && (text[end + run] === '`' || text[end - 1] === '`')) end = text.indexOf(ticks, end + 1);
        if (end >= 0) {
          flush();
          let code = text.slice(at + run, end);
          if (code.length > 1 && code.startsWith(' ') && code.endsWith(' ') && code.trim()) code = code.slice(1, -1);
          parent.append(make('code', '', code));
          at = end + run;
        } else {
          missing.add(ticks);
          plain += ticks;
          at += run;
        }
        continue;
      }
      if (!inLink && (ch === '[' || (ch === '!' && text[at + 1] === '[')) && (found = sticky(LINK_AT))) {
        flush();
        link(parent, found[1] || found[2], found[2], depth);
        at += found[0].length;
        continue;
      }
      if (!inLink && ch === '<' && (found = sticky(ANGLE_AT))) {
        flush();
        link(parent, found[1], found[1], depth);
        at += found[0].length;
        continue;
      }
      if (!inLink && ch === 'h' && !word(text[at - 1]) && (found = sticky(URL_AT))) {
        // Punctuation that ends a sentence is not part of the address.
        const url = found[0].replace(/[.,;:!?'"*_~]+$/, '');
        if (/^https?:\/\/./.test(url)) {
          flush();
          link(parent, url, url, depth);
          at += url.length;
          continue;
        }
      }
      if (depth < DEPTH && (ch === '*' || ch === '_' || ch === '~')) {
        const pair = MARKS.find(([mark]) => text.startsWith(mark, at));
        if (pair) {
          const [mark, tag] = pair;
          const opens = !space(text[at + mark.length]) && !(ch === '_' && word(text[at - 1]));
          const end = opens ? closing(text, mark, at + mark.length + 1, missing) : -1;
          if (end >= 0) {
            flush();
            const node = make(tag);
            inline(node, text.slice(at + mark.length, end), depth + 1, inLink);
            parent.append(node);
            at = end + mark.length;
            continue;
          }
          plain += mark;
          at += mark.length;
          continue;
        }
      }
      plain += ch;
      at++;
    }
    flush();
  }

  return (node, text) => blocks(node, String(text ?? '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'), 0);
})();
