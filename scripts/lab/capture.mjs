// One simulated capture: code → medium (screen or print) → scene → optics →
// sensor → ISP → compression → (optionally) more digital copies.
import {toSVG} from '../../src/render.js';
import {optics, sensor, isp, compress} from './camera.mjs';
import {fromRGBA, hexToLinear, toRGBA, gaussian} from './image.mjs';
import {background, cameraOverlay, displaySurface, nestCode, paperSurface, pose, printCode, rasterSVG, renderFrame, screenReflection} from './scene.mjs';

export function rng(seed) {
  let s = seed >>> 0, spare = null;
  const next = () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    uniform: (a = 0, b = 1) => a + (b - a) * next(),
    chance: p => next() < p,
    pick: list => list[Math.floor(next() * list.length)],
    sign: () => (next() < .5 ? -1 : 1),
    normal() {
      if (spare !== null) { const v = spare; spare = null; return v; }
      let u, v, q;
      do { u = 2 * next() - 1; v = 2 * next() - 1; q = u * u + v * v; } while (q >= 1 || q === 0);
      const m = Math.sqrt(-2 * Math.log(q) / q);
      spare = v * m;
      return u * m;
    }
  };
}
export const hash = (...parts) => {
  let h = 2166136261;
  for (const ch of parts.join('|')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
};

// Screen layout of the app's "Show code" dialog for a viewport in CSS px.
export function screenLayout(codeSVG, {vw = 390, vh = 844, paper = '#ffffff', crop = null}) {
  const dialog = Math.min(.96 * vw, .96 * vh - 90), inner = dialog - 20, unit = 1000 / inner;
  const dialogH = 10 + 30 + 8 + inner + 30 + 10, dx = (vw - dialog) / 2, dy = (vh - dialogH) / 2;
  const codeX = dx + 10, codeY = dy + 48, X = v => (v - codeX) * unit, Y = v => (v - codeY) * unit;
  const screen = [X(0), Y(0), X(vw), Y(vh)];
  const bounds = crop ? [Math.max(screen[0], crop[0]), Math.max(screen[1], crop[1]), Math.min(screen[2], crop[2]), Math.min(screen[3], crop[3])] : screen;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${bounds[0]} ${bounds[1]} ${bounds[2] - bounds[0]} ${bounds[3] - bounds[1]}">
<rect x="${screen[0]}" y="${screen[1]}" width="${screen[2] - screen[0]}" height="${screen[3] - screen[1]}" fill="#111111"/>
<rect x="${X(dx)}" y="${Y(dy)}" width="${dialog * unit}" height="${dialogH * unit}" fill="${paper}"/>
<rect x="${X(dx + dialog - 72)}" y="${Y(dy + 10)}" width="${62 * unit}" height="${28 * unit}" rx="${6 * unit}" fill="#e9e7df" stroke="#bbbbbb" stroke-width="${unit}"/>
<text x="${X(dx + dialog - 41)}" y="${Y(dy + 29)}" font-family="sans-serif" font-size="${13 * unit}" text-anchor="middle" fill="#222222">Close</text>
${nestCode(codeSVG)}
<text x="500" y="${Y(codeY + inner + 22)}" font-family="sans-serif" font-size="${11 * unit}" text-anchor="middle" fill="#555555">SR Code · part 1 of 1</text>
</svg>`;
  return {svg, bounds, screen, cssPerUnit: 1 / unit};
}

// ------------------------------------------------------------ occluders
// Things on the surface, drawn in code units. Fractions refer to the
// nominal 920 × 920 pattern field, as in the existing benchmark.
export function surfaceOccluders(rng, list = []) {
  const parts = [];
  for (const o of list) {
    if (o.kind === 'sticker') {
      const area = o.fraction * 920 * 920, aspect = rng.uniform(.6, 1.6), w = Math.sqrt(area * aspect), h = area / w;
      const [cx, cy] = o.at ?? [rng.uniform(140, 860), rng.uniform(140, 860)];
      const fill = o.color ?? rng.pick(['#fbfaf4', '#f3d34a', '#9fd3c7', '#f6f6f6']);
      parts.push(`<g transform="rotate(${rng.uniform(-35, 35)} ${cx} ${cy})"><rect x="${cx - w / 2 + 4}" y="${cy - h / 2 + 5}" width="${w}" height="${h}" rx="${Math.min(w, h) * .08}" fill="#000" opacity=".18"/><rect x="${cx - w / 2}" y="${cy - h / 2}" width="${w}" height="${h}" rx="${Math.min(w, h) * .08}" fill="${fill}"/></g>`);
    } else if (o.kind === 'scribble') {
      const color = o.color ?? rng.pick(['#1b2a8a', '#111111', '#7a1515']);
      for (let s = 0; s < o.strokes; s++) {
        let x = rng.uniform(0, 1000), y = rng.uniform(0, 1000), d = `M${x} ${y}`;
        for (let k = 0; k < 4; k++) {
          const nx = Math.max(-50, Math.min(1050, x + rng.uniform(-420, 420))), ny = Math.max(-50, Math.min(1050, y + rng.uniform(-420, 420)));
          d += `Q${(x + nx) / 2 + rng.uniform(-150, 150)} ${(y + ny) / 2 + rng.uniform(-150, 150)} ${nx} ${ny}`;
          x = nx; y = ny;
        }
        parts.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="${o.width ?? rng.uniform(5, 11)}" stroke-linecap="round" opacity=".92"/>`);
      }
    } else if (o.kind === 'stain') {
      const r = o.radius ?? rng.uniform(120, 260), cx = rng.uniform(150, 850), cy = rng.uniform(150, 850);
      parts.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="#8a5a2b" opacity="${o.opacity ?? rng.uniform(.12, .28)}"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#6b3f17" stroke-width="${rng.uniform(5, 12)}" opacity="${rng.uniform(.3, .5)}"/>`);
    } else if (o.kind === 'dirt') {
      for (let k = 0; k < o.count; k++) parts.push(`<circle cx="${rng.uniform(0, 1000)}" cy="${rng.uniform(0, 1000)}" r="${rng.uniform(1.5, 6)}" fill="#2a2218" opacity="${rng.uniform(.5, .9)}"/>`);
    } else if (o.kind === 'tape') {
      // Clear tape over a print: faint, glossy band.
      const y = rng.uniform(150, 850), a = rng.uniform(-30, 30);
      parts.push(`<rect x="-200" y="${y - 45}" width="1400" height="90" fill="#ffffff" opacity=".22" transform="rotate(${a} 500 ${y})"/>`);
    }
  }
  return parts.join('');
}

