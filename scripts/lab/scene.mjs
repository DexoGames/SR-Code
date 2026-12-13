// Physical scene: a code on a phone screen or printed paper, posed in 3D in
// front of a pinhole camera, with lighting, occluders and background clutter.
//
// Surface coordinates are code units: the code's own 1000-unit drawing plane,
// so (0,0)–(1000,1000) is the exported image whatever the physical size.
import {sharp} from '../runtime.mjs';
import {blank, bilinear, blurPlane, fromRGBA, hexToLinear, shrink} from './image.mjs';

const svgBody = svg => svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
export function nestCode(svg, x = 0, y = 0, size = 1000) {
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 1000 1000">${svgBody(svg)}</svg>`;
}

export async function rasterSVG(svg, width, height = width) {
  const {data, info} = await sharp(Buffer.from(svg), {density: 72, limitInputPixels: false})
    .resize(Math.round(width), Math.round(height), {fit: 'fill'}).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  return {data, width: info.width, height: info.height};
}

// ---------------------------------------------------------------- geometry
const rotation = (yaw, pitch, roll) => {
  const [a, b, c] = [yaw, pitch, roll].map(d => d * Math.PI / 180);
  const Ry = [[Math.cos(a), 0, Math.sin(a)], [0, 1, 0], [-Math.sin(a), 0, Math.cos(a)]];
  const Rx = [[1, 0, 0], [0, Math.cos(b), -Math.sin(b)], [0, Math.sin(b), Math.cos(b)]];
  const Rz = [[Math.cos(c), -Math.sin(c), 0], [Math.sin(c), Math.cos(c), 0], [0, 0, 1]];
  const mul = (A, B) => A.map(r => B[0].map((_, j) => r.reduce((s, v, k) => s + v * B[k][j], 0)));
  return mul(Rz, mul(Rx, Ry));
};

// A pinhole camera looks along +z. The surface is a plane, or a cylinder
// whose axis runs along the code's vertical (a bottle or a curled sheet).
export function pose({frame, distance, offset = [0, 0], yaw = 0, pitch = 0, roll = 0, mmPerUnit, cylinder = 0, mirror = false}) {
  const f = frame.w / 2 / Math.tan(frame.fov * Math.PI / 360), cx = frame.w / 2, cy = frame.h / 2;
  const R = rotation(yaw, pitch, roll);
  const C = [offset[0] * distance / f, offset[1] * distance / f, distance];
  const local = (u, v) => {
    const x = (u - 500) * mmPerUnit, y = (v - 500) * mmPerUnit;
    if (!cylinder) return [x, y, 0];
    const a = x / cylinder;
    return [cylinder * Math.sin(a), y, cylinder * (1 - Math.cos(a))];
  };
  const forward = (u, v) => {
    const [x, y, z] = local(u, v);
    const P = [0, 1, 2].map(i => C[i] + R[i][0] * x + R[i][1] * y + R[i][2] * z);
    if (P[2] < 1) return [NaN, NaN];
    const px = f * P[0] / P[2];
    return [cx + (mirror ? -px : px), cy + f * P[1] / P[2]];
  };
  // Inverse: start from the planar homography, polish with Newton steps.
  const corners = [[0, 0], [1000, 0], [1000, 1000], [0, 1000]];
  const H = homography(corners.map(c => [forward(...c), c]));
  const solve = (x, y) => {
    let [u, v] = apply(H, x, y);
    if (!cylinder) return [u, v];
    for (let k = 0; k < 4; k++) {
      const [a, b] = forward(u, v), [a1, b1] = forward(u + 1, v), [a2, b2] = forward(u, v + 1);
      const j11 = a1 - a, j12 = a2 - a, j21 = b1 - b, j22 = b2 - b, det = j11 * j22 - j12 * j21;
      if (!Number.isFinite(det) || Math.abs(det) < 1e-9) break;
      const ex = x - a, ey = y - b;
      u += (j22 * ex - j12 * ey) / det; v += (-j21 * ex + j11 * ey) / det;
    }
    return [u, v];
  };
  // A curved surface maps smoothly, so solve on a 4-px grid and interpolate.
  let grid = null;
  const step = 4, gw = Math.ceil(frame.w / step) + 2, gh = Math.ceil(frame.h / step) + 2;
  const inverse = !cylinder ? (x, y) => apply(H, x, y) : (x, y) => {
    if (!grid) {
      grid = new Float64Array(gw * gh * 2);
      for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
        const [u, v] = solve(i * step, j * step);
        grid[(j * gw + i) * 2] = u; grid[(j * gw + i) * 2 + 1] = v;
      }
    }
    const gx = Math.max(0, Math.min(gw - 1.001, x / step)), gy = Math.max(0, Math.min(gh - 1.001, y / step));
    const i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j, k = (j * gw + i) * 2, r = k + gw * 2;
    return [
      grid[k] * (1 - fx) * (1 - fy) + grid[k + 2] * fx * (1 - fy) + grid[r] * (1 - fx) * fy + grid[r + 2] * fx * fy,
      grid[k + 1] * (1 - fx) * (1 - fy) + grid[k + 3] * fx * (1 - fy) + grid[r + 1] * (1 - fx) * fy + grid[r + 3] * fx * fy
    ];
  };
  const [x0, y0] = forward(500, 500), [x1] = forward(501, 500), [, y2] = forward(500, 501);
  const scale = Math.sqrt(Math.abs((x1 - x0) * (y2 - y0))) || Math.abs(x1 - x0);
  return {forward, inverse, scale, f, depth: distance};
}

