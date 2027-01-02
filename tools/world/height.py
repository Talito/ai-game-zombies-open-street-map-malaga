#!/usr/bin/env python3
"""The height of the ground: writes height.bin, a 6 m grid of centimetres above the quays.

    python3 -I tools/world/height.py <folder>

The folder holds dem.asc, the IGN 5 m terrain model (MDT05) for 372400-374900 E, 4064100-4065700 N in EPSG:25830, downloaded by hand from
https://servicios.idee.es/wcs-inspire/mdt (coverage Elevacion25830_5, format ArcGrid). Terrain models leave buildings and bridges out.

File: int16 columns, int16 rows, then rows of int16 centimetres from the north-west corner; column i is at x = -1206 + 6 i, row j at z = -720 + 6 j.
"""
import array, json, math, os, sys

D = sys.argv[1]
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
W = json.load(open(ROOT + '/world.json'))
(LAT0, LON0), (KX, KZ) = W['meta']['origin'], W['meta']['k']
X0, Z0, STEP, NX, NZ, QUAY = -1206, -720, 6, 403, 241, 2.0

L = open(D + '/dem.asc', errors='replace').read().split('\n')
i = next(k for k, l in enumerate(L) if l.startswith('ncols'))
head = {l.split()[0].lower(): float(l.split()[1]) for l in L[i:i + 5]}
nc, nr, E0, N0, CS = int(head['ncols']), int(head['nrows']), head['xllcorner'], head['yllcorner'], head['cellsize']
G = []
for l in L[i + 5:]:
    v = l.split()
    if len(v) == nc:
        G.append([float(a) for a in v])
assert len(G) == nr, (len(G), nr)


def utm(la, lo):
    a, f, k0 = 6378137.0, 1 / 298.257222101, .9996
    e2 = f * (2 - f); ep = e2 / (1 - e2)
    p, l = math.radians(la), math.radians(lo + 3)
    N = a / math.sqrt(1 - e2 * math.sin(p) ** 2); T = math.tan(p) ** 2; C = ep * math.cos(p) ** 2; A = l * math.cos(p)
    M = a * ((1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256) * p - (3 * e2 / 8 + 3 * e2 ** 2 / 32 + 45 * e2 ** 3 / 1024) * math.sin(2 * p) + (15 * e2 ** 2 / 256 + 45 * e2 ** 3 / 1024) * math.sin(4 * p) - 35 * e2 ** 3 / 3072 * math.sin(6 * p))
    return (500000 + k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep) * A ** 5 / 120),
            k0 * (M + N * math.tan(p) * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24)))


def dem(x, z):
    e, n = utm(LAT0 - z / KZ, LON0 + x / KX)
    c = max(0, min(nc - 1.001, (e - E0) / CS - .5)); r = max(0, min(nr - 1.001, nr - (n - N0) / CS - .5))
    i, j = int(c), int(r); u, v = c - i, r - j
    g = [max(0, G[j + b][i + a]) for b in (0, 1) for a in (0, 1)]
    return (g[0] * (1 - u) + g[1] * u) * (1 - v) + (g[2] * (1 - u) + g[3] * u) * v