// A thumb or fingertip between camera and code, in camera pixels.
function thumbSVG(rng, quad, {fraction, tone}) {
  const center = quad.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0]);
  const side = Math.sqrt(Math.abs(polygonArea(quad))), edge = Math.floor(rng.uniform(0, 4));
  const a = quad[edge], b = quad[(edge + 1) % 4], t = rng.uniform(.2, .8), p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  let nx = center[0] - p[0], ny = center[1] - p[1];
  const len = Math.hypot(nx, ny); nx /= len; ny /= len;
  const width = side * rng.uniform(.2, .3), depth = Math.max(4, fraction * side * side / width);
  const tip = [p[0] + nx * depth, p[1] + ny * depth], base = [p[0] - nx * side * 1.5, p[1] - ny * side * 1.5];
  const angle = Math.atan2(ny, nx) * 180 / Math.PI, length = Math.hypot(tip[0] - base[0], tip[1] - base[1]);
  const skin = tone ?? rng.pick(['#e0ac8c', '#c68b67', '#8d5a3c', '#5a3825', '#f1c7a8']);
  return `<defs><linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${skin}" stop-opacity="1"/><stop offset=".5" stop-color="${skin}"/><stop offset="1" stop-color="#3a2a22"/></linearGradient></defs>
<g transform="translate(${base[0]} ${base[1]}) rotate(${angle})"><rect x="0" y="${-width / 2}" width="${length}" height="${width}" rx="${width / 2}" fill="url(#t)"/><ellipse cx="${length - width * .35}" cy="0" rx="${width * .22}" ry="${width * .3}" fill="#f3d6c6" opacity=".35"/></g>`;
}
function handSVG(rng, quad, tone) {
  // Fingers wrapped round the lower part of a phone; not over the code.
  const skin = tone ?? rng.pick(['#e0ac8c', '#c68b67', '#8d5a3c', '#f1c7a8']);
  const [p0, p1, p2, p3] = quad, bottom = [(p2[0] + p3[0]) / 2, (p2[1] + p3[1]) / 2], width = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  return `<ellipse cx="${bottom[0]}" cy="${bottom[1] + width * .9}" rx="${width * .7}" ry="${width * .55}" fill="${skin}"/>` +
    [-1, 1].map(s => `<ellipse cx="${(s < 0 ? p3[0] : p2[0]) + s * width * .05}" cy="${bottom[1] + width * .2}" rx="${width * .12}" ry="${width * .3}" fill="${skin}"/>`).join('');
}
const polygonArea = q => q.reduce((s, p, i) => s + p[0] * q[(i + 1) % 4][1] - q[(i + 1) % 4][0] * p[1], 0) / 2;