function homography(pairs) {
  const A = [], b = [];
  for (const [[x, y], [u, v]] of pairs) {
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const n = 8, M = A.map((r, i) => r.concat(b[i]));
  for (let j = 0; j < n; j++) {
    let k = j;
    for (let r = j + 1; r < n; r++) if (Math.abs(M[r][j]) > Math.abs(M[k][j])) k = r;
    [M[k], M[j]] = [M[j], M[k]];
    const p = M[j][j];
    for (let c = j; c <= n; c++) M[j][c] /= p;
    for (let r = 0; r < n; r++) if (r !== j) { const q = M[r][j]; for (let c = j; c <= n; c++) M[r][c] -= q * M[j][c]; }
  }
  return M.map(r => r[n]).concat(1);
}
const apply = (H, x, y) => {
  const z = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / z, (H[3] * x + H[4] * y + H[5]) / z];
};

// ---------------------------------------------------------------- media
// A rendered surface: radiance texels over a rectangle of code units.
export function surfaceFrom(img, bounds) {
  return {img, bounds, sx: img.w / (bounds[2] - bounds[0]), sy: img.h / (bounds[3] - bounds[1])};
}

// An emissive display. Below about three texels per device pixel the pixel
// grid cannot be resolved by the camera and the panel acts as a smooth image.
export async function displaySurface(svg, bounds, {devicePxPerUnit, texPxPerUnit, brightness = 1, subpixels = false}) {
  const W = bounds[2] - bounds[0], H = bounds[3] - bounds[1];
  const deviceW = Math.max(8, Math.round(W * devicePxPerUnit)), deviceH = Math.max(8, Math.round(H * devicePxPerUnit));
  const device = fromRGBA(await rasterSVG(svg, deviceW, deviceH));
  let img;
  if (subpixels && texPxPerUnit > devicePxPerUnit * 2.5) {
    // RGB stripe panel: three emitters per pixel with a dark matrix between.
    // Sampled procedurally; the camera's supersampling integrates it.
    for (const p of device.c) for (let i = 0; i < p.length; i++) p[i] *= brightness * 3 / (.76 * .88);
    const scale = devicePxPerUnit, rgb = [0, 0, 0];
    return {bounds, img: device, sx: deviceW / W, sy: deviceH / H, reflect: null, sampler(u, v) {
      const dx = (u - bounds[0]) * scale, dy = (v - bounds[1]) * scale;
      const i = Math.min(deviceW - 1, Math.max(0, Math.floor(dx))), j = Math.min(deviceH - 1, Math.max(0, Math.floor(dy)));
      const fy = dy - Math.floor(dy), fx = (dx - Math.floor(dx)) * 3, k = Math.min(2, Math.floor(fx)), f = fx - k;
      rgb[0] = rgb[1] = rgb[2] = 0;
      if (fy > .06 && fy < .94 && f > .12 && f < .88) rgb[k] = device.c[k][j * deviceW + i];
      return rgb;
    }};
  } else if (texPxPerUnit < devicePxPerUnit) {
    img = shrink(device, Math.max(8, Math.round(W * texPxPerUnit)), Math.max(8, Math.round(H * texPxPerUnit)));
  } else img = device;
  for (const p of img.c) for (let i = 0; i < p.length; i++) p[i] *= brightness;
  return surfaceFrom(img, bounds);
}

