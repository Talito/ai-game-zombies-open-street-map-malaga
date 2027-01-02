#!/usr/bin/env python3
"""The Castillo de Gibralfaro: writes castles.json.

    python3 -I tools/world/castles.py <folder> [plan.svg]

The folder holds castle_osm.json, the answer of https://overpass-api.de/api/interpreter to
    [out:json];(way(36.7195,-4.4165,36.7265,-4.4055)[barrier];way(36.7195,-4.4165,36.7265,-4.4055)[building];way(36.7195,-4.4165,36.7265,-4.4055)[man_made];
    way(36.7195,-4.4165,36.7265,-4.4055)[highway];node(36.7195,-4.4165,36.7265,-4.4055)[natural=tree];);out tags geom;

Walls, towers, paths and stairs are where OpenStreetMap has them; wall heights are not mapped and come from photos (docs/reference/castles.md).
Heights are metres above the quays, like height.bin.

  walks   what you can walk on top of: {n name, w half the width, p [x,z,height]...}; the ring is the wall walk, the others are stairs up to it
  decks   towers and bastions with a flat top: {n, y, p [x,z]...}
  gates   ways through below a walk: [x, z, direction x, direction z, half the width, height]
  outer   the low wall in front, and the Coracha: {p [x,z]..., h height, t thickness, g [[x,z,half the width, arch]...]}
  paths   ways on the ground: [x,z]...; the game makes streets without a name of them
  hide    houses of the building data that are modelled here instead: [x,z] of their middle
"""
import array, heapq, json, math, os, sys
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
W = json.load(open(ROOT + '/world.json')); (LAT0, LON0), (KX, KZ) = W['meta']['origin'], W['meta']['k']
O = json.load(open(sys.argv[1] + '/castle_osm.json'))['elements']
xz = lambda q: ((q['lon'] - LON0) * KX, -(q['lat'] - LAT0) * KZ)
way = {e['id']: [xz(q) for q in e['geometry']] for e in O if e['type'] == 'way' and e.get('geometry')}
tag = {e['id']: e.get('tags', {}) for e in O if e['type'] == 'way'}
hb = array.array('h'); hb.frombytes(open(ROOT + '/height.bin', 'rb').read())
def H(x, z):
    a, b = (x + 1206) / 6, (z + 720) / 6; i, j = int(a), int(b); u, v = a - i, b - j; h = lambda i, j: hb[2 + j * 403 + i] / 100
    return h(i, j) * (1 - u) * (1 - v) + h(i + 1, j) * u * (1 - v) + h(i, j + 1) * (1 - u) * v + h(i + 1, j + 1) * u * v
r1 = lambda v: round(v, 1)
IN = (345, -478)   # somewhere in the middle of the courtyard

# ---- the ring: the footways on top of the wall, joined up. From the big tower north, west, south and back to it
RING = [(428.9, -510.6), (424.6, -526), (420.6, -540.6), (413.1, -542.9), (400, -544), (376.2, -541), (378, -525.2), (347.4, -505.5), (320.9, -495.3), (315.2, -493.1), (294.4, -504.4), (292.9, -502.5), (271.2, -512),
        (256.2, -476.6), (253.1, -468.8), (246.6, -452.4), (260.8, -446.2), (259.6, -442.4), (266.7, -439.9), (298.5, -428.6), (314.8, -426.2), (332.9, -430.9), (354.5, -428.6), (361.5, -429.6),
        (367.6, -441.2), (367, -445.9), (374.6, -453.4), (384.4, -459.4), (382.2, -464.9), (396.6, -483.2), (404.4, -492.8), (415.6, -495.6)]
def dens(p, d):
    o = []
    for (ax, az), (bx, bz) in zip(p, p[1:]):
        n = max(1, math.ceil(math.hypot(bx - ax, bz - az) / d)); o += [(ax + (bx - ax) * i / n, az + (bz - az) * i / n) for i in range(n)]
    return o + [p[-1]]
