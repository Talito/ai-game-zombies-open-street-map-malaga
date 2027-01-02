#!/usr/bin/env python3
"""The dry bed of the Guadalmedina and its bridges: writes river.json.

    python3 -I tools/world/river.py <folder>

The folder holds dem.asc (see height.py) and river_osm.json, the answer of https://overpass-api.de/api/interpreter to
    [out:json];(way(36.7115,-4.4285,36.7260,-4.4225)[waterway];way(36.7115,-4.4285,36.7260,-4.4225)[man_made=bridge];);out tags geom;

The river runs from north to south through the whole map, so everything is given per z: the west bank, the east bank and the bed, one value every 6 m
from z0. The banks are where the terrain model rises half way from the bed to the street; below bridges, which the model leaves half in, they are
drawn through from both sides. They keep clear of streets, houses and the underpass of Pasillo Guimbarda. The ramps are made up, because the
map shows none: they are kept from the river.json that is there, as [side, z of the landing, 1 if it goes down towards the south].
"""
import json, math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import height as T
W, ROOT = T.W, T.ROOT
Z0, STEP, N = -720, 6, 241
Z = [Z0 + STEP * i for i in range(N)]
O = json.load(open(sys.argv[1] + '/river_osm.json'))['elements']
xz = lambda e: [((q['lon'] - T.LON0) * T.KX, -(q['lat'] - T.LAT0) * T.KZ) for q in e['geometry']]
way = {e['id']: xz(e) for e in O if e.get('geometry')}
def cross(p, z):   # x of a line at a given z
    for (ax, az), (bx, bz) in zip(p, p[1:]):
        if min(az, bz) <= z <= max(az, bz) and az != bz: return ax + (bx - ax) * (z - az) / (bz - az)
mid = way[183857737]
wd, ed = way[1332127545], way[1332127546]
# name, both ends of the axis, half the width: from the outlines of the bridges
DECKS = [['Puente de la Aurora', -918.3, -301.6, -877, -304.7, 6.6], ['Puente de la Trinidad', -903.1, -137.9, -866.4, -160.4, 3.3], ['Puente de los Alemanes', -913.5, -45.4, -880.7, -25.7, 2.3],
         ['Puente de la Esperanza', -961.7, 129.7, -904.4, 129.7, 10.8], ['Puente de Tetuán', -973, 244.6, -894.5, 234.9, 20], ['Puente de la Misericordia', -961.2, 359, -919.7, 359, 5.8], ['Puente del Perchel', -963.8, 488.6, -915.6, 487.4, 3.2]]
under = lambda z: any(min(d[2], d[4]) - d[5] - 14 < z < max(d[2], d[4]) + d[5] + 14 for d in DECKS)
def fill(a):   # straight lines over what is missing
    k = [i for i, v in enumerate(a) if v is not None]; r = a[:]
    for i in range(len(a)):
        if a[i] is None:
            p = max([j for j in k if j < i], default=None); q = min([j for j in k if j > i], default=None)
            r[i] = a[q] if p is None else a[p] if q is None else a[p] + (a[q] - a[p]) * (i - p) / (q - p)
    return r
def smooth(a, n):
    for _ in range(n): a = [(a[max(0, i - 1)] + 2 * a[i] + a[min(N - 1, i + 1)]) / 4 for i in range(N)]
    return a
w, e, f = [None] * N, [None] * N, [None] * N
for i, z in enumerate(Z):
    if under(z): continue
    c = cross(mid, z); p = {x: T.dem(c + x, z) - T.QUAY for x in range(-46, 47)}
    low = sorted(p[x] for x in range(-14, 15))[5]; f[i] = low
    for s in (-1, 1):
        bank = sorted(p[s * x] for x in range(24, 47))[11]; t = low + (bank - low) * .5
        x = next((x for x in range(4, 46) if all(p[s * min(46, x + q)] > t for q in range(3))), None)
        if x is not None:
            if s < 0: w[i] = c - x
            else: e[i] = c + x
