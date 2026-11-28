# Import FREE public pump.fun recordings (github.com/wahazzin/memecoin-trader releases) into our rec format.
# Output: pump3/rec_ext/<YYYY-MM-DDTHH>.jsonl.gz, lines [ts_ms, slot, [events]] like our recorder (mint/user kept as base58 strings).
# Bonding-curve trades only (venue != pumpswap) go to rec_ext; PumpSwap trades go to rec_ext_amm (for post-graduation research).
import json, gzip, os, sys, tarfile, tempfile, urllib.request, glob, collections
import pyarrow.parquet as pq
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'pump3', 'rec_ext'); OUTA = os.path.join(ROOT, 'pump3', 'rec_ext_amm')
os.makedirs(OUT, exist_ok=True); os.makedirs(OUTA, exist_ok=True)
API = 'https://api.github.com/repos/wahazzin/memecoin-trader/releases?per_page=100'
done_f = os.path.join(OUT, '_done.txt'); done = set(open(done_f).read().split()) if os.path.exists(done_f) else set()
rels = json.load(urllib.request.urlopen(urllib.request.Request(API, headers={'User-Agent': 'research'})))
hours = collections.defaultdict(list)
for r in rels:
    for a in r['assets']:
        if a['name'].startswith('rec_') and a['name'].endswith('.tar'):
            p = a['name'].split('_'); hours[p[1] + 'T' + p[2]].append(a['browser_download_url'])
todo = sorted(h for h in hours if h not in done)
print('hours available', len(hours), 'to import', len(todo), flush=True)
for h in todo:
    trades, creates, events, amm = {}, {}, [], {}
    with tempfile.TemporaryDirectory() as td:
        for i, url in enumerate(hours[h]):
            tp = os.path.join(td, f'{i}.tar')
            try:
                urllib.request.urlretrieve(url, tp)
                with tarfile.open(tp) as tf: tf.extractall(os.path.join(td, str(i)), filter='data')
            except Exception as e:
                print('fail', url, e, flush=True); continue
            os.remove(tp)
        for f in glob.glob(os.path.join(td, '**', 'trades_*.parquet'), recursive=True):
            for t in pq.read_table(f).to_pylist():
                k = (t['sig'], t['mint'], t['sol'], t['tok'], t['buy'])
                (amm if t.get('venue') == 'pumpswap' else trades)[k] = t
        for f in glob.glob(os.path.join(td, '**', 'creates_*.parquet'), recursive=True):
            for c in pq.read_table(f).to_pylist(): creates.setdefault(c['mint'], c)
        for f in glob.glob(os.path.join(td, '**', 'events_*.parquet'), recursive=True):
            for e in pq.read_table(f).to_pylist():
                if e['kind'] in ('complete', 'migration', 'migrated'): events.append(e)
    first_slot = {}
    for t in trades.values():
        if t['slot'] is not None: first_slot[t['mint']] = min(first_slot.get(t['mint'], 1 << 62), t['slot'])
    rows = []
    for m, c in creates.items():
        rows.append([int(c['ts']) * 1000, first_slot.get(m, 0), [{'k': 'c', 'name': c.get('name') or '', 'sym': c.get('symbol') or '', 'mint': m, 'user': c.get('creator') or ''}]])
    for t in trades.values():
        if t['vsol'] is None or t['vtok'] is None or t['slot'] is None: continue
        vS = round(t['vsol'] * 1e9); rows.append([int(t['ts']) * 1000, t['slot'], [{'k': 't', 'mint': t['mint'], 'sol': t['sol'], 'tk': round(t['tok'] * 1e6), 'buy': bool(t['buy']), 'user': t['user'], 'vSol': vS, 'vTok': round(t['vtok'] * 1e6), 'realSol': vS - 30_000_000_000}]])
    for e in events:
        rows.append([int(e['ts']) * 1000, 0, [{'k': 'done', 'mint': e['mint']}]])
    rows.sort(key=lambda r: (r[0], r[1] or 0, 0 if r[2][0]['k'] == 'c' else 1))
    with gzip.open(os.path.join(OUT, h + '.jsonl.gz'), 'wt') as g:
        for r in rows: g.write(json.dumps(r, separators=(',', ':')) + '\n')
    with gzip.open(os.path.join(OUTA, h + '.jsonl.gz'), 'wt') as g:
        for t in sorted(amm.values(), key=lambda t: (t['ts'], t['slot'] or 0)):
            g.write(json.dumps([int(t['ts']) * 1000, t['slot'], t['mint'], t['pool'], t['user'], bool(t['buy']), t['sol'], t['tok'], t['vsol'], t['vtok'], t['price']], separators=(',', ':')) + '\n')
    with open(done_f, 'a') as d: d.write(h + '\n')
    print(h, 'creates', len(creates), 'curve trades', len(trades), 'amm trades', len(amm), 'grads', len(events), flush=True)
