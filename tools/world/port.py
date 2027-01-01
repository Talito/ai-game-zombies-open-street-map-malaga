"""Turns OpenStreetMap data for the port, Plaza de la Marina and the Parque into port.json.

  python3 tools/world/port.py [folder for the downloaded extract]

Everything keeps its real position. Coordinates are metres in the game's system (see world.json meta), one decimal.
Map data (c) OpenStreetMap contributors, ODbL 1.0.
"""
import json, math, os, re, sys, urllib.parse, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, '..', '..')
W = json.load(open(os.path.join(ROOT, 'world.json'))); LA0, LO0 = W['meta']['origin']; KX, KY = W['meta']['k']; HX, HZ = W['meta']['half']
BOX = (36.7124, -4.4228, 36.7207, -4.4100)
Q = '[out:json][timeout:100];(nwr(%s,%s,%s,%s)[~"^(tourism|historic|amenity|leisure|man_made|building|building:part|natural|barrier|artwork_type|shop|memorial)$"~"."];);out tags geom;' % BOX
cache = os.path.join(sys.argv[1], 'port2.json') if len(sys.argv) > 1 else None
if cache and os.path.exists(cache): raw = json.load(open(cache))
else:
    raw = json.load(urllib.request.urlopen(urllib.request.Request('https://overpass-api.de/api/interpreter', urllib.parse.urlencode({'data': Q}).encode(), {'User-Agent': 'map-extract'}), timeout=180))
    if cache: json.dump(raw, open(cache, 'w'))
E = raw['elements']
xy = lambda p: (round((p['lon'] - LO0) * KX, 1), round(-(p['lat'] - LA0) * KY, 1))
def ring(x):
    if 'geometry' in x: g = [xy(p) for p in x['geometry'] if p]
    else: g = [xy(p) for m in x.get('members', []) if m.get('role') != 'inner' for p in m.get('geometry', []) if p]
    return g
def centre(x):
    if 'lat' in x: return xy(x)
    g = ring(x); return (round(sum(a for a, _ in g) / len(g), 1), round(sum(b for _, b in g) / len(g), 1)) if g else None
def inside(p, g):
    c = False; j = len(g) - 1
    for i in range(len(g)):
        (xi, zi), (xj, zj) = g[i], g[j]
        if (zi > p[1]) != (zj > p[1]) and p[0] < (xj - xi) * (p[1] - zi) / (zj - zi) + xi: c = not c
        j = i
    return c
pairs = lambda a: list(zip(a[::2], a[1::2]))
SEA = [pairs(a) for a in W['sea']]; B = {}
for f in sorted(os.listdir(os.path.join(ROOT, 'tiles'))):
    for b in json.load(open(os.path.join(ROOT, 'tiles', f)))['b']: B[(b[0], b[3], b[4])] = pairs(b[3:])
BL = [(g, min(p[0] for p in g), max(p[0] for p in g), min(p[1] for p in g), max(p[1] for p in g)) for g in B.values()]
blocked = lambda p: any(a <= p[0] <= b and c <= p[1] <= d and inside(p, g) for g, a, b, c, d in BL)
ROADS = [(r['p'][i], r['p'][i + 1], r['p'][i + 2], r['p'][i + 3], r['w']) for r in W['r'] if r['w'] > 0 for i in range(0, len(r['p']) - 3, 2)]
def on_road(p, m=0):
    for ax, az, bx, bz, w in ROADS:
        ex, ez = bx - ax, bz - az; l = ex * ex + ez * ez; t = max(0, min(1, ((p[0] - ax) * ex + (p[1] - az) * ez) / l)) if l else 0
        if math.hypot(p[0] - ax - ex * t, p[1] - az - ez * t) < w / 2 + m: return True
    return False