// Printing: rasterise at the device's native dots, spread or lose ink at the
// edges (with raggedness), optionally binarise (thermal/label printers) and
// add toner streaks. Returns an albedo image of the code area.
export async function printCode(codeSVG, rng, {mm, dpi = 600, spreadUM = 0, raggedUM = 0, binarize = false, streaks = 0, inkAlbedo, paperAlbedo, specks = 0}) {
  // codeSVG must be the default dark-on-white export; colours are applied here.
  const px = Math.max(64, Math.round(mm / 25.4 * dpi)), umPerPx = mm * 1000 / px;
  const lum = fromRGBA(await rasterSVG(codeSVG, px));
  const n = px * px, cover = new Float32Array(n), inkDefault = hexToLinear('#171714')[1];
  for (let i = 0; i < n; i++) {
    const y = .2126 * lum.c[0][i] + .7152 * lum.c[1][i] + .0722 * lum.c[2][i];
    cover[i] = Math.max(0, Math.min(1, (1 - y) / (1 - inkDefault)));
  }
  let out = cover;
  if (spreadUM || raggedUM || binarize) {
    // Blur then threshold moves every edge by `spread` along its normal.
    const spread = spreadUM / umPerPx, sigma = Math.max(.8, Math.abs(spread) * .9, raggedUM / umPerPx * .6);
    const blurred = blurPlane(cover, px, px, sigma);
    let noise = null;
    if (raggedUM > 0) {
      noise = new Float32Array(n);
      for (let i = 0; i < n; i++) noise[i] = rng.normal();
      noise = blurPlane(noise, px, px, Math.max(.7, raggedUM / umPerPx * .5));
      let s = 0; for (let i = 0; i < n; i++) s += noise[i] * noise[i];
      const norm = Math.sqrt(n / s);
      for (let i = 0; i < n; i++) noise[i] *= norm * .12;
    }
    const z = spread / sigma, threshold = .5 * erfc(z / Math.SQRT2);
    out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const v = blurred[i] + (noise ? noise[i] : 0) - threshold;
      out[i] = binarize ? (v > 0 ? 1 : 0) : Math.max(0, Math.min(1, v * 4 + .5));
    }
  }
  if (streaks > 0) {
    // Worn drums and low toner leave faint bands down the page.
    const bands = Array.from({length: 4}, () => ({x: rng.uniform(0, px), w: rng.uniform(.02, .08) * px, d: rng.uniform(.3, 1) * streaks}));
    for (let x = 0; x < px; x++) {
      let f = 1;
      for (const b of bands) f *= 1 - b.d * Math.exp(-(((x - b.x) / b.w) ** 2));
      for (let y = 0; y < px; y++) out[y * px + x] *= f;
    }
  }
  if (specks > 0) {
    // Toner scatter and dust: isolated dots in the paper areas.
    for (let k = 0; k < specks; k++) {
      const x = Math.floor(rng.uniform(0, px)), y = Math.floor(rng.uniform(0, px)), r = Math.max(1, Math.round(rng.uniform(15, 60) / umPerPx));
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (i * i + j * j <= r * r && x + i >= 0 && y + j >= 0 && x + i < px && y + j < px) out[(y + j) * px + x + i] = Math.max(out[(y + j) * px + x + i], .85);
    }
  }
  const img = blank(px, px);
  for (let k = 0; k < 3; k++) for (let i = 0; i < n; i++) img.c[k][i] = paperAlbedo[k] + (inkAlbedo[k] - paperAlbedo[k]) * out[i];
  return img;
}
function erfc(x) {
  const z = Math.abs(x), t = 1 / (1 + .5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (.37409196 + t * (.09678418 + t * (-.18628806 + t * (.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-.82215223 + t * .17087277)))))))));
  return x >= 0 ? r : 2 - r;
}