if __name__ == '__main__':
    H = [[max(0, dem(X0 + STEP * i, Z0 + STEP * j) - QUAY) for i in range(NX)] for j in range(NZ)]

    def inside(a, x, z):
        c = False
        for i in range(0, len(a), 2):
            if (a[i + 1] > z) != (a[i - 1] > z) and x < (a[i - 2] - a[i]) * (z - a[i + 1]) / (a[i - 1] - a[i + 1]) + a[i]:
                c = not c
        return c
    sea = [[any(inside(s, X0 + STEP * i, Z0 + STEP * j) for s in W['sea']) for i in range(NX)] for j in range(NZ)]

    def blur(H, n):
        for _ in range(n):
            T = [[(H[j][max(0, i - 1)] + 2 * H[j][i] + H[j][min(NX - 1, i + 1)]) / 4 for i in range(NX)] for j in range(NZ)]
            H = [[(T[max(0, j - 1)][i] + 2 * T[j][i] + T[min(NZ - 1, j + 1)][i]) / 4 for i in range(NX)] for j in range(NZ)]
        return H
    # the dry bed of the Guadalmedina: streets and bridges cross it at the height of its banks, so it is filled in
    # (the bed itself is in river.json, see river.py)
    def at(x, z): return H[round((z - Z0) / STEP)][round((x - X0) / STEP)]
    if '--probe' in sys.argv:
        for z in range(-700, 701, 200):
            print(z, [round(at(x, z), 1) for x in range(-1020, -760, 12)])
    a, b, R = round((-1010 - X0) / STEP), round((-790 - X0) / STEP), 7   # valleys narrower than 84 m from west to east
    for r in H:
        up = [max(r[max(0, i - R):i + R + 1]) for i in range(NX)]
        for i in range(a, b):
            r[i] = max(r[i], min(up[max(0, i - R):i + R + 1]))
    for j in range(NZ):
        for i in range(NX):
            if sea[j][i]: H[j][i] = 0
    H = blur(H, 2)
    for j in range(NZ):
        for i in range(NX):
            if sea[j][i]: H[j][i] = 0
    # a street is level from side to side
    for _ in range(3):
        for r in W['r']:
            if r['w'] < 5: continue
            p = r['p']
            for k in range(0, len(p) - 3, 2):
                ex, ez = p[k + 2] - p[k], p[k + 3] - p[k + 1]; l = math.hypot(ex, ez)
                if l < 1: continue
                for d in range(0, int(l) + 1, 6):
                    x, z = p[k] + ex * d / l, p[k + 1] + ez * d / l
                    i, j = round((x - X0) / STEP), round((z - Z0) / STEP)
                    if not (1 < i < NX - 2 and 1 < j < NZ - 2): continue
                    o = [(a, b) for a in (-1, 0, 1) for b in (-1, 0, 1)]
                    w = [max(0, 1 - abs((X0 + STEP * (i + a) - x) * ez / l - (Z0 + STEP * (j + b) - z) * ex / l) / 12) for a, b in o]
                    s = [(X0 + STEP * (i + a) - x) * ex / l + (Z0 + STEP * (j + b) - z) * ez / l for a, b in o]
                    h = [H[j + b][i + a] for a, b in o]; sw = sum(w)
                    ms, mh = sum(map(lambda q, t: q * t, w, s)) / sw, sum(map(lambda q, t: q * t, w, h)) / sw
                    g = sum(q * (t - ms) * (u - mh) for q, t, u in zip(w, s, h)) / (sum(q * (t - ms) ** 2 for q, t in zip(w, s)) or 1)
                    for (a, b), q, t in zip(o, w, s):
                        H[j + b][i + a] += (mh + g * (t - ms) - H[j + b][i + a]) * .35 * q
    for j in range(NZ):
        for i in range(NX):
            H[j][i] = 0 if sea[j][i] else max(0, H[j][i])
    out = array.array('h', [NX, NZ] + [round(h * 100) for r in H for h in r])
    if sys.byteorder == 'big': out.byteswap()
    out.tofile(open(ROOT + '/height.bin', 'wb'))
    def at(x, z): return H[round((z - Z0) / STEP)][round((x - X0) / STEP)]
    for n, x, z in [('Plaza de la Marina', -429, 130), ('Constitución', -530, -130), ('Cathedral', -390, -120), ('Merced', -120, -470), ('Alcazaba', -20, -260), ('Gibralfaro', 420, -500), ('Cañada de los Ingleses, foot', 874, -261), ('  top', 785, -487), ('Alameda', -650, 155), ('Muelle Uno', 100, 340)]:
        print(f'{n}: {at(x, z):.1f} m')
    steep = []
    for r in W['r']:
        p = r['p']
        for k in range(0, len(p) - 3, 2):
            l = math.hypot(p[k + 2] - p[k], p[k + 3] - p[k + 1])
            if l > 15 and max(abs(p[k]), abs(p[k + 2])) < 1200 and max(abs(p[k + 1]), abs(p[k + 3])) < 715:
                steep.append((round(abs(at(p[k], p[k + 1]) - at(p[k + 2], p[k + 3])) / l * 100), W['names'][r['n']], round(p[k]), round(p[k + 1])))
    print('steepest pieces of street (%):', sorted(steep, reverse=True)[:25])
