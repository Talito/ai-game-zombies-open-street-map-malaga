#!/usr/bin/env python3
"""Bus stops and bus routes for the game: writes transport.json.

    python3 -I tools/world/transport.py <folder>

The folder holds four files, downloaded by hand:
  lp.csv      EMT lines and stops, https://datosabiertos.malaga.eu/recursos/transporte/EMT/EMTLineasYParadas/lineasyparadas.csv
  shapes.csv  EMT route shapes, https://datosabiertos.malaga.eu/recursos/transporte/EMT/lineasYHorarios/shapes.csv
  trips.csv   which shape each line drives, same folder as shapes.csv
  osm.json    Overpass: highway=bus_stop (only used for which stops have a shelter) and amenity=bicycle_parking around the map
  bici.geojson  the city's bike racks, https://datosabiertos.malaga.eu/recursos/transporte/trafico/da_aparcamientosBici-4326.geojson

Stops: [name, code, x, z, yaw towards the road, shelter, lines]
Racks: [x, z, yaw across the row, places 0.62 m apart, how many of them hold an electric scooter]. The racks are real; that scooters stand there is made up.
Routes: n line number, to [[metres along the route, destination shown from there]], p x,z pairs (one every 2 m or so, thinned), s [[metres, index of the stop]]
"""
import collections, csv, json, math, os, sys

D = sys.argv[1]
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
W = json.load(open(ROOT + '/world.json'))
PORT = json.load(open(ROOT + '/port.json'))
(LAT0, LON0), (KX, KZ), (HX, HZ) = W['meta']['origin'], W['meta']['k'], W['meta']['half']
xz = lambda la, lo: ((float(lo) - LON0) * KX, (LAT0 - float(la)) * KZ)
rows = lambda f: csv.DictReader(open(f'{D}/{f}', encoding='utf-8-sig'))
# the lines that drive in the game, and the shapes that make up each run through the map
RUNS = [('11', ['0']), ('11', ['1']), ('34', ['0']), ('34', ['1']), ('14', ['1', '0'])]
BUS_W = 2.55

roads = []
for r in W['r']:
    if r['w'] > 0:
        p = r['p']
        for i in range(0, len(p) - 3, 2):
            ex, ez = p[i + 2] - p[i], p[i + 3] - p[i + 1]
            L = math.hypot(ex, ez)
            if L > .1:
                roads.append((p[i], p[i + 1], ex / L, ez / L, L, r['w']))
polys = []
for k in W['tiles']:
    if not os.path.exists(f'{ROOT}/tiles/t{k}.json'):
        continue
    for b in json.load(open(f'{ROOT}/tiles/t{k}.json'))['b']:
        q = list(zip(b[3::2], b[4::2]))
        polys.append((min(a[0] for a in q), max(a[0] for a in q), min(a[1] for a in q), max(a[1] for a in q), q))


def near(x, z):
    """every road within 40 m: distance to its middle, point on it, direction, width"""
    out = []
    for ax, az, ux, uz, L, w in roads:
        if abs(ax - x) > L + 40 or abs(az - z) > L + 40:
            continue
        t = max(0, min(L, (x - ax) * ux + (z - az) * uz))
        px, pz = ax + ux * t, az + uz * t
        out.append((math.hypot(x - px, z - pz), px, pz, ux, uz, w))
    return sorted(out)


def inside(x, z):
    for x0, x1, z0, z1, q in polys:
        if x0 <= x <= x1 and z0 <= z <= z1:
            c, j = False, len(q) - 1
            for i in range(len(q)):
                (xi, zi), (xj, zj) = q[i], q[j]
                if (zi > z) != (zj > z) and x < (xj - xi) * (z - zi) / (zj - zi) + xi:
                    c = not c
                j = i
            if c:
                return True
    return False


kerb = lambda x, z: min((n[0] - n[5] / 2 for n in near(x, z)), default=99)   # metres to the nearest kerb; negative on the road

# ---- routes: the published shape, moved onto the game's road and into its right-hand lane ----
S = collections.defaultdict(list)
for r in rows('shapes.csv'):
    S[r['shape_id']].append((int(r['shape_pt_sequence']), *xz(r['shape_pt_lat'], r['shape_pt_lon'])))