// A printed sheet: paper albedo with fibre mottle, the printed code pasted
// in, then anything stuck or spilled on the paper, then the lighting.
export async function paperSurface(codeAlbedo, rng, {margin = 260, texPxPerUnit, paperAlbedo, overlaySVG = '', light = {}}) {
  const bounds = [-margin, -margin * rng.uniform(.8, 1.3), 1000 + margin * rng.uniform(.8, 1.4), 1000 + margin * rng.uniform(.9, 1.6)];
  const W = bounds[2] - bounds[0], H = bounds[3] - bounds[1], tw = Math.round(W * texPxPerUnit), th = Math.round(H * texPxPerUnit);
  const code = shrinkOrKeep(codeAlbedo, Math.round(1000 * texPxPerUnit));
  const img = blank(tw, th);
  const mottle = lowFrequencyNoise(rng, tw, th, Math.max(2, 6 * texPxPerUnit));
  for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
    const i = y * tw + x, u = bounds[0] + (x + .5) / texPxPerUnit, v = bounds[1] + (y + .5) / texPxPerUnit;
    const m = 1 + .025 * mottle[i];
    let a;
    if (u >= 0 && v >= 0 && u < 1000 && v < 1000) a = [0, 1, 2].map(k => bilinear(code.c[k], code.w, code.h, u / 1000 * code.w, v / 1000 * code.h));
    else a = paperAlbedo;
    for (let k = 0; k < 3; k++) img.c[k][i] = a[k] * m;
  }
  if (overlaySVG) await compositeOverlay(img, overlaySVG, bounds);
  applyLight(img, bounds, light, rng);
  return surfaceFrom(img, bounds);
}
function shrinkOrKeep(img, size) {
  return size < img.w ? shrink(img, size, size) : img;
}
function lowFrequencyNoise(rng, w, h, sigma) {
  const n = new Float32Array(w * h);
  for (let i = 0; i < n.length; i++) n[i] = rng.normal();
  const b = blurPlane(n, w, h, sigma);
  let s = 0; for (let i = 0; i < b.length; i++) s += b[i] * b[i];
  const norm = Math.sqrt(b.length / Math.max(s, 1e-9));
  for (let i = 0; i < b.length; i++) b[i] *= norm;
  return b;
}

// Overlays are drawn in code units with real alpha, then blended in linear light.
async function compositeOverlay(img, overlay, bounds) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${bounds[0]} ${bounds[1]} ${bounds[2] - bounds[0]} ${bounds[3] - bounds[1]}">${overlay}</svg>`;
  const {data} = await sharp(Buffer.from(svg)).resize(img.w, img.h, {fit: 'fill'}).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  for (let i = 0; i < img.w * img.h; i++) {
    const a = data[i * 4 + 3] / 255;
    if (!a) continue;
    for (let k = 0; k < 3; k++) img.c[k][i] = img.c[k][i] * (1 - a) + hexByteToLinear(data[i * 4 + k]) * a;
  }
}
const hexByteToLinear = v => { const x = v / 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; };

// Illumination over the surface: a gradient across the sheet, an optional
// soft shadow (a phone or hand between lamp and paper), a fold whose two
// faces catch different light, and a specular reflection on glossy stock.
function applyLight(img, bounds, {gradient = 0, gradientAngle = 0, shadow = null, crease = null, glare = null, ambient = 1}, rng) {
  const {w, h} = img, W = bounds[2] - bounds[0], H = bounds[3] - bounds[1];
  const gx = Math.cos(gradientAngle), gy = Math.sin(gradientAngle);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = bounds[0] + (x + .5) * W / w, v = bounds[1] + (y + .5) * H / h;
    let light = ambient * (1 + gradient * (((u - 500) * gx + (v - 500) * gy) / 700));
    if (shadow) {
      const d = (u - shadow.p[0]) * shadow.n[0] + (v - shadow.p[1]) * shadow.n[1];
      light *= 1 - shadow.depth * smooth(d / shadow.soft);
    }
    if (crease) {
      const d = (u - crease.p[0]) * crease.n[0] + (v - crease.p[1]) * crease.n[1];
      light *= d > 0 ? crease.side : 1;
      light *= 1 - crease.line * Math.exp(-((d / crease.width) ** 2));
    }
    let add = 0;
    if (glare) {
      const dx = (u - glare.p[0]) / glare.rx, dy = (v - glare.p[1]) / glare.ry;
      add = glare.strength * Math.exp(-((dx * dx + dy * dy) ** 1.5));
    }
    for (let k = 0; k < 3; k++) img.c[k][y * w + x] = img.c[k][y * w + x] * light + add;
  }
  void rng;
}
const smooth = t => t <= -1 ? 0 : t >= 1 ? 1 : .5 + .5 * Math.sin(t * Math.PI / 2);