// ------------------------------------------------------------ simulate
// The thin-lens blur circle for a camera focused at `focus` mm.
export function defocusRadius({aperture, focus}, f, distance) {
  return .5 * aperture * f * Math.abs(1 / distance - 1 / focus);
}

export async function simulate(code, p, seed) {
  const r = rng(seed), started = performance.now();
  const ink = p.ink ?? '#171714', paper = p.paper ?? '#ffffff';
  if (p.medium === 'file') return fileCopy(code, p, {ink, paper});
  const cam = p.camera, frame = {w: cam.w, h: cam.h, fov: cam.fov};
  let surface, body = null, codeMM, bg, overlayShapes = '', P;

  if (p.medium === 'phone' || p.medium === 'monitor') {
    const d = p.display, layout = screenLayout(toSVG(code, {ink, paper}), {vw: d.viewport[0], vh: d.viewport[1], paper, crop: d.crop});
    const mmPerUnit = layout.cssPerUnit * d.mmPerCSS;
    codeMM = 1000 * mmPerUnit;
    P = pose({frame, ...p.pose, mmPerUnit});
    const devicePxPerUnit = layout.cssPerUnit * d.dpr;
    const texPxPerUnit = d.subpixels && P.scale > devicePxPerUnit * .6 ? devicePxPerUnit * 3 : Math.min(devicePxPerUnit, P.scale * 2.2);
    surface = await displaySurface(layout.svg, layout.bounds, {devicePxPerUnit, texPxPerUnit, brightness: 1, subpixels: d.subpixels});
    screenReflection(surface, {veil: d.veil ?? 0, glare: d.glare ?? null});
    const bezel = (d.bezelMM ?? 4) / mmPerUnit, s = layout.screen;
    body = d.crop
      ? {bounds: [s[0], s[1], s[2], s[3]], radius: 0, color: Array(3).fill(.0056 + (d.veil ?? 0))}
      : {bounds: [s[0] - bezel, s[1] - bezel, s[2] + bezel, s[3] + bezel], radius: bezel * 2.2, color: [.018, .018, .02]};
    bg = await background(frame, r, {brightness: p.room ?? .15, palette: 'room'});
    const quad = [[0, 0], [1000, 0], [1000, 1000], [0, 1000]].map(c => P.forward(...c));
    if (p.medium === 'phone' && p.hand !== false) {
      const phoneQuad = [[s[0], s[1]], [s[2], s[1]], [s[2], s[3]], [s[0], s[3]]].map(c => P.forward(...c));
      overlayShapes += handSVG(r, phoneQuad);
    }
    if (p.thumb) overlayShapes += thumbSVG(r, quad, p.thumb);
  } else if (p.medium === 'print') {
    const pr = p.print;
    codeMM = pr.mm;
    const inkAlbedo = hexToLinear(pr.ink ?? '#171714').map(v => Math.max(v, pr.inkFloor ?? .035)), paperAlbedo = hexToLinear(pr.paper ?? '#f4f2ec');
    const albedo = await printCode(toSVG(code), r, {...pr, inkAlbedo, paperAlbedo});
    P = pose({frame, ...p.pose, mmPerUnit: pr.mm / 1000});
    const texPxPerUnit = Math.min(albedo.w / 1000, P.scale * 2.2);
    surface = await paperSurface(albedo, r, {margin: pr.margin ?? 220, texPxPerUnit, paperAlbedo, overlaySVG: surfaceOccluders(r, p.occluders), light: p.light ?? {}});
    bg = await background(frame, r, {brightness: p.room ?? .3, palette: 'desk'});
    const quad = [[0, 0], [1000, 0], [1000, 1000], [0, 1000]].map(c => P.forward(...c));
    if (p.thumb) overlayShapes += thumbSVG(r, quad, p.thumb);
  } else throw Error('Unknown medium ' + p.medium);

  const overlay = overlayShapes ? await cameraOverlay(frame, overlayShapes, p.skinLight ?? (p.medium === 'print' ? .55 : .2)) : null;
  let scene = renderFrame({frame, pose: P, surface, body, background: bg, overlay, supersample: p.display?.subpixels ? 5 : 3});
  const defocus = cam.defocus ?? defocusRadius(cam, P.f, p.pose.distance);
  scene = optics(scene, {defocus, lens: cam.lens, motion: cam.motion ?? 0, motionAngle: cam.motionAngle ?? 0, glare: cam.glare ?? .02, glareSigma: cam.glareSigma ?? frame.w / 30, aberration: cam.aberration ?? .4, vignette: cam.vignette ?? .2});
  const raw = sensor(scene, r, {exposure: cam.exposure, shot: cam.shot, read: cam.read, bayer: cam.bayer !== false});
  let image = isp(raw, cam.isp ?? {});
  image = await compress(image, {jpeg: cam.jpeg ?? 0, chroma420: true});
  if (p.copy) image = await compress(image, {resize: p.copy.resize, jpeg: p.copy.jpeg, generations: p.copy.generations});
  if (p.invert) invertInPlace(image);
  const corners = [[0, 0], [1000, 0], [1000, 1000], [0, 1000]].map(c => P.forward(...c));
  const codePx = Math.sqrt(Math.abs(polygonArea(corners))) * (p.copy?.resize ? p.copy.resize / cam.w : 1);
  return {image, camera: p.use !== 'file', info: {codePx, codeMM, defocus, ms: performance.now() - started}, corners};
}

