import {path, stroke, strongest, symbolValue} from '../patterns/common.js';
import {feature} from './shapes.js';

// Fingerprint v7. Ridges are evenly spaced streamlines of a loop-and-delta
// orientation field (the zero-pole model used for synthetic fingerprints),
// drawn as bold ridges with valleys of about the same width, as in an inked
// impression. Data are ridge breaks: each symbol is one break at one of four
// slots along a ridge. Four lakes — a ridge splitting round a small eye and
// rejoining — are the registration features.
//
// Geometry uses only + − × ÷ and square roots, which IEEE 754 makes exact,
// so every browser derives the same ridges, lakes and slots.

const CORE = [466, 436], DELTA = [708, 650];
// Ridges far from the core run slightly downhill to the left: −10°.
const TURN = [.984807753012208, -.17364817766693033];
// Lakes: target point and half-length in pitches. Distinct lengths let the
// reader tell them apart; they sit away from the core, delta and edge.
const LAKES = [[[292, 262], 2.6], [[706, 284], 2.05], [[748, 808], 2.9], [[262, 742], 2.35]];

const sqrt = Math.sqrt;
const pitchFor = n => ({24: 21.5, 28: 19.5, 32: 17.5, 36: 16})[n] ?? 516 / n;

function csqrt(x, y) {
  const m = sqrt(x * x + y * y), a = sqrt((m + x) / 2), b = sqrt(Math.max(0, (m - x) / 2));
  return [a, y < 0 ? -b : b];
}
// Unit ridge direction at (x, y); the sign is arbitrary.
function flow(x, y) {
  let ax = x - CORE[0], ay = y - CORE[1], bx = x - DELTA[0], by = y - DELTA[1];
  const am = sqrt(ax * ax + ay * ay) || 1e-9, bm = sqrt(bx * bx + by * by) || 1e-9;
  ax /= am; ay /= am; bx /= bm; by = -by / bm;
  let [u, v] = csqrt(ax * bx - ay * by, ax * by + ay * bx);
  [u, v] = [u * TURN[0] - v * TURN[1], u * TURN[1] + v * TURN[0]];
  // Arch the ridges over the fingertip: bend in proportion to the distance
  // from the midline, strongest at the top.
  const top = y < 520 ? (520 - y) / 520 : 0, s = 1.25 * (x - 500) / 500 * top;
  const rm = sqrt(1 + s * s);
  [u, v] = [(u - v * s) / rm, (u * s + v) / rm];
  // Towards the base, ridges flatten into the horizontal creases of the finger.
  const base = y > 700 ? Math.min(1, (y - 700) / 260) : 0;
  if (base > 0) {
    const sign = u < 0 ? -1 : 1, w = base * base * .7;
    u = u * (1 - w) + sign * w; v *= 1 - w;
    const m = sqrt(u * u + v * v);
    u /= m; v /= m;
  }
  return [u, v];
}
// The impression: a rounded fingertip, a little narrower towards the base.
function inside(x, y) {
  if (y < 40 || y > 962) return false;
  const dx = (x - 500) / (y < 520 ? 430 : 430 - (y - 520) * .1), dy = (y - 520) / (y < 520 ? 480 : 442);
  const d2 = dx * dx, e2 = dy * dy;
  return d2 + (y < 520 ? e2 : e2 * e2 * .55 + e2 * .45) < 1;
}

