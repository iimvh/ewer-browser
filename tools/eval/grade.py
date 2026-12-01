"""Scores the collector experiment from tools/eval/runs.

The reference values are those of 2026-12-01. Check them with truth.py before a new run.
Usage: python -I tools/eval/grade.py [--show task]"""
import glob, json, os, pathlib, re, statistics as st, sys

here = pathlib.Path(__file__).parent
sys.stdout.reconfigure(encoding='utf-8')

def norm(text):
    return ' '.join(re.sub(r'[`*§]', '', text.replace('’', "'")).split()).lower()

def near(a, label, value, span=90):
    """The value stands within `span` characters of the label, on either side."""
    return bool(re.search(label + r'.{0,%d}?(?<![\d.,])' % span + value + r'(?![\d])', a)
                or re.search(r'(?<![\d.,])' + value + r'(?![\d,])' + r'.{0,%d}?' % span + label, a))

def checks(task, a):
    if task == 'quotes':
        return {'count': near(a, r'(einstein|count)', '10'),
                'pages': bool(re.search(r'1,\s*2,\s*3,\s*4,\s*5,\s*6,?\s*(and\s*)?9\b|1\s*(–|-|to|through)\s*6,?\s*(and\s*)?(page\s*)?9\b', a))
                or all(re.search(p, a) for p in [r'(page\s*|\|\s*)%d\b' % n for n in (1, 2, 3, 4, 5, 6, 9)])}
    if task == 'scroll':
        return {'total': near(a, r'(total|quotes)', '100'), 'rowling': near(a, r'rowling', '9')}
    if task in ('loadmore', 'laptops'):
        return {'total': near(a, r'(total|laptops)', '117'), 'over 1000': near(a, r'(\$\s?1,?000|more than|over|above)', '65'),
                'dearest': 'scar edition' in a and bool(re.search(r'\$\s?1,?799', a))}
    if task == 'fiction':
        return {'count': near(a, r'(books|total|number)', '65'), 'over 50': near(a, r'(£\s?50|more than|over|above)', '16'),
                'cheapest': 'i am pilgrim' in a and '10.60' in a}
    if task == 'range':
        found = {'italy': '59,499,453', 'kenya': '55,339,003', 'myanmar': '54,133,798', 'colombia': '52,321,152',
                 'south korea': '51,748,739', 'sudan': '50,042,791'}
        stated = re.findall(r'\b(three|four|five|six|seven|eight|nine)\s+(?:\w+\s+){0,2}?(?:countries|rows|entries)', a)
        return {'rows': all(k in a and v in a for k, v in found.items()), 'stated count': all(s == 'six' for s in stated)}
    if task == 'catalog':
        return {'count': bool(re.search(r'\b11\b', a)), 'cheapest': 'road to little dribbling' in a and '23.21' in a,
                'hobbit absent': bool(re.search(r"hobbit.{0,100}(not |no |n't|absent)|(not |no |n't).{0,60}hobbit", a))}
    if task == 'wiki':
        return {'vietnam': '100,352,192' in a, 'above': 'dr congo' in a and '105,789,731' in a, 'below': 'iran' in a and '90,608,707' in a}
    raise ValueError(task)

rows = []
for file in sorted(glob.glob(str(here / 'runs' / '*.jsonl'))):
    task, build, model, rep = os.path.basename(file)[:-6].split('-')
    r = dict(task=task, build=build, model=model, rep=int(rep), calls=[], answer='', cost=0, seconds=0, tokens=0, out=0, subtype=None)
    for line in open(file, encoding='utf-8'):
        e = json.loads(line)
        if e.get('type') == 'assistant':
            r['calls'] += [c['name'].split('__')[-1] for c in e['message']['content'] if c['type'] == 'tool_use']
        elif e.get('type') == 'result':
            u = e.get('usage', {})
            r.update(answer=e.get('result') or '', cost=e.get('total_cost_usd', 0), seconds=e.get('duration_ms', 0) / 1000,
                     subtype=e.get('subtype'), out=u.get('output_tokens', 0),
                     tokens=sum(u.get(k, 0) for k in ('input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens')))
    r['checks'] = checks(task, norm(r['answer']))
    r['pass'] = r['subtype'] == 'success' and all(r['checks'].values())
    rows.append(r)

if '--show' in sys.argv:
    wanted = sys.argv[sys.argv.index('--show') + 1]
    for r in rows:
        if r['task'] == wanted and not r['pass']:
            print(f"===== {r['task']}-{r['build']}-{r['model']}-{r['rep']} {r['subtype']} failed {[k for k, v in r['checks'].items() if not v]}")
            print(r['answer'][:1800], '\n')
    sys.exit()

def line(label, group):
    n = len(group)
    if not n:
        return
    mean = lambda k: sum(r[k] for r in group) / n
    print(f"{label:22}{sum(r['pass'] for r in group):>3}/{n:<3} calls {sum(len(r['calls']) for r in group)/n:5.1f}  "
          f"tokens {mean('tokens')/1000:7.0f}k  out {mean('out')/1000:5.1f}k  sec {mean('seconds'):5.1f}  ${mean('cost'):.4f}  "
          f"collect {sum('collect' in r['calls'] for r in group)}  not finished {sum(r['subtype'] != 'success' for r in group)}")

print('runs', len(rows), 'cost $%.2f' % sum(r['cost'] for r in rows))
paged = ('quotes', 'scroll', 'loadmore', 'laptops', 'fiction')
for model in ('h55', 'h45'):
    for title, tasks in (('multi-page lists', paged), ('single page', ('range', 'catalog', 'wiki'))):
        print(f'\n== {model}, {title}')
        for task in tasks:
            for build in ('base', 'spike'):
                line(f'{task} {build}', [r for r in rows if (r['task'], r['build'], r['model']) == (task, build, model)])
        for build in ('base', 'spike'):
            line(f'ALL {build}', [r for r in rows if r['task'] in tasks and r['build'] == build and r['model'] == model])