function invertInPlace(image) {
  for (let i = 0; i < image.data.length; i += 4) for (let k = 0; k < 3; k++) image.data[i + k] = 255 - image.data[i + k];
}

// A digital file: an export or screenshot resized and recompressed by apps.
async function fileCopy(code, p, {ink, paper}) {
  const f = p.file, svg = f.screenshot
    ? screenLayout(toSVG(code, {ink, paper}), {vw: 390, vh: 844, paper}).svg
    : toSVG(code, {ink, paper});
  const native = f.screenshot ? [1170, 2532] : [f.width ?? 968, f.width ?? 968];
  let raster = await rasterSVG(svg, native[0], native[1]);
  if (f.blur) {
    const blurred = toRGBA(gaussian(fromRGBA(raster), f.blur));
    raster = blurred;
  }
  let image = await compress({data: new Uint8Array(raster.data.buffer, raster.data.byteOffset, raster.data.length), width: raster.width, height: raster.height}, {resize: f.resize, jpeg: f.jpeg, generations: f.generations ?? 1, chroma420: true});
  if (p.invert) invertInPlace(image);
  const screen = screenLayout('', {}).bounds, codePx = f.screenshot ? (f.resize ?? native[0]) * 1000 / (screen[2] - screen[0]) : (f.resize ?? native[0]);
  return {image, camera: false, info: {codePx}, corners: null};
}