// ---------------------------------------------------------------- tracing
// Evenly spaced streamlines (Jobard & Lefer): trace each seed both ways until
// it leaves the print or comes within dTest of another ridge; seed new ridges
// one pitch beside existing ones.
function tracer(P) {
  const step = P / 14, dTest = P * .58, dSep = P, cell = P / 2, gw = Math.ceil(1000 / cell) + 2;
  const grid = new Map(), ridges = [];
  const key = (x, y) => Math.floor(x / cell) + 1 + (Math.floor(y / cell) + 1) * gw;
  function clear(x, y, d, owner = -1, at = 0) {
    const cx = Math.floor(x / cell) + 1, cy = Math.floor(y / cell) + 1, r = Math.ceil(d / cell), d2 = d * d;
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      const list = grid.get(cx + i + (cy + j) * gw);
      if (list) for (const p of list) {
        if (p.owner === owner && Math.abs(p.at - at) * step < d * 2.2) continue;
        const dx = p.x - x, dy = p.y - y;
        if (dx * dx + dy * dy < d2) return false;
      }
    }
    return true;
  }
  function add(points, owner) {
    points.forEach(([x, y], i) => {
      const k = key(x, y);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push({x, y, owner, at: i});
    });
  }
  function trace(seed, {limit = 4000} = {}) {
    if (!inside(...seed) || !clear(seed[0], seed[1], dSep * .98)) return null;
    const id = ridges.length, halves = [];
    for (const sign of [1, -1]) {
      const out = [];
      let [x, y] = seed, [px, py] = flow(x, y);
      px *= sign; py *= sign;
      for (let n = 1; n < limit; n++) {
        let [dx, dy] = flow(x, y);
        if (dx * px + dy * py < 0) { dx = -dx; dy = -dy; }
        let [ex, ey] = flow(x + dx * step / 2, y + dy * step / 2);
        if (ex * dx + ey * dy < 0) { ex = -ex; ey = -ey; }
        const nx = x + ex * step, ny = y + ey * step;
        const cx = nx - CORE[0], cy = ny - CORE[1];
        if (!inside(nx, ny) || cx * cx + cy * cy < P * P * .16 || !clear(nx, ny, dTest, id, sign * n)) break;
        x = nx; y = ny; px = ex; py = ey;
        out.push([x, y]);
        if (n > 40 && (x - seed[0]) ** 2 + (y - seed[1]) ** 2 < step * step) break;
      }
      halves.push(out);
    }
    const points = halves[1].reverse().concat([seed], halves[0]);
    if (points.length * step < P * 1.2) return null;
    const ridge = {points, seed: halves[1].length};
    ridges.push(ridge);
    add(points, id);
    return ridge;
  }
  return {trace, ridges, clear, step, dSep};
}

// The lakes are traced first, so their geometry does not depend on anything
// else in the layout; the reader can compute them on their own.
function traceLakes(P) {
  const t = tracer(P), lakes = [];
  for (const [target, half] of LAKES) {
    let seed = target;
    // If an earlier lake's ridge passes too close, move half a pitch across.
    for (let k = 0; k < 6 && !t.clear(seed[0], seed[1], t.dSep * .98); k++) {
      const [u, v] = flow(...seed);
      seed = [seed[0] - v * P * .5, seed[1] + u * P * .5];
    }
    const ridge = t.trace(seed);
    lakes.push(lakeOn(ridge, half * P, P));
  }
  return {t, lakes};
}
function lakeOn(ridge, half, P) {
  const {points, seed} = ridge, step = P / 14, span = Math.round(half / step);
  const from = Math.max(1, seed - span), to = Math.min(points.length - 2, seed + span), w = P * .5, bulge = P * .66;
  const top = [], bottom = [], window = [[], []], frame = [];
  for (let i = from; i <= to; i++) {
    const t = (i - seed) / span, h = bulge * (1 - t * t) * (1 - t * t), [nx, ny] = normalAt(points, i), [x, y] = points[i];
    top.push([x + nx * h, y + ny * h]); bottom.push([x - nx * h, y - ny * h]);
    frame.push({x, y, nx, ny, t});
    const inner = h - w / 2;
    if (inner > .5) { window[0].push([x + nx * inner, y + ny * inner]); window[1].push([x - nx * inner, y - ny * inner]); }
  }
  const contour = window[0].concat(window[1].reverse());
  return {ridge, from, to, top, bottom, frame, half, center: points[seed], mark: feature(contour, false, {band: Math.max(5, P * .3)})};
}
function normalAt(points, i) {
  const a = points[Math.max(0, i - 2)], b = points[Math.min(points.length - 1, i + 2)];
  const dx = b[0] - a[0], dy = b[1] - a[1], m = sqrt(dx * dx + dy * dy) || 1;
  return [-dy / m, dx / m];
}

const cache = new Map();
export const fingerprintMarks = n => {
  if (!cache.has(n)) cache.set(n, traceLakes(pitchFor(n)).lakes.map(l => l.mark));
  return cache.get(n);
};

