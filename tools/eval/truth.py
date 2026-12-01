"""Reference answers, parsed with selectors written for each site, independent of the collector."""
import html, json, re, urllib.request
def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (compatible; eval-ground-truth)'}), timeout=40).read().decode('utf-8')
truth = {}
laptops = []
for page in range(1, 21):
    t = get(f'https://webscraper.io/test-sites/e-commerce/static/computers/laptops?page={page}')
    for card in t.split('class="card thumbnail"')[1:] or t.split('class="thumbnail"')[1:]:
        price = float(re.search(r'\$\s*([\d,]+\.?\d*)', card).group(1).replace(',', ''))
        title = html.unescape(re.search(r'title="([^"]+)"', card).group(1))
        laptops.append((title, price))
over = [p for _, p in laptops if p > 1000]
truth['laptops'] = {'count': len(laptops), 'over_1000': len(over), 'cheapest': min(laptops, key=lambda x: x[1]), 'dearest': max(laptops, key=lambda x: x[1])}
books = []
for page in range(1, 5):
    t = get('https://books.toscrape.com/catalogue/category/books/fiction_10/' + ('index.html' if page == 1 else f'page-{page}.html'))
    books += [(html.unescape(n), float(p)) for n, p in re.findall(r'<h3><a [^>]*title="([^"]+)".*?price_color">[^\d]*([\d.]+)<', t, re.S)]
truth['fiction'] = {'count': len(books), 'over_50': sum(p > 50 for _, p in books), 'cheapest': min(books, key=lambda x: x[1]), 'dearest': max(books, key=lambda x: x[1])}
quotes = []
for page in range(1, 11):
    quotes += [(page, q['author']['name'], q['tags']) for q in json.loads(get(f'https://quotes.toscrape.com/api/quotes?page={page}'))['quotes']]
truth['scroll'] = {'total': len(quotes), 'einstein': sum(a == 'Albert Einstein' for _, a, _ in quotes), 'rowling': sum(a == 'J.K. Rowling' for _, a, _ in quotes)}
more = get('https://webscraper.io/test-sites/e-commerce/more/computers/laptops')
items = json.loads(html.unescape(re.search(r'data-type="more" data-items=\'(.*?)\'>', more, re.S).group(1)))
prices = [(i['title'], float(i['price'])) for i in items]
truth['loadmore'] = {'count': len(prices), 'over_1000': sum(p > 1000 for _, p in prices),
    'cheapest': min(prices, key=lambda x: x[1]), 'dearest': max(prices, key=lambda x: x[1])}
print(json.dumps(truth, indent=1, ensure_ascii=False))