// Light reflected from the glass of a display: a uniform veil plus the soft
// image of a lamp or window.
export function screenReflection(surface, {veil = 0, glare = null}) {
  const reflect = (u, v) => {
    let add = veil;
    if (glare) {
      const dx = (u - glare.p[0]) / glare.rx, dy = (v - glare.p[1]) / glare.ry;
      add += glare.strength * Math.exp(-((dx * dx + dy * dy) ** 1.4));
    }
    return add;
  };
  if (surface.sampler) {
    const base = surface.sampler;
    surface.sampler = (u, v) => {
      const rgb = base(u, v), add = reflect(u, v);
      rgb[0] += add; rgb[1] += add; rgb[2] += add * 1.05;
      return rgb;
    };
    return surface;
  }
  const {img, bounds} = surface, W = bounds[2] - bounds[0], H = bounds[3] - bounds[1];
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    const add = reflect(bounds[0] + (x + .5) * W / img.w, bounds[1] + (y + .5) * H / img.h);
    for (let k = 0; k < 3; k++) img.c[k][y * img.w + x] += add * (k === 2 ? 1.05 : 1);
  }
  return surface;
}

// ---------------------------------------------------------------- composition
// Integrate scene radiance over each camera pixel with k×k samples.
export function renderFrame({frame, pose: P, surface, body = null, background, overlay = null, supersample = 3}) {
  const {w, h} = frame, out = blank(w, h), {img, bounds, sx, sy, sampler} = surface;
  // Only pixels near the projected surface need the full treatment.
  const outline = [];
  const B = body ? body.bounds : bounds;
  for (let t = 0; t <= 40; t++) {
    const s = t / 40;
    outline.push(P.forward(B[0] + (B[2] - B[0]) * s, B[1]), P.forward(B[2], B[1] + (B[3] - B[1]) * s), P.forward(B[2] - (B[2] - B[0]) * s, B[3]), P.forward(B[0], B[3] - (B[3] - B[1]) * s));
  }
  const finite = outline.filter(p => p.every(Number.isFinite));
  const x0 = Math.max(0, Math.floor(Math.min(...finite.map(p => p[0])) - 2)), x1 = Math.min(w, Math.ceil(Math.max(...finite.map(p => p[0])) + 2));
  const y0 = Math.max(0, Math.floor(Math.min(...finite.map(p => p[1])) - 2)), y1 = Math.min(h, Math.ceil(Math.max(...finite.map(p => p[1])) + 2));
  for (let k = 0; k < 3; k++) out.c[k].set(background.c[k]);
  const k2 = supersample * supersample, sample = [0, 0, 0];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    let r = 0, g = 0, b = 0, hits = 0;
    for (let j = 0; j < supersample; j++) for (let i = 0; i < supersample; i++) {
      const [u, v] = P.inverse(x + (i + .5) / supersample, y + (j + .5) / supersample);
      if (u >= bounds[0] && v >= bounds[1] && u < bounds[2] && v < bounds[3]) {
        if (sampler) {
          const rgb = sampler(u, v);
          sample[0] = rgb[0]; sample[1] = rgb[1]; sample[2] = rgb[2];
        } else {
          const tx = (u - bounds[0]) * sx, ty = (v - bounds[1]) * sy;
          sample[0] = bilinear(img.c[0], img.w, img.h, tx, ty); sample[1] = bilinear(img.c[1], img.w, img.h, tx, ty); sample[2] = bilinear(img.c[2], img.w, img.h, tx, ty);
        }
      } else if (body && inRounded(u, v, body.bounds, body.radius)) {
        sample[0] = body.color[0]; sample[1] = body.color[1]; sample[2] = body.color[2];
      } else continue;
      r += sample[0]; g += sample[1]; b += sample[2]; hits++;
    }
    if (!hits) continue;
    const i = y * w + x, f = hits / k2;
    out.c[0][i] = out.c[0][i] * (1 - f) + r / k2;
    out.c[1][i] = out.c[1][i] * (1 - f) + g / k2;
    out.c[2][i] = out.c[2][i] * (1 - f) + b / k2;
  }
  if (overlay) for (let i = 0; i < w * h; i++) {
    const a = overlay.alpha[i];
    if (a) for (let k = 0; k < 3; k++) out.c[k][i] = out.c[k][i] * (1 - a) + overlay.c[k][i] * a;
  }
  return out;
}
function inRounded(u, v, b, r) {
  if (u < b[0] || v < b[1] || u > b[2] || v > b[3]) return false;
  const dx = Math.max(b[0] + r - u, 0, u - (b[2] - r)), dy = Math.max(b[1] + r - v, 0, v - (b[3] - r));
  return dx * dx + dy * dy <= r * r;
}