// ---------------------------------------------------------------- layout
function buildLayout(n) {
  const P = pitchFor(n), w = P * .5, {t, lakes} = traceLakes(P);
  // Fill the rest of the print: start beside the core, then grow outwards.
  const queue = t.ridges.slice();
  const first = t.trace([CORE[0] + P * .55, CORE[1] - P * .1]);
  if (first) queue.push(first);
  while (queue.length) {
    const ridge = queue.shift();
    for (let i = 0; i < ridge.points.length; i += 4) {
      const [x, y] = ridge.points[i], [u, v] = flow(x, y);
      for (const s of [1, -1]) {
        const next = t.trace([x - v * t.dSep * s, y + u * t.dSep * s]);
        if (next) queue.push(next);
      }
    }
  }
  const lakeOf = new Map(lakes.map(l => [l.ridge, l]));
  // Neighbours bow away from each lake so its valleys stay open.
  for (const ridge of t.ridges) {
    if (lakeOf.has(ridge)) continue;
    for (const p of ridge.points) {
      for (const lake of lakes) {
        let best = Infinity, f = null;
        for (const q of lake.frame) {
          const dx = p[0] - q.x, dy = p[1] - q.y, d = dx * dx + dy * dy;
          if (d < best) { best = d; f = q; }
        }
        const d = sqrt(best);
        if (d > P * 3.4 || Math.abs(f.t) > .999) continue;
        const side = (p[0] - f.x) * f.nx + (p[1] - f.y) * f.ny < 0 ? -1 : 1, tt = f.t / 1.05;
        const push = P * .42 * Math.max(0, 1 - tt * tt) ** 2 * Math.min(1, Math.max(0, 1 - (d - P * .6) / (P * 2.8)));
        p[0] += side * f.nx * push; p[1] += side * f.ny * push;
      }
    }
  }
  // Data sites: four slots of length L along a ridge, a spacer between sites.
  // Keep clear of the core, delta, lakes and ridge ends.
  const symbols = n * n / 2, step = t.step;
  const usable = t.ridges.map(ridge => {
    const lake = lakeOf.get(ridge), margin = Math.round(P * .8 / step), end = Math.round(P * .5 / step);
    return ridge.points.map(([x, y], i) => {
      const near = (p, r) => (x - p[0]) ** 2 + (y - p[1]) ** 2 < r * r;
      if (i < end || ridge.points.length - 1 - i < end) return false;
      if (lake && i > lake.from - margin && i < lake.to + margin) return false;
      return !near(CORE, P * 1.9) && !near(DELTA, P * 1.8);
    });
  });
  const place = L => {
    const sites = [], slot = Math.round(L / step), length = slot * 4;
    t.ridges.forEach((ridge, r) => {
      let run = 0;
      for (let i = 0; i < ridge.points.length; i++) {
        run = usable[r][i] ? run + 1 : 0;
        if (run === length) {
          sites.push({ridge, start: i - length + 1, slot});
          run = 0;
        }
      }
    });
    return sites;
  };
  // Find a tenth more sites than symbols, then leave the most central ones as
  // whole ridges: a real core is unbroken, and a blot over the middle of the
  // print then erases less than the error correction can restore.
  const wanted = Math.ceil(symbols * 1.1);
  let L = 24, sites = place(L);
  while (sites.length < wanted && L > 9) sites = place(L -= .25);
  if (sites.length < symbols) throw Error(`Fingerprint has ${sites.length} sites for ${symbols} symbols`);
  const centrality = site => {
    const [x, y] = site.ridge.points[site.start + site.slot * 2];
    return Math.max(Math.abs(x - 500), Math.abs(y - 500));
  };
  const outer = new Set(sites.slice().sort((a, b) => centrality(b) - centrality(a)).slice(0, symbols));
  const chosen = sites.filter(site => outer.has(site));
  for (const s of chosen) {
    const mid = s.ridge.points[s.start + s.slot * 2];
    s.order = mortonOrder(mid);
    // Three samples along the ridge at each slot centre.
    s.probes = [0, 1, 2, 3].map(k => {
      const c = s.start + Math.round((k + .5) * s.slot), d = Math.max(1, Math.round(s.slot * .22));
      return [c - d, c, c + d].map(i => s.ridge.points[i]);
    });
    s.centers = [0, 1, 2, 3].map(k => s.start + Math.round((k + .5) * s.slot));
  }
  chosen.sort((a, b) => a.order - b.order).forEach((s, i) => { s.index = i; });
  // Template for fine alignment: ridge centres outside data slots are ink,
  // valley centres are paper.
  const inSite = new Set();
  for (const s of sites) for (let i = s.start; i < s.start + s.slot * 4; i++) inSite.add(s.ridge.points[i]);
  const alignment = {ink: [], paper: []}, every = Math.max(2, Math.round(P * .55 / step));
  for (const ridge of t.ridges) ridge.points.forEach((p, i) => {
    if (i % every || i < 3 || i > ridge.points.length - 4) return;
    if (!inSite.has(p) && !lakeOf.get(ridge)) alignment.ink.push(p);
    const [nx, ny] = normalAt(ridge.points, i), q = [p[0] + nx * P * .5, p[1] + ny * P * .5];
    if (inside(...q) && valley(q, ridge, P, t.ridges)) alignment.paper.push(q);
  });
  return {P, w, ridges: t.ridges, lakes, lakeOf, sites: chosen, slotLength: L, alignment};
}
// A valley centre lies about half a pitch from the two ridges either side.
function valley([x, y], own, P, ridges) {
  let nearest = Infinity;
  for (const r of ridges) {
    if (r === own) continue;
    for (let i = 0; i < r.points.length; i += 2) {
      const dx = r.points[i][0] - x, dy = r.points[i][1] - y;
      if (Math.abs(dx) > P || Math.abs(dy) > P) continue;
      nearest = Math.min(nearest, dx * dx + dy * dy);
    }
  }
  return nearest > P * P * .16 && nearest < P * P * .5;
}
function mortonOrder([x, y]) {
  const X = Math.max(0, Math.min(127, Math.floor(x / 8))), Y = Math.max(0, Math.min(127, Math.floor(y / 8)));
  let order = 0;
  for (let bit = 0; bit < 7; bit++) order |= ((X >> bit) & 1) << (bit * 2) | ((Y >> bit) & 1) << (bit * 2 + 1);
  return order;
}

