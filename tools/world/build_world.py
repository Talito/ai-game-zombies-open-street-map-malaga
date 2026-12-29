import json, math, sys, os, collections
import numpy as np

BP = '/home/claude/wahandri/costa-hash-3d/game/data/blueprint_centro.json'
TZ = '/home/claude/ext/SolYSombra-codigo/src/data/terrazas.json'
OUT = sys.argv[1]
os.makedirs(OUT + '/tiles', exist_ok=True)
d = json.load(open(BP))
la0, lo0 = d['meta']['origin']
KX = 111320.0 * math.cos(math.radians(la0)); KY = 110540.0
HX, HY = 1204.0, 718.0
TS = 240.0

# ---------------- buildings ----------------
B = []
for b in d['buildings']:
    p = [tuple(q) for q in b['pts']]
    if p[0] == p[-1]: p = p[:-1]
    q = [p[0]]
    for t in p[1:]:
        if abs(t[0] - q[-1][0]) + abs(t[1] - q[-1][1]) > 0.05: q.append(t)
    if len(q) < 3: continue
    a = sum(q[i][0] * q[(i + 1) % len(q)][1] - q[(i + 1) % len(q)][0] * q[i][1] for i in range(len(q))) / 2
    if abs(a) < 6: continue
    B.append({'id': b['id'], 'pts': q, 'area': abs(a), 'cx': sum(t[0] for t in q) / len(q), 'cy': sum(t[1] for t in q) / len(q)})
NB = len(B)
# edge arrays
EA = []; EBI = []
for bi, b in enumerate(B):
    p = b['pts']
    for i in range(len(p)):
        EA.append((p[i][0], p[i][1], p[(i + 1) % len(p)][0], p[(i + 1) % len(p)][1])); EBI.append(bi)
EA = np.array(EA); EBI = np.array(EBI)
EMX = (EA[:, 0] + EA[:, 2]) / 2; EMY = (EA[:, 1] + EA[:, 3]) / 2