PATHS = [(r['p'][i], r['p'][i + 1], r['p'][i + 2], r['p'][i + 3]) for r in W['r'] for i in range(0, len(r['p']) - 3, 2)]
def facing(p):   # a bench looks at the nearest path
    best = (1e9, 0)
    for ax, az, bx, bz in PATHS:
        ex, ez = bx - ax, bz - az; l = ex * ex + ez * ez; t = max(0, min(1, ((p[0] - ax) * ex + (p[1] - az) * ez) / l)) if l else 0
        dx, dz = ax + ex * t - p[0], az + ez * t - p[1]; best = min(best, (dx * dx + dz * dz, round(math.atan2(dx, dz), 2)))
    return best[1]
def near_path(a, b, m): return any(min(math.hypot((a[0] + b[0]) / 2 - x, (a[1] + b[1]) / 2 - z) for x, z in ((ax, az), (bx, bz), ((ax + bx) / 2, (az + bz) / 2))) < m for ax, az, bx, bz in PATHS)
ok = lambda p, m=0: p and abs(p[0]) < HX - 2 and abs(p[1]) < HZ - 2 and not blocked(p) and not any(inside(p, s) for s in SEA) and not on_road(p, m)
flat = lambda g: [v for p in g for v in p]
out = {k: [] for k in ('trees', 'benches', 'statues', 'fountains', 'gardens', 'lines', 'pavilions', 'kiosks', 'shops', 'bins', 'taps', 'play', 'bollards')}
drop = dict(trees=0, benches=0)
for x in E:
    t = x['tags']
    if t.get('natural') == 'tree':
        p = centre(x)
        if not ok(p, .2): drop['trees'] += 1; continue
        k = 1 if t.get('taxon') == 'Arecaceae' else 2 if 'Ficus' in t.get('genus', '') + t.get('species', '') else 0
        out['trees'].append([*p, k])
    elif t.get('natural') == 'tree_row':
        g = ring(x)
        for (ax, az), (bx, bz) in zip(g, g[1:]):
            n = max(1, round(math.hypot(bx - ax, bz - az) / 7))
            for i in range(n + 1):
                p = (round(ax + (bx - ax) * i / n, 1), round(az + (bz - az) * i / n, 1))
                if ok(p, .2) and all(math.hypot(p[0] - q[0], p[1] - q[1]) > 3 for q in out['trees']): out['trees'].append([*p, 0])
    if t.get('amenity') == 'bench' and not t.get('artwork_type'):
        p = centre(x)
        if not ok(p): drop['benches'] += 1; continue
        yaw = None
        if 'geometry' in x and len(x['geometry']) == 2: (ax, az), (bx, bz) = ring(x); yaw = round(math.atan2(-(bz - az), bx - ax), 2)
        if t.get('direction', '').replace('.', '').isdigit(): yaw = round(math.pi - math.radians(float(t['direction'])), 2)
        if yaw is None: yaw = facing(p)
        out['benches'].append([*p, yaw, 1 if t.get('backrest') == 'yes' else 0, 1 if t.get('material') in ('concrete', 'stone') else 0])
POSE = {'Cenachero': 'cenachero', 'Hans Christian': 'andersen', 'Marqués de Larios': 'column', 'Salvador Rueda': 'column', 'José de Gálvez': 'bell', 'Lungo': 'manta', 'Cubípodo': 'cube', 'Faeneras': 'stele', 'Neptuno': 'figure', 'Venus': 'figure', 'Fiestero': 'figure', 'Platero': 'donkey', 'Bucle': 'loop'}
for x in E:
    t = x['tags']; kind = t.get('artwork_type') or t.get('memorial') or ('memorial' if t.get('historic') == 'memorial' and t.get('name') else None)
    if not kind or kind in ('mural', 'street_art', 'tilework', 'plaque', 'graffiti', 'mosaic') or not (t.get('tourism') == 'artwork' or t.get('historic') in ('memorial', 'monument')): continue
    p = centre(x); name = t.get('name', '')
    if not ok(p): continue
    pose = next((v for k, v in POSE.items() if k in name), {'bust': 'bust', 'obelisk': 'obelisk', 'stele': 'stele', 'fountain': 'basin', 'statue': 'figure', 'stone': 'stele'}.get(kind, 'abstract'))
    m = t.get('material', ''); out['statues'].append([*p, pose, name, 1 if 'bronze' in m else 2 if 'steel' in m or 'metal' in m else 0])