const layouts = new Map();
export function fingerprint(n) {
  if (!layouts.has(n)) layouts.set(n, buildLayout(n));
  const layout = layouts.get(n), {P, w, ridges, lakeOf, sites, alignment} = layout;
  const marks = fingerprintMarks(n);
  return {marks, alignment, variantFree: true, render(code, ink) {
    // Breaks: a paper gap of about 70% of a slot between round ridge ends.
    const breaks = new Map();
    for (const s of sites) {
      const centre = s.centers[symbolValue(code, s.index * 2, 2)], half = Math.round((layout.slotLength * .72 + w) / 2 / (P / 14));
      if (!breaks.has(s.ridge)) breaks.set(s.ridge, []);
      breaks.get(s.ridge).push([centre - half, centre + half]);
    }
    const pieces = [];
    for (const ridge of ridges) {
      const lake = lakeOf.get(ridge), cuts = (breaks.get(ridge) ?? []).sort((a, b) => a[0] - b[0]);
      if (lake) cuts.push([lake.from, lake.to]);
      cuts.sort((a, b) => a[0] - b[0]);
      let start = 0;
      for (const [a, b] of cuts) {
        if (a - start >= 1) pieces.push(ridge.points.slice(start, a + 1));
        start = b;
      }
      if (ridge.points.length - 1 - start >= 1) pieces.push(ridge.points.slice(start));
      if (lake) pieces.push([ridge.points[lake.from - 1], ...lake.top, ridge.points[lake.to + 1]], [ridge.points[lake.from - 1], ...lake.bottom, ridge.points[lake.to + 1]]);
    }
    return stroke(pieces.map(p => path(decimate(p))).join(''), w, ink);
  }, read(at, out) {
    for (const s of sites) {
      const scores = s.probes.map(points => {
        let sum = 0, count = 0;
        for (const p of points) { const v = at(...p); if (Number.isFinite(v)) { sum += v; count++; } }
        return count ? -sum / count : NaN;
      });
      strongest(scores, out);
    }
  }};
}
// Ridge polylines are traced finely; every third point is plenty for SVG.
function decimate(points) {
  if (points.length < 7) return points;
  const out = [];
  for (let i = 0; i < points.length; i += 3) out.push(points[i]);
  if (out.at(-1) !== points.at(-1)) out.push(points.at(-1));
  return out;
}