// Something between the camera and the code: a thumb, a finger, a hand.
// Drawn in camera pixels with alpha, in linear radiance.
export async function cameraOverlay(frame, svgShapes, radiance = 1) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${frame.w}" height="${frame.h}" viewBox="0 0 ${frame.w} ${frame.h}">${svgShapes}</svg>`;
  const {data} = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer({resolveWithObject: true});
  const n = frame.w * frame.h, img = blank(frame.w, frame.h), alpha = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    alpha[i] = data[i * 4 + 3] / 255;
    for (let k = 0; k < 3; k++) img.c[k][i] = hexByteToLinear(data[i * 4 + k]) * radiance;
  }
  return {...img, alpha};
}

// Room or desk behind the code: soft gradients, furniture edges, text-like
// marks and round objects that a detector could mistake for features.
export async function background(frame, rng, {brightness = .3, clutter = 1, palette = 'room'}) {
  const {w, h} = frame, shapes = [];
  const base = palette === 'desk' ? ['#8a7a68', '#6d6152', '#b9b1a3', '#40454a'] : ['#5b5f66', '#7d766c', '#3a3d42', '#a39a8c'];
  const pick = list => list[Math.floor(rng.uniform(0, list.length))];
  shapes.push(`<defs><linearGradient id="g" x1="0" y1="0" x2="${rng.uniform(0, 1)}" y2="1"><stop offset="0" stop-color="${pick(base)}"/><stop offset="1" stop-color="${pick(base)}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/>`);
  const count = Math.round(14 * clutter);
  for (let i = 0; i < count; i++) {
    const kind = rng.uniform(0, 1), x = rng.uniform(-.1, 1.1) * w, y = rng.uniform(-.1, 1.1) * h, s = rng.uniform(.05, .35) * w;
    const fill = pick(['#2b2b2b', '#d8d2c4', '#7b5e45', '#4d6273', '#9e9e9e', '#c9b38f', '#1d2a33', '#efe9dc']);
    if (kind < .35) shapes.push(`<rect x="${x}" y="${y}" width="${s}" height="${s * rng.uniform(.2, 1.5)}" fill="${fill}" opacity="${rng.uniform(.4, 1)}" transform="rotate(${rng.uniform(-30, 30)} ${x} ${y})"/>`);
    else if (kind < .55) shapes.push(`<ellipse cx="${x}" cy="${y}" rx="${s / 3}" ry="${s / 4}" fill="${fill}" opacity="${rng.uniform(.4, 1)}"/>`);
    else if (kind < .8) shapes.push(`<path d="M${x} ${y}q${rng.uniform(-1, 1) * s} ${rng.uniform(-1, 1) * s} ${rng.uniform(-1, 1) * s * 2} ${rng.uniform(-1, 1) * s}" stroke="${fill}" stroke-width="${rng.uniform(1, 8)}" fill="none"/>`);
    else {
      // Rows of glyph-like marks (book spines, a keyboard, printed text).
      const rows = 2 + Math.floor(rng.uniform(0, 4));
      for (let r = 0; r < rows; r++) for (let c = 0; c < 12; c++) if (rng.uniform(0, 1) < .8)
        shapes.push(`<rect x="${x + c * s / 10}" y="${y + r * s / 8}" width="${s / 16}" height="${s / 13}" rx="${s / 60}" fill="${fill}"/>`);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${shapes.join('')}</svg>`;
  const img = fromRGBA(await rasterSVG(svg, w, h));
  let mean = 0;
  for (let i = 0; i < w * h; i++) mean += .2126 * img.c[0][i] + .7152 * img.c[1][i] + .0722 * img.c[2][i];
  mean /= w * h;
  for (const p of img.c) for (let i = 0; i < p.length; i++) p[i] *= brightness / Math.max(mean, .01);
  return img;
}

export {hexToLinear};