for x in E:
    t = x['tags']; p = centre(x)
    if t.get('amenity') == 'fountain' and p and not blocked(p):
        g = ring(x) if 'geometry' in x or 'members' in x else []
        r = round(max(math.hypot(a - p[0], b - p[1]) for a, b in g), 1) if g else 1.5
        out['fountains'].append([*p, r, flat(g) if len(g) > 3 and r > 2 else []])
    if t.get('leisure') == 'garden' and not blocked(p or (0, 0)):
        g = ring(x)
        if len(g) > 3: out['gardens'].append([t.get('name', ''), flat(g[:-1])])
    if t.get('barrier') in ('hedge', 'fence', 'wall') and len(ring(x)) > 1: out['lines'].append([t['barrier'], flat(ring(x))])
    if t.get('building') == 'kiosk' and p: out['kiosks'].append([*p, t.get('name', '')])
    if t.get('amenity') == 'waste_basket' and ok(p): out['bins'].append([*p])
    if t.get('amenity') == 'drinking_water' and ok(p): out['taps'].append([*p])
    if t.get('leisure') == 'playground' and p and not blocked(p): out['play'].append([*p])
# the shop fronts of Muelle Uno: how far along the quay, how far from its edge
A, Bq = (202, 149), (-11, 572); L = math.hypot(Bq[0] - A[0], Bq[1] - A[1]); u = ((Bq[0] - A[0]) / L, (Bq[1] - A[1]) / L); n = (u[1], -u[0])
for x in E:
    t = x['tags']; kind = t.get('shop') or t.get('amenity')
    if 'name' not in t or 'lat' not in x or not (t.get('shop') or kind in ('restaurant', 'cafe', 'bar', 'fast_food', 'ice_cream', 'pub')): continue
    p = xy(x); s = (p[0] - A[0]) * u[0] + (p[1] - A[1]) * u[1]; d = (p[0] - A[0]) * n[0] + (p[1] - A[1]) * n[1]
    if -60 < s < 380 and 5 < d < 60: out['shops'].append([t['name'], *p, 1 if kind in ('restaurant', 'bar', 'pub', 'cafe', 'fast_food', 'ice_cream') else 0, round(s, 1)])
out['shops'].sort(key=lambda q: q[4])
def way(i): return next(x for x in E if x['type'] == 'way' and x['id'] == i)
out['retail'] = flat(ring(way(183253606))[:-1]); out['cube'] = flat(ring(way(581332790))[:-1]); out['museum'] = flat(ring(way(581332756))[:-1]); out['palmeral'] = flat(ring(next(x for x in E if x['tags'].get('name') == 'Palmeral de las Sorpresas' and x['tags'].get('leisure') == 'park')))
for i, lv, name in ((193590625, 3, 'Terminal de Cruceros El Palmeral'), (193590626, 3, 'Centro de Ciberseguridad de Andalucía'), (193590624, 3, 'Muelle Dos'), (193590633, 1, 'Kaleido'), (193590634, 1, 'Gutiérrez Puerto')): out['pavilions'].append([name, lv, flat(ring(way(i))[:-1])])
out['decks'] = [flat(ring(way(i))[:-1]) for i in (1217477806, 1217477807)]
# the game's own version of these buildings gives way to the modelled one: number (last three digits of the map id) and centre
out['hide'] = [[i % 1000, *centre(way(i))] for i in (183253606, 581332790, 193590625, 193590626, 193590624, 193590633, 193590634)]
out['src'] = 'OpenStreetMap contributors (ODbL 1.0)'
json.dump(out, open(os.path.join(ROOT, 'port.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
print({k: len(v) for k, v in out.items()}, drop, os.path.getsize(os.path.join(ROOT, 'port.json')) // 1024, 'KB')
