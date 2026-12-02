"""Freeze independent answers and source bytes for the eight public-page tasks.

Usage: python3 tools/eval/codex-truth.py --output SESSION/truth.json
A blocked source makes its tasks blocked. Historical answers are never substituted.
"""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from urllib.parse import urljoin
from urllib.request import Request, urlopen


class Node:
    def __init__(self, tag='', attrs=(), parent=None):
        self.tag, self.attrs, self.parent, self.children = tag, dict(attrs), parent, []

    def text(self):
        return ' '.join(' '.join(c.text() if isinstance(c, Node) else c for c in self.children).split())

    def find(self, tag=None, cls=None):
        for child in self.children:
            if isinstance(child, Node):
                if (tag is None or child.tag == tag) and (cls is None or cls in child.attrs.get('class', '').split()):
                    yield child
                yield from child.find(tag, cls)


class Document(HTMLParser):
    VOID = set('area base br col embed hr img input link meta param source track wbr'.split())

    def __init__(self, text):
        super().__init__(convert_charrefs=True)
        self.root = self.current = Node()
        self.feed(text)

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs, self.current)
        self.current.children.append(node)
        if tag not in self.VOID:
            self.current = node

    def handle_endtag(self, tag):
        node = self.current
        while node.parent is not None:
            if node.tag == tag:
                self.current = node.parent
                break
            node = node.parent

    def handle_data(self, data):
        self.current.children.append(data)


def money(text):
    value = re.search(r'[\d][\d,]*(?:\.\d+)?', text)
    if not value:
        raise ValueError('No price in ' + text)
    return float(value.group().replace(',', ''))


def extremes(items):
    if not items:
        raise ValueError('No records parsed')
    def record(pair):
        name = pair[0]
        short = name.split('(')[0].split(':')[0].strip()
        return {'name': name, 'price': pair[1], **({'aliases': [short]} if short != name and len(short) > 5 else {})}
    return {'count': len(items), 'cheapest': record(min(items, key=lambda r: r[1])),
            'dearest': record(max(items, key=lambda r: r[1]))}


class Sources:
    def __init__(self, output):
        self.folder = output.parent / (output.stem + '-sources')
        self.folder.mkdir(parents=True, exist_ok=True)
        self.records, self.cache = [], {}

    def get(self, url):
        if url in self.cache:
            return self.cache[url]
        timestamp = datetime.now(timezone.utc).isoformat()
        record = {'url': url, 'fetchedAt': timestamp}
        self.records.append(record)
        try:
            request = Request(url, headers={'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'})
            with urlopen(request, timeout=40) as response:
                raw = response.read()
                encoding = response.headers.get_content_charset() or 'utf-8'
                record.update(status=response.status, finalUrl=response.url)
            digest = sha256(raw).hexdigest()
            filename = self.folder / (digest + '.source')
            filename.write_bytes(raw)
            record.update(sha256=digest, path=str(filename))
            text = raw.decode(encoding, errors='replace')
            self.cache[url] = text
            return text
        except Exception as error:
            record.update(status='blocked', error=f'{type(error).__name__}: {error}')
            raise


def paged_cards(sources, url, kind):
    seen, items = set(), []
    while url:
        if url in seen or len(seen) >= 60:
            raise ValueError('Pagination repeated or exceeded 60 pages')
        seen.add(url)
        root = Document(sources.get(url)).root
        cards = list(root.find('article', 'product_pod')) if kind == 'books' else list(root.find(cls='thumbnail'))
        if not cards:
            raise ValueError('No cards parsed from ' + url)
        for card in cards:
            anchors = [a for a in card.find('a') if a.attrs.get('title')]
            prices = list(card.find(cls='price_color' if kind == 'books' else 'price'))
            if len(anchors) != 1 or len(prices) != 1:
                raise ValueError('Card name or price is ambiguous on ' + url)
            items.append((anchors[0].attrs['title'], money(prices[0].text())))
        nexts = [a for li in root.find('li', 'next') for a in li.find('a')]
        # webscraper uses rel=next or a visible next-arrow pager.
        if not nexts:
            nexts = [a for a in root.find('a') if a.attrs.get('rel') == 'next']
        if not nexts and kind == 'laptops':
            nexts = [a for a in root.find('a') if a.attrs.get('aria-label', '').lower() == 'next' or a.text() in ('›', '»', 'Next')]
        if len(nexts) > 1:
            raise ValueError('Multiple next links on ' + url)
        url = urljoin(url, nexts[0].attrs['href']) if nexts else None
    return items


def quote_truth(sources):
    rows, page = [], 1
    while page <= 60:
        value = json.loads(sources.get(f'https://quotes.toscrape.com/api/quotes?page={page}'))
        rows.extend((page, q['author']['name']) for q in value['quotes'])
        if not value['has_next']:
            break
        page += 1
    else:
        raise ValueError('Quote pagination exceeded 60 pages')
    return {'quotes': {'count': sum(a == 'Albert Einstein' for _, a in rows),
                       'pages': sorted({p for p, a in rows if a == 'Albert Einstein'}),
                       'countLabels': ['count', 'Einstein', 'quotes']},
            'scroll': {'count': len(rows), 'filteredCount': sum(a == 'J.K. Rowling' for _, a in rows),
                       'filteredLabels': ['Rowling'], 'countLabels': ['total', 'quotes']}}