TOWER = 133.4   # top of the big tower, 48 steps above the courtyard
def profile(p):
    # 3.3 m above the ground just inside (and never less than 2.9 above the ground below it), no steeper than 30%, up to the big tower at both ends
    q = dens(p, 2); s = [0]
    for a, b in zip(q, q[1:]): s.append(s[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    y = []
    for x, z in q:
        l = math.hypot(IN[0] - x, IN[1] - z); y.append(max(H(x + (IN[0] - x) / l * 4, z + (IN[1] - z) / l * 4) + 3.3, H(x, z) + 2.9))
    for gx, gz in ((396.6, -483.2), (317.9, -493.9)):   # room for the ways through below it
        for i, (x, z) in enumerate(q):
            if math.hypot(x - gx, z - gz) < 5: y[i] = max(y[i], H(gx, gz) + 3.5)
    for _ in range(6): y = [(y[max(0, i - 1)] + 2 * y[i] + y[min(len(y) - 1, i + 1)]) / 4 for i in range(len(y))]
    y[0] = y[-1] = TOWER
    for _ in range(3):
        for i in range(1, len(y)): y[i] = max(y[i], y[i - 1] - .3 * (s[i] - s[i - 1]))
        for i in range(len(y) - 2, -1, -1): y[i] = max(y[i], y[i + 1] - .3 * (s[i + 1] - s[i]))
    return q, s, y
q, s, y = profile(RING)
def at(x, z):   # height of the ring at the nearest place
    i = min(range(len(q)), key=lambda i: (q[i][0] - x) ** 2 + (q[i][1] - z) ** 2); return y[i]
walks = [{'n': 'adarve', 'w': 1.55, 'p': [[r1(a), r1(b), round(h, 2)] for (a, b), h in zip(q, y) ]}]
walks[0]['p'] = [p for i, p in enumerate(walks[0]['p']) if i % 2 == 0 or i == len(q) - 1 or any(math.hypot(p[0] - a, p[1] - b) < .3 for a, b in RING)]
# ---- stairs from the courtyard, where the map has steps: foot, ..., top (on the ring)
def stair(n, pts, w=1.15):
    a, b = pts[-2], pts[-1]; l = math.hypot(b[0] - a[0], b[1] - a[1]); pts = pts[:-1] + [(b[0] - (b[0] - a[0]) * 2.4 / l, b[1] - (b[1] - a[1]) * 2.4 / l), b]
    top = at(*pts[-1]); foot = H(*pts[0]) + .05; L = [0]
    for a, b in zip(pts, pts[1:]): L.append(L[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    flat = 2.3   # the last bit lies on the wall
    walks.append({'n': n, 'w': w, 'p': [[*map(r1, p), round(foot + (top - foot) * min(1, l / (L[-1] - flat)), 2)] for p, l in zip(pts, L)], 'stair': 1})
    print(n, 'up', round(top - foot, 1), 'over', round(L[-1] - flat, 1))
stair('stairs by the old gate', [(330.5, -490.3), (326, -493), (322.9, -496.1)])
stair('north stairs', [(388.8, -516.2), (383, -521), (378.2, -525.8)])
stair('west stairs', [(262.3, -460.3), (259.5, -465.6), (254.2, -469.4)])
stair('south stairs', [(327.5, -441.5), (324.5, -435.5), (322.4, -428.2)])
stair('east stairs', [(390.6, -479.7), (387.2, -475.4), (383.6, -470.8)])
stair('stairs to the big tower', [(394.5, -497.3), (400.5, -497), (404.6, -493.4)])
# ---- Torre Albarrana: a round tower out on a spur
walks.append({'n': 'spur', 'w': 1.2, 'p': [[271.2, -512, round(at(271.2, -512), 2)], [249.5, -521, round(at(271.2, -512) - .6, 2)]]})
alb = way[193845448][:-1]
decks = [{'n': 'Torre Albarrana', 'y': round(at(271.2, -512) - .6, 2), 'p': [[r1(246 + 5.4 * math.cos(a * math.pi / 6)), r1(-521.6 + 5.4 * math.sin(a * math.pi / 6))] for a in range(12)], 'sentry': 0},
         {'n': 'Torre Mirador', 'y': TOWER, 'p': [[r1(x), r1(z)] for x, z in way[1226684793][:-1]]},
         {'n': 'north-east tower', 'y': round(at(421, -541), 2), 'p': [[418.4, -546.2], [429, -545.4], [428.4, -538.2], [418.2, -538.6]]},
         {'n': 'north-west tower', 'y': round(at(376.2, -541), 2), 'p': [[369.4, -546.4], [378.6, -547.2], [379.4, -539], [370.2, -539.2]]},
         {'n': 'west bastion', 'y': round(at(255, -474), 2), 'p': [[r1(252 + 6 * math.cos(a)), r1(-473.6 + 6 * math.sin(a))] for a in [1.2 + i * .5 for i in range(9)]]},
         {'n': 'south-west corner', 'y': round(at(246.6, -452.4), 2), 'p': [[241, -451.6], [246.4, -448.6], [250.2, -451.2], [249.4, -457.2], [243.8, -456.8]]},
         {'n': 'south bastion', 'y': round(at(361.5, -429.6), 2), 'p': [[353.6, -426.4], [355.6, -421.4], [373, -429.9], [368.2, -440.6], [364, -433.4]]}]
# ---- ways through below the wall walk: today's small gate by the big tower, and the old main gate in the north
gates = [[396.6, -483.2, *(round(v, 3) for v in (3.9 / 4.7, 2.7 / 4.7)), 1.3, 2.5], [317.9, -493.9, *(round(v, 3) for v in (.42, .907)), 1.5, 2.5]]
# ---- the low wall in front, moved out a little so that one can walk between the two
def out(p, d):
    o = []
    for i, (x, z) in enumerate(p):
        a, b = p[max(0, i - 1)], p[min(len(p) - 1, i + 1)]; l = math.hypot(b[0] - a[0], b[1] - a[1]) or 1; nx, nz = (b[1] - a[1]) / l, -(b[0] - a[0]) / l
        if (x + nx - IN[0]) ** 2 + (z + nz - IN[1]) ** 2 < (x - IN[0]) ** 2 + (z - IN[1]) ** 2: nx, nz = -nx, -nz
        o.append([r1(x + nx * d), r1(z + nz * d)])
    return o
A, B = way[1226684007], way[1226684017]
A = [p for p in A if not (253 < p[0] < 255.5 and p[1] < -522 or 267.5 < p[0] < 268.3)]   # without two small kinks, for room
# ---- the way to the west gate: along the footways of the map to the nearest street of the game
G = {}
for i, t in tag.items():
    if t.get('highway') in ('footway', 'path', 'steps', 'track', 'service', 'residential', 'pedestrian'):
        for a, b in zip(way[i], way[i][1:]):
            a, b = tuple(map(r1, a)), tuple(map(r1, b)); d = math.hypot(a[0] - b[0], a[1] - b[1]); G.setdefault(a, []).append((d, b)); G.setdefault(b, []).append((d, a))
n = W['g']['n']; N = [(n[i], n[i + 1]) for i in range(0, len(n), 2)]
def route(x, z):
    st = min(G, key=lambda p: math.hypot(p[0] - x, p[1] - z)); D, P, Q = {st: 0}, {}, [(0, st)]
    while Q:
        d, p = heapq.heappop(Q)
        if d > D[p]: continue
        near = min(N, key=lambda m: math.hypot(m[0] - p[0], m[1] - p[1]))
        if math.hypot(near[0] - p[0], near[1] - p[1]) < 4 and d > 5:
            o = [near, p]
            while p in P: p = P[p]; o.append(p)
            return o[::-1]
        for l, k in G.get(p, []):
            if d + l < D.get(k, 1e9): D[k] = d + l; P[k] = p; heapq.heappush(Q, (d + l, k))
west = route(238.7, -525.2); print('west path', west and (len(west), west[0], west[-1]))
# ---- paths inside, from the map; the big ones end where the stairs begin
ids = [193845466, 193845469, 193845472, 193845496, 193845501, 193845502, 193845506, 193845507, 193845508, 193845902, 1009171934, 1009171935, 193845490, 193845482, 193845462, 193845471, 1226684019, 1226684020, 1590128899, 280238572, 193845504]
paths = [[[r1(x), r1(z)] for x, z in way[i]] for i in ids]
paths += [[[323.5, -484.6], [326.2, -481.9], [330, -485.5], [336.6, -485.5]], [[326.2, -481.9], [322.9, -478.6]]]
# today's entrance: from the Camino de Gibralfaro through the gate in the low wall, round the foot of the big tower, along its south side and through the small gate
east = [(466, -522), (459.5, -513), (454, -506.2), (449.9, -504.8), (442.6, -503.4), (443.6, -497.5), (445.1, -490.2), (441, -486.8), (436.8, -486.3), (433.9, -488.2), (431.5, -491), (420, -491.2), (409, -491.3), (405.9, -490.4), (401.9, -484.6), (399.2, -481.5), (396.6, -483.2), (393.9, -485.1)]
# the old one: from the gate by Torre Albarrana between the two walls to the gate in the north
north = [(233.5, -525.6), (236.8, -524.4), (238.8, -524.9), (240.3, -527.4), (242.8, -529), (246, -529.4), (250.8, -527.2), (252.6, -525), (254.1, -522.4), (262, -519), (267.5, -516.5), (272.3, -515.2), (286, -509.6), (293.4, -507.2), (297.5, -506.6), (310.6, -499.9), (316.4, -497.1), (317.9, -493.9), (319.3, -490.9), (323.5, -484.6)]
low = lambda g, h, t, gaps: {'p': g, 'h': h, 't': t, 'g': gaps}
outer = [low(out(A, 1.6), 2.9, .9, [[236.8, -524.4, 1.6, 1]]), low(out(B, 1.6), 2.9, .9, [[450.7, -505.4, 1.9, 1]]),
         low([[r1(x), r1(z)] for x, z in way[403542644] if x > 92][:-1] + [[268, -434.6]], 3.2, 1, []), low([[r1(x), r1(z)] for x, z in way[403542997] if x > 73][::-1] and [[r1(x), r1(z)] for x, z in way[403542997] if 73 < x < 244], 3.2, 1, [])]
paths += [[[393.9, -485.1], [390, -484.2], [379.5, -470.8], [375.5, -463], [369.5, -458.8]], [[393.9, -485.1], [390, -490.5], [387.6, -500]], [[390, -490.5], [392.6, -496.9]]]
paths += [[[313.1, -443.9], [320, -443.5], [329.5, -443.5], [334, -452.9]]]
# nothing runs through a wall: what is left of each path outside them
def walled(x, z, m=.75):
    for g in gates:
        a, b = (x - g[0]) * g[2] + (z - g[1]) * g[3], (x - g[0]) * -g[3] + (z - g[1]) * g[2]
        if abs(a) < 3 and abs(b) < g[4]: return False
    for w in walks:
        for a, b in zip(w['p'], w['p'][1:]):
            ex, ez = b[0] - a[0], b[1] - a[1]; t = max(0, min(1, ((x - a[0]) * ex + (z - a[1]) * ez) / (ex * ex + ez * ez or 1)))
            if math.hypot(x - a[0] - ex * t, z - a[1] - ez * t) < w['w'] + m: return True
    return False
cut = []
for p in paths:
    c = []
    for x, z in dens([tuple(q) for q in p], 1.5) if any(walled(*q) for q in dens([tuple(q) for q in p], .5)) else [tuple(q) for q in p]:
        if walled(x, z):
            if len(c) > 2: cut.append(c)
            c = []
        else: c.append([r1(x), r1(z)])
    if len(c) > 1: cut.append(c)
paths = cut + [[[*map(r1, p)] for p in k] for k in (east, north)] + [[[*map(r1, p)] for p in [(233.5, -525.6)] + west]]
outer[0]['p'].insert(0, outer[1]['p'][-1])
# ---- points to walk by: [x, z, level], level 0 the ground, else 1 + index in walks + decks
nodes, links, ix = [], set(), {}
def node(x, z, k=0):
    key = (round(x / 1.5), round(z / 1.5), k)
    for a in (-1, 0, 1):
        for b in (-1, 0, 1):
            j = ix.get((key[0] + a, key[1] + b, k))
            if j is not None and math.hypot(nodes[j][0] - x, nodes[j][1] - z) < 1.6: return j
    nodes.append([r1(x), r1(z), k]); ix[key] = len(nodes) - 1; return len(nodes) - 1
def chain(p, k=0, d=9):
    o = [node(x, z, k) for x, z in dens([(a[0], a[1]) for a in p], d)]
    for a, b in zip(o, o[1:]):
        if a != b: links.add((min(a, b), max(a, b)))
    return o
for p in paths: chain(p)
def nearest(i, k, n=1, far=14):
    c = sorted((math.hypot(nodes[j][0] - nodes[i][0], nodes[j][1] - nodes[i][1]), j) for j in range(len(nodes)) if nodes[j][2] == k and j != i)
    for d, j in c[:n]:
        if d < far: links.add((min(i, j), max(i, j)))
for k, w in enumerate(walks):
    o = chain(w['p'] if w.get('stair') else [p for i, p in enumerate(w['p']) if 1], k + 1, 7)
    if w.get('stair'): nearest(o[0], 0, 2); nearest(o[-1], 1)
    if w['n'] == 'spur': nearest(o[0], 1)
for k, d in enumerate(decks):
    c = [sum(p[i] for p in d['p']) / len(d['p']) for i in (0, 1)]; i = node(*c, len(walks) + k + 1)
    for l in (1, 1 + next(j for j, w in enumerate(walks) if w['n'] == 'spur')): nearest(i, l, 2, 11 if d['n'] != 'Torre Mirador' else 17)
d = next(j for j, k in enumerate(nodes) if k[2] == len(walks) + 2)
links.add((min(d, e), max(d, e))) if (e := next(j for j, k in enumerate(nodes) if k[2] == 1)) else None
join = [node(*east[0]), node(*west[-1])]
hide = [[245.3, -521.9], [425.4, -542]]                                       # the towers
flat = [[376.2, -484, 5], [348, -434.6, 3.4], [357.3, -477.6, 3], [317.9, -465.6, 2.6], [359, -466.2, 4.6], [447.8, -496.7, 3]]   # one storey: middle, height
out_ = {'walks': walks, 'decks': decks, 'gates': gates, 'outer': outer, 'paths': paths, 'nodes': nodes, 'links': sorted(links), 'join': join, 'hide': hide, 'low': flat,
        'sentries': [[243.6, -453], [248.6, -473.4], [361.5, -425], [425.4, -543]], 'flags': [[422.8, -496], [425.9, -496], [428.9, -496]], 'cannon': [395.2, -491.1, 2.2], 'shafts': [[405.2, -515.8], [365, -452], [364.8, -505], [283.6, -481.4]]}
if __name__ == '__main__':
    json.dump(out_, open(ROOT + '/castles.json', 'w'), ensure_ascii=False, separators=(',', ':'))
    print(len(nodes), 'points', len(links), 'links', os.path.getsize(ROOT + '/castles.json') // 1024, 'KB')
    print('ring above the ground below it: %.1f to %.1f m' % (min(h - H(a, b) for (a, b), h in zip(q, y)), max(h - H(a, b) for (a, b), h in zip(q, y))))
    if len(sys.argv) > 2:
        k = 6; X0, Z1 = 225, -560; T = lambda p: '%.1f,%.1f' % ((p[0] - X0) * k, (p[1] - Z1) * k); o = ['<meta charset=utf8><body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" width="1480" height="920">']
        line = lambda p, c, w, f='none': o.append('<poly%s points="%s" fill="%s" stroke="%s" stroke-width="%.1f" stroke-linejoin="round" stroke-linecap="round"/>' % ('gon' if f != 'none' else 'line', ' '.join(map(T, p)), f, c, w))
        for w in walks: line(w['p'], '#e99' if not w.get('stair') else '#fb4', w['w'] * 2 * k)
        for w in decks: line(w['p'], '#900', 1, '#fcc8')
        for w in outer: line(w['p'], '#555', w['t'] * k)
        for w in paths: line(w, '#9cf', 1.5 * k)
        for a, b in links: line([nodes[a], nodes[b]], '#06c', 1)
        for x, z, l in nodes: o.append('<circle cx="%.1f" cy="%.1f" r="3" fill="%s"/>' % ((x - X0) * k, (z - Z1) * k, '#06c' if not l else '#c00'))
        for g in gates: line([(g[0] - 3 * g[2], g[1] - 3 * g[3]), (g[0] + 3 * g[2], g[1] + 3 * g[3])], '#0a0', g[4] * 2 * k)
        for w in walks: o.append(''.join('<text x="%.1f" y="%.1f" font-size="9">%d/%d</text>' % ((p[0] - X0) * k, (p[1] - Z1) * k, p[2], H(p[0], p[1])) for p in w['p'][::6]))
        open(sys.argv[2], 'w').write('\n'.join(o))