def inside(pt, poly):
    x, y = pt; ins = False; n = len(poly)
    for i in range(n):
        xi, yi = poly[i]; xj, yj = poly[i - 1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi: ins = not ins
    return ins

def near_edges(x, y, R):
    return np.nonzero((np.abs(EMX - x) < R + 60) & (np.abs(EMY - y) < R + 60))[0]

def closest_on_edges(x, y, idx):
    e = EA[idx]; ex = e[:, 2] - e[:, 0]; ey = e[:, 3] - e[:, 1]
    l2 = ex * ex + ey * ey; l2[l2 == 0] = 1
    t = np.clip(((x - e[:, 0]) * ex + (y - e[:, 1]) * ey) / l2, 0, 1)
    qx = e[:, 0] + t * ex; qy = e[:, 1] + t * ey
    return qx, qy, np.hypot(qx - x, qy - y)

# ---------------- terraces: sample point + horizon rays ----------------
T = json.load(open(TZ))
terr = []; hits_b = []; hits_d = []; hits_r = []; ray_alpha = []
AZ = (np.arange(180) + 0.5) * 2 * math.pi / 180
DX = np.sin(AZ); DY = np.cos(AZ)
for t in T:
    x = (t['lon'] - lo0) * KX; y = (t['lat'] - la0) * KY
    if abs(x) > HX + 150 or abs(y) > HY + 150: continue
    idx = near_edges(x, y, 150)
    if len(idx) == 0: continue
    bset = set(EBI[idx].tolist())
    isin = any(inside((x, y), B[bi]['pts']) for bi in bset if abs(B[bi]['cx'] - x) < 120 and abs(B[bi]['cy'] - y) < 120)
    qx, qy, dist = closest_on_edges(x, y, idx)
    order = np.argsort(dist)
    sx, sy = x, y; wx = wy = None
    if isin or dist[order[0]] < 3:
        s = 1 if isin else -1
        for k in order[:40]:
            dd = dist[k]
            if dd == 0: continue
            rx = qx[k] + (qx[k] - x) / dd * s * 3; ry = qy[k] + (qy[k] - y) / dd * s * 3
            if not any(inside((rx, ry), B[bi]['pts']) for bi in bset if abs(B[bi]['cx'] - rx) < 120 and abs(B[bi]['cy'] - ry) < 120):
                sx, sy = rx, ry; wx, wy = qx[k], qy[k]; break
    if wx is None:
        k = order[0]; wx, wy = qx[k], qy[k]
    if any(inside((sx, sy), B[bi]['pts']) for bi in bset if abs(B[bi]['cx'] - sx) < 120 and abs(B[bi]['cy'] - sy) < 120): continue
    # rays
    e = EA[idx]; ex = e[:, 2] - e[:, 0]; ey = e[:, 3] - e[:, 1]
    ax = e[:, 0] - sx; ay = e[:, 1] - sy
    den = DX[:, None] * ey[None, :] - DY[:, None] * ex[None, :]
    den[den == 0] = 1e-12
    tt = (ax * ey - ay * ex)[None, :] / den
    u = (ax[None, :] * DY[:, None] - ay[None, :] * DX[:, None]) / den
    tt = np.where((tt > 0) & (u >= 0) & (u <= 1) & (tt <= 150), tt, np.inf)
    eb = EBI[idx]
    rbase = len(ray_alpha)
    for i in range(180):
        row = tt[i]; ok = np.isfinite(row)
        ray_alpha.append(t['horizonte'][i])
        if not ok.any(): continue
        best = {}
        for bi, dd in zip(eb[ok].tolist(), row[ok].tolist()):
            if bi not in best or dd < best[bi]: best[bi] = dd
        for bi, dd in best.items():
            hits_b.append(bi); hits_d.append(max(dd, 0.5)); hits_r.append(rbase + i)
    if abs(sx) < HX - 4 and abs(sy) < HY - 4:
        nx = sx - wx; ny = sy - wy; nl = math.hypot(nx, ny) or 1
        terr.append({'name': t['nombre'].strip(), 'addr': t['direccion'], 'm2': t['metros'], 'x': sx, 'y': sy, 'wx': wx, 'wy': wy, 'nx': nx / nl, 'ny': ny / nl})
hits_b = np.array(hits_b); hits_d = np.array(hits_d); hits_r = np.array(hits_r); ray_alpha = np.array(ray_alpha, float)
NR = len(ray_alpha)
print('terraces used', len(terr), 'rays', NR, 'hits', len(hits_b))

# ---------------- invert heights (Catastro floors x 3 m) ----------------
tanA = np.tan(np.radians(ray_alpha))
MAXH = 54.0
keep = hits_d <= 100
hits_b = hits_b[keep]; hits_d = hits_d[keep]; hits_r = hits_r[keep]
ray_t = np.arange(NR) // 180
seen = np.zeros(NB, bool); seen[np.unique(hits_b)] = True
cand = np.arange(3, MAXH + 3, 3, dtype=float)
ray_ok = np.ones(NR, bool)
def fit():
    m = ray_ok[hits_r]
    hb = hits_b[m]; hd = hits_d[m]; hr = hits_r[m]
    order = np.lexsort((hd, hr))
    first = np.ones(len(order), bool); first[1:] = hr[order][1:] != hr[order][:-1]
    nearest = order[first]
    est = collections.defaultdict(list)
    for k in nearest:
        if ray_alpha[hr[k]] > 0 and 3 <= hd[k] <= 60: est[hb[k]].append(hd[k] * tanA[hr[k]])
    H = np.full(NB, 12.0)
    for bi, v in est.items(): H[bi] = np.clip(round(float(np.median(v)) / 3) * 3, 3, MAXH)
    by_b = collections.defaultdict(list)
    for k in range(len(hb)): by_b[int(hb[k])].append(k)
    by_b = {b: np.array(v) for b, v in by_b.items()}
    def tops(H):
        val = H[hb] / hd
        t1 = np.zeros(NR); np.maximum.at(t1, hr, val)
        is1 = val >= t1[hr] - 1e-12
        t2 = np.zeros(NR); np.maximum.at(t2, hr, np.where(is1, 0, val))
        c1 = np.zeros(NR); np.add.at(c1, hr, is1.astype(float))
        return t1, t2, is1, c1
    def rerr(H):
        t1 = tops(H)[0]; return np.abs(np.degrees(np.arctan(t1)) - ray_alpha)
    for it in range(10):
        t1, t2, is1, c1 = tops(H); ch = 0
        for b, ks in by_b.items():
            r = hr[ks]; dd = hd[ks]
            others = np.where(is1[ks] & (c1[r] < 2), t2[r], t1[r])
            pred = np.maximum(others[None, :], cand[:, None] / dd[None, :])
            e = np.abs(np.degrees(np.arctan(pred)) - ray_alpha[r][None, :]).sum(1)
            cur = int(H[b] / 3) - 1; j = int(np.argmin(e))
            if e[j] < e[cur] - 0.5 and j != cur:
                H[b] = cand[cur + max(-2, min(2, j - cur))]; ch += 1
        if ch < 5: break
    t1, t2, is1, c1 = tops(H)
    dom = np.zeros(NB); np.add.at(dom, hb[is1 & (t1[hr] > 0) & (hd <= 60)], 1)
    return H, rerr(H), dom
Hh, re_, dom = fit()
print('err first fit', round(float(re_.mean()), 2))
NT = NR // 180
terr_err = np.array([re_[i * 180:(i + 1) * 180].mean() for i in range(NT)])
print('per-terrace err percentiles', np.percentile(terr_err, [10, 25, 50, 75, 90]).round(1))
bad = terr_err > 9
ray_ok = ~bad[ray_t]
Hh, re_, dom = fit()
print('dropped terraces', int(bad.sum()), 'of', NT, '-> err on kept rays', round(float(re_[ray_ok].mean()), 2), 'median', round(float(np.median(re_[ray_ok])), 2))
# which buildings are actually constrained (are the max on >=3 rays)
known = dom >= 4
print('buildings', NB, 'height from Catastro-derived horizons', int(known.sum()), 'seen only', int((seen & ~known).sum()))
# fallback: median of known neighbours within 120 m, capped by upper bound if seen
kx = np.array([b['cx'] for b in B]); ky = np.array([b['cy'] for b in B])
for bi in range(NB):
    if known[bi]: continue
    m = known & (np.abs(kx - kx[bi]) < 120) & (np.abs(ky - ky[bi]) < 120)
    base = float(np.median(Hh[m])) if m.sum() >= 3 else 12.0
    if B[bi]['area'] < 45: base = min(base, 4.0)
    if seen[bi] and not np.isnan(Hh[bi]): base = min(base, Hh[bi]) if dom[bi] > 0 else min(base, max(Hh[bi], 6))
    Hh[bi] = max(3.0, min(24.0, round(base / 3) * 3))
cnt = collections.Counter((Hh / 3).astype(int).tolist()); print('floors histogram', sorted(cnt.items()))
# known landmark the Catastro floor count cannot describe: the cathedral
cxm = (-4.4199 - lo0) * KX; cym = (36.7203 - la0) * KY
for bi, b in enumerate(B):
    if b['area'] > 3000 and inside((cxm, cym), b['pts']): Hh[bi] = 39; known[bi] = False; b['lm'] = 1; print('cathedral override', b['id'], round(b['area']))

# ---------------- graph ----------------
veh = {'primary': 9, 'secondary': 8, 'tertiary': 7, 'residential': 5.5, 'primary_link': 6, 'secondary_link': 6}
names = []; nidx = {}; R = []
for r in d['roads']:
    nm = r.get('name') or ''
    if nm not in nidx: nidx[nm] = len(names); names.append(nm)
    pts = [(round(p[0], 1), round(p[1], 1)) for p in r['pts']]
    R.append({'n': nidx[nm], 'w': veh.get(r['class'], 0), 'p': pts})
key = lambda p: (round(p[0]), round(p[1]))
nodes = []; nid = {}; adj = collections.defaultdict(set)
def node(p):
    k = key(p)
    if k not in nid: nid[k] = len(nodes); nodes.append(p)
    return nid[k]
for r in R:
    prev = None; pts = r['p']
    for i, q in enumerate(pts):
        if abs(q[0]) > HX - 4 or abs(q[1]) > HY - 4: prev = None; continue
        if prev is None: prev = node(q); continue
        a = pts[i - 1]; L = math.hypot(q[0] - a[0], q[1] - a[1]); k = max(1, math.ceil(L / 12)); pn = prev
        for j in range(1, k + 1):
            t = j / k; m = (round(a[0] + (q[0] - a[0]) * t, 1), round(a[1] + (q[1] - a[1]) * t, 1)); n = node(m)
            if n != pn: adj[pn].add(n); adj[n].add(pn)
            pn = n
        prev = pn
def blocked(a, b):
    mx = (a[0] + b[0]) / 2; my = (a[1] + b[1]) / 2; L = math.hypot(b[0] - a[0], b[1] - a[1])
    idx = np.nonzero((np.abs(EMX - mx) < L / 2 + 40) & (np.abs(EMY - my) < L / 2 + 40))[0]
    if len(idx) == 0: return False
    e = EA[idx]; ex = e[:, 2] - e[:, 0]; ey = e[:, 3] - e[:, 1]; dx = b[0] - a[0]; dy = b[1] - a[1]
    den = dx * ey - dy * ex; den[den == 0] = 1e-12
    ax = e[:, 0] - a[0]; ay = e[:, 1] - a[1]
    t = (ax * ey - ay * ex) / den; u = (ax * dy - ay * dx) / den
    return bool(((t > 0) & (t < 1) & (u >= 0) & (u <= 1)).any())
def comps():
    seen = {}; cs = []
    for s in range(len(nodes)):
        if s in seen: continue
        st = [s]; seen[s] = len(cs); c = [s]
        while st:
            u = st.pop()
            for v in adj[u]:
                if v not in seen: seen[v] = len(cs); st.append(v); c.append(v)
        cs.append(c)
    return cs, seen
NA = np.array(nodes)
for rnd_ in range(4):
    cs, seen_c = comps(); big = max(cs, key=len); bigset = np.zeros(len(nodes), bool); bigset[big] = True
    added = 0
    for c in cs:
        if c is big: continue
        bestp = None
        for u in c[:: max(1, len(c) // 25)]:
            dd = np.hypot(NA[:, 0] - nodes[u][0], NA[:, 1] - nodes[u][1]); dd[~bigset] = 1e9
            for v in np.argsort(dd)[:4]:
                if dd[v] > 30: break
                if not blocked(nodes[u], nodes[v]):
                    if bestp is None or dd[v] < bestp[0]: bestp = (dd[v], u, int(v))
                    break
        if bestp: adj[bestp[1]].add(bestp[2]); adj[bestp[2]].add(bestp[1]); added += 1
    if not added: break
cs, _ = comps(); big = max(cs, key=len); remap = {o: i for i, o in enumerate(big)}
print('graph nodes', len(big), 'of', len(nodes))
G = {'n': [c for o in big for c in (nodes[o][0], -nodes[o][1])], 'a': [[remap[v] for v in adj[o] if v in remap] for o in big]}

# ---------------- world file ----------------
def flat(pts): return [c for p in pts for c in (round(p[0], 1), round(-p[1], 1))]
co = d['coastline']
sea1 = [tuple(p) for p in co[0]['pts']]; sea1 = sea1 + [(sea1[-1][0], -1500), (sea1[0][0], -1500)]
sea2 = [tuple(p) for p in co[1]['pts']] + [tuple(p) for p in co[2]['pts']][1:]
sea2 = sea2 + [(1900, sea2[-1][1]), (1900, -1500), (sea2[0][0], -1500)]
parks = [flat(p['pts'][:-1] if p['pts'][0] == p['pts'][-1] else p['pts']) for p in d['parks'] if len(p['pts']) >= 4]
water = [flat(p['pts'][:-1] if p['pts'][0] == p['pts'][-1] else p['pts']) for p in d['water'] if len(p['pts']) >= 4]
tiles = collections.defaultdict(lambda: {'b': [], 't': []})
tk = lambda x, y: (int(math.floor((x + HX) / TS)), int(math.floor((HY - y) / TS)))
src = collections.Counter()
for bi, b in enumerate(B):
    if abs(b['cx']) > HX + 20 or abs(b['cy']) > HY + 20: continue
    k = tk(b['cx'], b['cy']); s = 2 if b.get('lm') else (1 if known[bi] else 0); src[s] += 1
    tiles[k]['b'].append([b['id'] % 1000, int(Hh[bi]), s] + flat(b['pts']))
for t in terr:
    k = tk(t['x'], t['y'])
    tiles[k]['t'].append([t['name'], round(t['x'], 1), round(-t['y'], 1), round(t['wx'], 1), round(-t['wy'], 1), round(t['nx'], 3), round(-t['ny'], 3), t['m2']])
for (i, j), v in tiles.items():
    json.dump(v, open(f'{OUT}/tiles/t{i}_{j}.json', 'w'), separators=(',', ':'), ensure_ascii=False)
world = {'meta': {'origin': [la0, lo0], 'k': [KX, KY], 'half': [HX, HY], 'ts': TS,
                  'src': 'Streets/buildings: OpenStreetMap contributors (ODbL). Terraces: Ayuntamiento de Malaga open data via Sol y Sombra (CC BY-SA 4.0). Heights: derived from the Catastro-based horizon profiles in Sol y Sombra.'},
         'names': names, 'r': [{'n': r['n'], 'w': r['w'], 'p': flat(r['p'])} for r in R], 'p': parks, 'w': water,
         'sea': [flat(sea1), flat(sea2)], 'coast': [flat(c['pts']) for c in co], 'g': G,
         'tiles': sorted(f'{i}_{j}' for (i, j) in tiles.keys())}
json.dump(world, open(f'{OUT}/world.json', 'w'), separators=(',', ':'), ensure_ascii=False)
print('tiles', len(tiles), 'world.json', os.path.getsize(f'{OUT}/world.json'), 'tiles total', sum(os.path.getsize(f'{OUT}/tiles/{f}') for f in os.listdir(OUT + '/tiles')))
print('height source counts (0 neighbour estimate, 1 horizon-derived, 2 override):', dict(src))
json.dump({'H': Hh.tolist(), 'known': known.tolist()}, open('heights_dbg.json', 'w'))