w, e, f = smooth(fill(w), 3), smooth(fill(e), 3), smooth(fill(f), 8)
for i in range(1, N): f[i] = min(f[i], f[i - 1] - .002)   # it runs downhill
# clear of streets that run beside it, of houses and of the underpass
keep = []
for r in W['r']:
    p = r['p']
    for k in range(0, len(p) - 3, 2): keep.append((p[k], p[k + 1], p[k + 2], p[k + 3], (r['w'] / 2 if r['w'] else 1.2) + .7))
for a, b in zip(G := [(-924.5, -336), (-922.4, -312.6), (-922, -307), (-909.8, -232.5), (-905.4, -163), (-905.9, -134.6)], G[1:]): keep.append((*a, *b, 5.2))
house = []
for t in sorted(os.listdir(ROOT + '/tiles')):
    for b in json.load(open(f'{ROOT}/tiles/{t}'))['b']: house += [(b[i], b[i + 1]) for i in range(3, len(b) - 1, 2)]
log = []
for i, z in enumerate(Z):
    c = cross(mid, z)
    for ax, az, bx, bz, m in keep:
        if not min(az, bz) - 3 <= z <= max(az, bz) + 3: continue
        if (ax - cross(mid, max(-874, min(1003, az)))) * (bx - cross(mid, max(-874, min(1003, bz)))) < 0: continue   # a bridge
        if max(ax, bx) < -1030 or min(ax, bx) > -790: continue
        x = ax + (bx - ax) * max(0, min(1, (z - az) / (bz - az))) if az != bz else (max(ax, bx) if ax < c else min(ax, bx))
        if x < c and x + m > w[i]: log.append((z, 'w', round(x + m - w[i], 1))); w[i] = x + m
        if x > c and x - m < e[i]: log.append((z, 'e', round(e[i] - x + m, 1))); e[i] = x - m
    for x, hz in house:
        if abs(hz - z) < 6:
            if x < c and w[i] < x + 2 and x > c - 40: log.append((z, 'house w', round(x + 2 - w[i], 1))); w[i] = x + 2
            if x > c and e[i] > x - 2 and x < c + 40: log.append((z, 'house e', round(e[i] + 2 - x, 1))); e[i] = x - 2
w = [max(w[max(0, i - 1):i + 2]) for i in range(N)]; e = [min(e[max(0, i - 1):i + 2]) for i in range(N)]
w = [max(a, b) for a, b in zip(w, smooth(w, 2))]; e = [min(a, b) for a, b in zip(e, smooth(e, 2))]
drain = lambda p: [[round(x, 1), round(z, 1)] for x, z in p]
if __name__ == '__main__':
    R = json.load(open(ROOT + '/river.json')) if os.path.exists(ROOT + '/river.json') else {}
    out = {'z0': Z0, 'step': STEP, 'w': [round(v, 1) for v in w], 'e': [round(v, 1) for v in e], 'f': [round(v, 2) for v in f], 'drains': [drain(wd), drain(ed)], 'decks': DECKS, 'ramps': R.get('ramps', [])}
    json.dump(out, open(ROOT + '/river.json', 'w'), ensure_ascii=False, separators=(',', ':'))
    print('moved for streets, houses:', log[:60])
    hb = __import__('array').array('h'); hb.frombytes(open(ROOT + '/height.bin', 'rb').read()); H = lambda x, z: hb[2 + round((z + 720) / 6) * 403 + round((x + 1206) / 6)] / 100
    for i in range(0, N, 6): print(Z[i], 'w %.1f e %.1f wide %.1f bed %.2f banks %.1f %.1f' % (w[i], e[i], e[i] - w[i], f[i], H(w[i] - 3, Z[i]), H(e[i] + 3, Z[i])), 'bridge' if under(Z[i]) else '')