T = collections.defaultdict(collections.Counter)
for r in rows('trips.csv'):
    T[r['route_id'], r['direction_id']][r['shape_id']] += 1
LP = collections.defaultdict(list)
heads = {}
info = {}
served = collections.defaultdict(set)
for r in rows('lp.csv'):
    if not r['lon']:
        continue
    L = r['userCodLinea']
    d = '0' if r['sentido'] == '1' else '1'
    x, z = xz(r['lat'], r['lon'])
    LP[L, d].append((float(r['orden']), r['codParada']))
    heads[L, '0'], heads[L, '1'] = r['cabeceraVuelta'], r['cabeceraIda']
    if abs(x) < HX - 12 and abs(z) < HZ - 12:
        info[r['codParada']] = (r['nombreParada'], x, z)
        served[r['codParada']].add(L)


def resample(p, step):
    out, rest = [p[0]], step
    for a, b in zip(p, p[1:]):
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        t = rest
        while t <= L:
            out.append((a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L))
            t += step
        rest = t - L
    return out


def smooth(p, k):
    n = len(p)
    return [tuple(sum(p[j][c] for j in range(i - m, i + m + 1)) / (2 * m + 1) for c in (0, 1)) for i in range(n) for m in [min(k, i, n - 1 - i)]]


def lane(p):
    q = resample(p, 2)
    out = []
    for i, (x, z) in enumerate(q):
        a, b = q[max(0, i - 2)], q[min(len(q) - 1, i + 2)]
        L = math.hypot(b[0] - a[0], b[1] - a[1]) or 1
        ux, uz = (b[0] - a[0]) / L, (b[1] - a[1]) / L
        best, bs = None, 14
        for d, px, pz, rx, rz, w in near(x, z):
            c = rx * ux + rz * uz
            if abs(c) < .8:
                continue
            s = d + (0 if c > 0 else 4)   # one-way streets are drawn in their direction of travel
            if s < bs:
                best, bs = (px, pz, w, rx if c > 0 else -rx, rz if c > 0 else -rz), s
        if best:
            px, pz, w, rx, rz = best
            o = max(0, w / 2 - BUS_W / 2 - .35)
            out.append((px - rz * o, pz + rx * o))
        else:
            out.append(None)
    # where no road matches (a crossing, a change of carriageway) the line runs straight from one match to the next
    known = [i for i, v in enumerate(out) if v]
    for a, b in zip(known, known[1:]):
        for i in range(a + 1, b):
            t = (i - a) / (b - a)
            out[i] = (out[a][0] + (out[b][0] - out[a][0]) * t, out[a][1] + (out[b][1] - out[a][1]) * t)
    return resample(smooth(smooth(out[known[0]:known[-1] + 1], 5), 4), 2)


def thin(p, tol=.06):
    keep = {0, len(p) - 1}
    st = [(0, len(p) - 1)]
    while st:
        a, b = st.pop()
        (x0, z0), (x1, z1) = p[a], p[b]
        L = math.hypot(x1 - x0, z1 - z0) or 1e-9
        m, mi = 0, 0
        for i in range(a + 1, b):
            d = abs((p[i][0] - x0) * (z1 - z0) - (p[i][1] - z0) * (x1 - x0)) / L
            if L < .01:
                d = math.hypot(p[i][0] - x0, p[i][1] - z0)
            if d > m:
                m, mi = d, i
        if m > tol:
            keep.add(mi)
            st += [(a, mi), (mi, b)]
    return [p[i] for i in sorted(keep)]