def wikipedia_truth(sources):
    url = 'https://en.wikipedia.org/wiki/List_of_countries_by_population_(United_Nations)'
    root = Document(sources.get(url)).root
    for table in root.find('table'):
        headers = [h.text() for h in table.find('th')]
        if not any('2023' in h for h in headers):
            continue
        records = []
        for row in table.find('tr'):
            cells = [c for c in row.children if isinstance(c, Node) and c.tag in ('td', 'th')]
            if len(cells) < 3:
                continue
            values = [c.text() for c in cells]
            # The table labels its two adjacent population columns in the header.
            if not records:
                header_rows = [[c.text() for c in r.children if isinstance(c, Node) and c.tag in ('th', 'td')]
                               for r in table.find('tr') if list(r.find('th'))]
                complete = next((r for r in header_rows if any('2023' in c for c in r) and len(r) >= len(cells)), None)
                if complete is None:
                    continue
                year = next(i for i, c in enumerate(complete) if '2023' in c)
            if year >= len(values):
                continue
            numeric = re.fullmatch(r'[\d,\s]+', re.sub(r'\[.*?\]', '', values[year]).strip())
            if not numeric:
                continue
            name = re.sub(r'\[.*?\]', '', values[0]).strip()
            population = int(re.sub(r'\D', '', numeric.group()))
            if name and population:
                records.append({'name': name, 'population': population})
        matches = [i for i, r in enumerate(records) if r['name'].lower() in ('vietnam', 'viet nam')]
        if len(matches) == 1 and 0 < matches[0] < len(records) - 1:
            index = matches[0]
            selected = [r for r in records if 50_000_000 <= r['population'] <= 60_000_000]
            if not selected:
                raise ValueError('No population range rows parsed')
            return {'range': {'rows': selected}, 'wiki': {'neighbors': {'target': records[index], 'above': records[index - 1], 'below': records[index + 1]}}}
    raise ValueError('Could not identify 2023 population column and Vietnam neighbors')


def build(output):
    sources, tasks = Sources(output), {}
    def attempt(ids, operation):
        try:
            expected = operation()
            for task in ids:
                tasks[task] = {'status': 'ready', 'expected': expected[task]}
        except Exception as error:
            for task in ids:
                tasks[task] = {'status': 'blocked', 'expected': None, 'error': f'{type(error).__name__}: {error}'}
    attempt(['quotes', 'scroll'], lambda: quote_truth(sources))
    def books(category, task, threshold=None):
        pairs = paged_cards(sources, f'https://books.toscrape.com/catalogue/category/books/{category}/index.html', 'books')
        result = extremes(pairs)
        result.pop('dearest')
        if threshold is not None:
            result.update(filteredCount=sum(p > threshold for _, p in pairs), filteredLabels=['over', 'above', 'more than', '£50', '50'])
        if task == 'catalog':
            if any('the hobbit' == n.lower().strip() for n, _ in pairs):
                raise ValueError('The Hobbit is now in Travel; update the task criteria')
            result['absent'] = 'The Hobbit'
        return {task: result}
    attempt(['fiction'], lambda: books('fiction_10', 'fiction', 50))
    attempt(['catalog'], lambda: books('travel_2', 'catalog'))
    def laptops():
        pairs = paged_cards(sources, 'https://webscraper.io/test-sites/e-commerce/static/computers/laptops', 'laptops')
        result = extremes(pairs)
        result.pop('cheapest')
        result.update(filteredCount=sum(p > 1000 for _, p in pairs), filteredLabels=['over', 'above', 'more than', '1000', '1,000'])
        return {'laptops': result}
    attempt(['laptops'], laptops)
    def loadmore():
        root = Document(sources.get('https://webscraper.io/test-sites/e-commerce/more/computers/laptops')).root
        containers = [n for n in root.find() if n.attrs.get('data-type') == 'more' and 'data-items' in n.attrs]
        if len(containers) != 1:
            raise ValueError('Expected one load-more data source')
        items = json.loads(containers[0].attrs['data-items'])
        pairs = [(i['title'], float(i['price'])) for i in items]
        result = extremes(pairs)
        result.pop('cheapest')
        result.update(filteredCount=sum(p > 1000 for _, p in pairs), filteredLabels=['over', 'above', 'more than', '1000', '1,000'])
        return {'loadmore': result}
    attempt(['loadmore'], loadmore)
    attempt(['range', 'wiki'], lambda: wikipedia_truth(sources))
    data = {'createdAt': datetime.now(timezone.utc).isoformat(), 'sources': sources.records, 'tasks': tasks}
    output.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n')
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    if args.output.exists():
        parser.error('Output already exists; choose a new path to preserve frozen truth')
    result = build(args.output)
    for task, value in result['tasks'].items():
        print(task, value['status'], json.dumps(value.get('expected') or value.get('error'), ensure_ascii=False))
    return 1 if any(t['status'] != 'ready' for t in result['tasks'].values()) else 0


if __name__ == '__main__':
    raise SystemExit(main())