def along(p):
    s = [0]
    for a, b in zip(p, p[1:]):
        s.append(s[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    return s


runs, want = [], {}
for line, dirs in RUNS:
    raw, codes, turn = [], [], None
    for d in dirs:
        sh = sorted(S[T[line, d].most_common(1)[0][0]])
        if raw:
            turn = raw[-1]
        raw += [q[1:] for q in sh]
        codes += [(d, c) for _, c in sorted(LP[line, d])]
    best, cur = [], []   # the longest stretch without leaving the map
    for q in resample(raw, 2):
        cur = cur + [q] if abs(q[0]) < HX - 9 and abs(q[1]) < HZ - 9 else []
        best = max(best, cur, key=len)
    p = lane(best)
    s = along(p)
    stops, last = [], 15
    for d, c in codes:
        if c not in info:
            continue
        _, x, z = info[c]
        b = min((math.hypot(q[0] - x, q[1] - z), s[i]) for i, q in enumerate(p) if s[i] > last)
        if b[0] > 25 or b[1] > s[-1] - 15:
            print('  left out on', line, info[c][0], [round(v) for v in b])
            continue
        last = b[1] + 20
        i = s.index(b[1])
        want[c] = (p[i], p[min(len(p) - 1, i + 3)])
        stops.append([b[1], c])
    to = [[0, heads[line, dirs[0]]]]
    if turn:
        to.append([round(min((math.hypot(q[0] - turn[0], q[1] - turn[1]), s[i]) for i, q in enumerate(p))[1]), heads[line, dirs[1]]])
    runs.append({'n': line, 'to': to, 'p': p, 's': stops})
    print(line, to, round(s[-1]), 'm', len(stops), 'stops')

# ---- stops: on the kerb, beside the road they serve ----
osm = {e['tags'].get('ref'): e['tags'].get('shelter') for e in json.load(open(D + '/osm.json'))['elements'] if e.get('tags', {}).get('highway') == 'bus_stop'}
trees = [(t[0], t[1]) for t in PORT['trees']]
out, idx = [], {}
for c, (name, x, z) in sorted(info.items(), key=lambda a: a[1][1]):
    if c in want:   # on a route: the right-hand side of the bus
        (ax, az), (bx, bz) = want[c]
        L = math.hypot(bx - ax, bz - az)
        ux, uz = (bx - ax) / L, (bz - az) / L
    else:           # otherwise the side of the road the stop is mapped on
        n = near(x, z)[0]
        ax, az, ux, uz = n[1], n[2], n[3], n[4]
        if (x - ax) * -uz + (z - az) * ux < 0:
            ux, uz = -ux, -uz
    px, pz = -uz, ux
    ok = None
    for slide in (0, 2, -2, 4, -4, 6, -6, 9, -9, 12, -12):
        sx, sz = ax + ux * slide, az + uz * slide
        o = 1
        while o < 16 and kerb(sx + px * o, sz + pz * o) < 1.35:
            o += .1
        qx, qz = sx + px * o, sz + pz * o
        if o >= 16 or inside(qx, qz) or abs(qx) > HX - 6:
            continue
        room = all(not inside(qx + px * f + ux * e, qz + pz * f + uz * e) for f in (.6, 1.7) for e in (-2.2, 0, 2.2)) and all(kerb(qx + ux * e, qz + uz * e) > .7 for e in (-2.2, 2.2))
        clear = all(math.hypot(t[0] - qx, t[1] - qz) > 3 for t in trees) and all(math.hypot(q[2] - qx, q[3] - qz) > 6 for q in out)
        sc = (room, clear)
        if ok is None or sc > ok[0]:
            ok = (sc, qx, qz)
        if room and clear:
            break
    if not ok:
        print('  no room for', name, c)
        continue
    (room, clear), qx, qz = ok
    shelter = int(room and osm.get(c) != 'no' and (osm.get(c) == 'yes' or c not in osm))
    idx[c] = len(out)
    out.append([name, int(c), round(qx, 2), round(qz, 2), round(math.atan2(-px, -pz), 3), shelter,
                sorted(served[c], key=lambda v: (not v.isdigit(), int(v) if v.isdigit() else 0, v))])
for r in runs:
    r['s'] = [[round(s, 1), idx[c]] for s, c in r['s'] if c in idx]
    r['p'] = [round(v, 2) for q in thin(r['p']) for v in q]

# ---- bike racks: both lists, without duplicates, moved off the road and out of whatever stands there ----
raw = []
for f in json.load(open(D + '/bici.geojson'))['features']:
    lo, la = f['geometry']['coordinates'][:2]
    raw.append((*xz(la, lo), f['properties'].get('NROPLAZAS')))
for e in json.load(open(D + '/osm.json'))['elements']:
    if e.get('tags', {}).get('amenity') == 'bicycle_parking':
        c = e.get('center') or e
        if 'lat' in c:
            raw.append((*xz(c['lat'], c['lon']), e['tags'].get('capacity')))
inp = lambda a, x, z: sum(((a[i + 1] > z) != (a[i - 1] > z)) and x < (a[i - 2] - a[i]) * (z - a[i + 1]) / (a[i - 1] - a[i + 1]) + a[i] for i in range(0, len(a), 2)) % 2 == 1
solid = trees + [(b[0], b[1]) for b in PORT['benches']] + [(s[0], s[1]) for s in PORT['statues']] + [(b[0], b[1]) for b in PORT['kiosks']] + [(b[0], b[1]) for b in PORT['bins']]
racks = []
for x, z, cap in raw:
    if abs(x) > HX - 12 or abs(z) > HZ - 12 or any(math.hypot(r[0] - x, r[1] - z) < 9 for r in racks):
        continue
    cap = int(cap) if str(cap or '').isdigit() else 6
    h = abs(math.sin(x * 12.9898 + z * 78.233)) * 43758.5453 % 1
    n = max(3, min(8, cap))
    near_ = near(x, z)
    ux, uz = (near_[0][3], near_[0][4]) if near_ else (1, 0)
    done = None
    for ring in [0, 1, 2, 3, 4, 5, 6, 8]:
        for a in range(8 if ring else 1):
            qx, qz = x + math.cos(a * .785) * ring, z + math.sin(a * .785) * ring
            for m in (n, 3):
                w = m * .31
                pts = [(qx + ux * e - uz * f, qz + uz * e + ux * f) for e in (-w, 0, w) for f in (-.9, 0, .9)]
                if all(kerb(*q) > .5 and not inside(*q) and not any(inp(s, *q) for s in W['sea'] + W['w']) for q in pts) \
                        and all(abs((t[0] - qx) * ux + (t[1] - qz) * uz) > w + .6 or abs((t[1] - qz) * ux - (t[0] - qx) * uz) > 1.3 for t in solid) \
                        and all(math.hypot(s[2] - qx, s[3] - qz) > 3.2 + w for s in out):
                    done = (qx, qz, m)
                    break
            if done:
                break
        if done:
            break
    if done:
        qx, qz, m = done   # the row runs along the street; the yaw points across it
        racks.append([round(qx, 2), round(qz, 2), round(math.atan2(-uz, ux), 3), m, min(m, 1 + int(h * 4))])
print(len(raw), 'racks listed,', len(racks), 'placed,', sum(r[4] for r in racks), 'scooters')
json.dump({'stops': out, 'runs': runs, 'racks': racks}, open(ROOT + '/transport.json', 'w'), separators=(',', ':'), ensure_ascii=False)
print(len(out), 'stops,', sum(s[5] for s in out), 'with a shelter,', os.path.getsize(ROOT + '/transport.json'), 'bytes')
# a bus 12 m long on each route: does any corner go into a building?
for r in runs:
    p = resample(list(zip(r['p'][::2], r['p'][1::2])), 1)
    bad = set()
    off = 0
    for i in range(6, len(p)):
        (x0, z0), (x1, z1) = p[i - 6], p[i]
        L = math.hypot(x1 - x0, z1 - z0)
        ux, uz = (x1 - x0) / L, (z1 - z0) / L
        off = max(off, kerb((x0 + x1) / 2, (z0 + z1) / 2)) if i % 4 == 0 else off
        for f in (-3.3, 0, 3, 6, 8.7):
            for o in (-1.28, 1.28):
                if i % 2 == 0 and inside(x0 + ux * f - uz * o, z0 + uz * f + ux * o):
                    bad.add(i)
    print(r['n'], r['to'][0][1], 'corners in a building at', sorted(bad)[:12], '; furthest from the road', round(off, 1))
