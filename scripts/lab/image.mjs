// Linear-light RGB float images for the capture simulator.
//
// Every physical stage (emission, reflection, optics, exposure, sensor noise)
// works on linear light. Gamma, sharpening and compression happen afterwards,
// as they do in a camera's image signal processor.

const LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const v = i / 255;
  LINEAR[i] = v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
}
export const srgbToLinear = v => LINEAR[Math.max(0, Math.min(255, Math.round(v)))];
export function linearToSrgb(v) {
  if (!(v > 0)) return 0;
  if (v >= 1) return 255;
  return 255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055);
}
// Colours in this project are written as sRGB hex; physical stages need linear.
export function hexToLinear(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => LINEAR[v]);
}

export function blank(w, h, fill = [0, 0, 0]) {
  const c = fill.map(v => new Float32Array(w * h).fill(v));
  return {w, h, c};
}
export const clone = img => ({w: img.w, h: img.h, c: img.c.map(p => Float32Array.from(p))});

export function fromRGBA({data, width, height}) {
  const img = blank(width, height), n = width * height, channels = data.length / n;
  for (let i = 0; i < n; i++) {
    const alpha = channels === 4 ? data[i * 4 + 3] / 255 : 1;
    for (let k = 0; k < 3; k++) img.c[k][i] = LINEAR[data[i * channels + k]] * alpha + (1 - alpha);
  }
  return img;
}

// Gamma-encoded 8-bit RGBA, as a browser canvas would hand it to the reader.
export function toRGBA(img) {
  const n = img.w * img.h, data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) data[i * 4 + k] = Math.round(linearToSrgb(img.c[k][i]));
    data[i * 4 + 3] = 255;
  }
  return {data, width: img.w, height: img.h};
}

export function luminance(img) {
  const n = img.w * img.h, y = new Float32Array(n), [r, g, b] = img.c;
  for (let i = 0; i < n; i++) y[i] = .2126 * r[i] + .7152 * g[i] + .0722 * b[i];
  return y;
}

// Bilinear sample of one plane; coordinates are pixel centres at integer + .5.
export function bilinear(p, w, h, x, y) {
  x -= .5; y -= .5;
  if (x < 0) x = 0; else if (x > w - 1) x = w - 1;
  if (y < 0) y = 0; else if (y > h - 1) y = h - 1;
  const i = Math.min(w - 2, Math.floor(x)), j = Math.min(h - 2, Math.floor(y));
  const dx = x - i, dy = y - j, k = j * w + i;
  return p[k] * (1 - dx) * (1 - dy) + p[k + 1] * dx * (1 - dy) + p[k + w] * (1 - dx) * dy + p[k + w + 1] * dx * dy;
}

function convolveRows(src, dst, w, h, kernel, radius) {
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        const xx = x + k < 0 ? 0 : x + k >= w ? w - 1 : x + k;
        sum += src[row + xx] * kernel[k + radius];
      }
      dst[row + x] = sum;
    }
  }
}
function convolveColumns(src, dst, w, h, kernel, radius) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        const yy = y + k < 0 ? 0 : y + k >= h ? h - 1 : y + k;
        sum += src[yy * w + x] * kernel[k + radius];
      }
      dst[y * w + x] = sum;
    }
  }
}
function boxPass(src, dst, w, h, r, horizontal) {
  const lines = horizontal ? h : w, length = horizontal ? w : h, step = horizontal ? 1 : w, scale = 1 / (2 * r + 1);
  for (let line = 0; line < lines; line++) {
    const base = horizontal ? line * w : line;
    const at = i => src[base + (i < 0 ? 0 : i >= length ? length - 1 : i) * step];
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += at(i);
    for (let i = 0; i < length; i++) {
      dst[base + i * step] = sum * scale;
      sum += at(i + r + 1) - at(i - r);
    }
  }
}

// Exact separable Gaussian for small sigma, three box passes otherwise.
export function blurPlane(p, w, h, sigma) {
  if (!(sigma > .05)) return p;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  if (sigma < 2.5) {
    const radius = Math.ceil(sigma * 3.2), kernel = new Float32Array(2 * radius + 1);
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += kernel[k + radius] = Math.exp(-k * k / (2 * sigma * sigma));
    for (let k = 0; k < kernel.length; k++) kernel[k] /= sum;
    convolveRows(p, tmp, w, h, kernel, radius);
    convolveColumns(tmp, out, w, h, kernel, radius);
    return out;
  }
  const ideal = Math.sqrt(12 * sigma * sigma / 3 + 1), lower = Math.floor(ideal) - (Math.floor(ideal) % 2 ? 0 : 1);
  const count = Math.round((12 * sigma * sigma - 3 * lower * lower - 12 * lower - 9) / (-4 * lower - 4));
  let a = Float32Array.from(p), b = tmp;
  for (let pass = 0; pass < 3; pass++) {
    const r = ((pass < count ? lower : lower + 2) - 1) / 2;
    boxPass(a, b, w, h, r, true);
    boxPass(b, out, w, h, r, false);
    a.set(out);
  }
  return out;
}
export function gaussian(img, sigma) {
  return {w: img.w, h: img.h, c: img.c.map(p => blurPlane(p, img.w, img.h, sigma))};
}

// Direct 2D convolution with a small explicit kernel {size, weights}.
export function convolve(img, kernel) {
  const {w, h} = img, r = (kernel.size - 1) / 2, taps = [];
  for (let j = 0; j < kernel.size; j++) for (let i = 0; i < kernel.size; i++) {
    const weight = kernel.weights[j * kernel.size + i];
    if (weight > 1e-5) taps.push([i - r, j - r, weight]);
  }
  if (taps.length === 1) return img;
  const out = blank(w, h);
  for (let k = 0; k < 3; k++) {
    const src = img.c[k], dst = out.c[k];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let sum = 0;
      for (const [dx, dy, weight] of taps) {
        const xx = x + dx < 0 ? 0 : x + dx >= w ? w - 1 : x + dx;
        const yy = y + dy < 0 ? 0 : y + dy >= h ? h - 1 : y + dy;
        sum += src[yy * w + xx] * weight;
      }
      dst[y * w + x] = sum;
    }
  }
  return out;
}

// Defocus spreads a point into a uniform disc (the image of the aperture).
// Coverage is antialiased so fractional radii change the kernel smoothly.
export function discKernel(radius) {
  const r = Math.max(0, radius), size = 2 * Math.ceil(r + .5) + 1, c = (size - 1) / 2, weights = new Float32Array(size * size);
  let sum = 0;
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let covered = 0;
    for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) {
      const x = i - c + (a + .5) / 5 - .5, y = j - c + (b + .5) / 5 - .5;
      if (x * x + y * y <= Math.max(r * r, .08)) covered++;
    }
    sum += weights[j * size + i] = covered;
  }
  for (let k = 0; k < weights.length; k++) weights[k] /= sum;
  return {size, weights};
}
// Fast defocus: each row of the antialiased disc kernel becomes a centred
// segment of the same total weight, summed with per-row prefix integrals.
export function discBlur(img, radius) {
  if (!(radius > .3)) return img;
  const kernel = discKernel(radius), size = kernel.size, c = (size - 1) / 2, rows = [];
  let total = 0;
  for (let j = 0; j < size; j++) {
    let length = 0;
    for (let i = 0; i < size; i++) length += kernel.weights[j * size + i];
    if (length > 1e-6) rows.push([j - c, length]);
    total += length;
  }
  // Kernel weights sum to 1; convert each row's share into a length in pixels.
  const unitLength = rows.map(([, l]) => l / total);
  const peak = Math.max(...kernel.weights);
  const lengths = unitLength.map(l => l / peak);
  const {w, h} = img, out = blank(w, h), prefix = new Float64Array(w + 1);
  for (let k = 0; k < 3; k++) {
    const src = img.c[k], dst = out.c[k];
    const F = (row, t) => {
      if (t <= 0) return t * src[row];
      if (t >= w) return prefix[w] + (t - w) * src[row + w - 1];
      const i = Math.floor(t);
      return prefix[i] + (t - i) * src[row + i];
    };
    const acc = new Float64Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      prefix[0] = 0;
      for (let x = 0; x < w; x++) prefix[x + 1] = prefix[x] + src[row + x];
      for (let r = 0; r < rows.length; r++) {
        const yy = y - rows[r][0];
        if (yy < 0 || yy >= h) continue;
        const half = lengths[r] / 2, weight = unitLength[r] / lengths[r];
        for (let x = 0; x < w; x++) acc[yy * w + x] += weight * (F(row, x + .5 + half) - F(row, x + .5 - half));
      }
    }
    // Rows that fell off the image edge: renormalise.
    for (let y = 0; y < h; y++) {
      let share = 0;
      for (let r = 0; r < rows.length; r++) if (y + rows[r][0] >= 0 && y + rows[r][0] < h) share += unitLength[r];
      for (let x = 0; x < w; x++) dst[y * w + x] = acc[y * w + x] / share;
    }
  }
  return out;
}
export function motionBlur(img, length, angle) {
  if (!(length > .3)) return img;
  const n = Math.max(3, Math.ceil(length * 1.5) + 1), dx = Math.cos(angle), dy = Math.sin(angle), {w, h} = img, out = blank(w, h);
  for (let k = 0; k < 3; k++) {
    const src = img.c[k], dst = out.c[k];
    for (let s = 0; s < n; s++) {
      const t = (s / (n - 1) - .5) * length, ox = t * dx, oy = t * dy;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) dst[y * w + x] += bilinear(src, w, h, x + .5 + ox, y + .5 + oy);
    }
    for (let i = 0; i < dst.length; i++) dst[i] /= n;
  }
  return out;
}
// Straight-line camera or subject motion during the exposure.
export function motionKernel(length, angle) {
  const half = Math.max(.01, length / 2), size = 2 * Math.ceil(half + 1) + 1, c = (size - 1) / 2, weights = new Float32Array(size * size);
  const steps = Math.max(8, Math.ceil(length * 6)), dx = Math.cos(angle), dy = Math.sin(angle);
  for (let s = 0; s <= steps; s++) {
    const t = -half + 2 * half * s / steps, x = c + t * dx, y = c + t * dy;
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    weights[j * size + i] += (1 - fx) * (1 - fy);
    weights[j * size + i + 1] += fx * (1 - fy);
    weights[(j + 1) * size + i] += (1 - fx) * fy;
    weights[(j + 1) * size + i + 1] += fx * fy;
  }
  const sum = weights.reduce((a, b) => a + b, 0);
  for (let k = 0; k < weights.length; k++) weights[k] /= sum;
  return {size, weights};
}
export function combineKernels(a, b) {
  const size = a.size + b.size - 1, weights = new Float32Array(size * size);
  for (let j = 0; j < a.size; j++) for (let i = 0; i < a.size; i++) {
    const wa = a.weights[j * a.size + i];
    if (!wa) continue;
    for (let q = 0; q < b.size; q++) for (let p = 0; p < b.size; p++) weights[(j + q) * size + i + p] += wa * b.weights[q * b.size + p];
  }
  return {size, weights};
}

// Area-average resize. Used for downsampling only.
export function shrink(img, w, h) {
  if (w === img.w && h === img.h) return img;
  const out = blank(w, h), sx = img.w / w, sy = img.h / h;
  for (let k = 0; k < 3; k++) {
    const src = img.c[k], dst = out.c[k];
    for (let y = 0; y < h; y++) {
      const y0 = y * sy, y1 = y0 + sy;
      for (let x = 0; x < w; x++) {
        const x0 = x * sx, x1 = x0 + sx;
        let sum = 0, area = 0;
        for (let yy = Math.floor(y0); yy < Math.min(img.h, Math.ceil(y1)); yy++) {
          const fy = Math.min(y1, yy + 1) - Math.max(y0, yy);
          for (let xx = Math.floor(x0); xx < Math.min(img.w, Math.ceil(x1)); xx++) {
            const f = fy * (Math.min(x1, xx + 1) - Math.max(x0, xx));
            sum += src[yy * img.w + xx] * f; area += f;
          }
        }
        dst[y * w + x] = sum / area;
      }
    }
  }
  return out;
}
export function enlarge(img, w, h) {
  const out = blank(w, h);
  for (let k = 0; k < 3; k++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    out.c[k][y * w + x] = bilinear(img.c[k], img.w, img.h, (x + .5) * img.w / w, (y + .5) * img.h / h);
  return out;
}

// Veiling glare: a small share of every bright area's light is scattered
// widely by the lens and sensor stack. This is what makes thin dark lines on
// a bright screen lose contrast before the sensor even clips.
export function veilingGlare(img, share, sigma) {
  if (!(share > 0)) return img;
  const factor = 4, w = Math.max(8, Math.round(img.w / factor)), h = Math.max(8, Math.round(img.h / factor));
  const wide = enlarge(gaussian(shrink(img, w, h), sigma / factor), img.w, img.h), out = clone(img);
  for (let k = 0; k < 3; k++) for (let i = 0; i < out.c[k].length; i++) out.c[k][i] = (1 - share) * img.c[k][i] + share * wide.c[k][i];
  return out;
}

// Lateral chromatic aberration magnifies red and blue slightly differently.
export function chromaticAberration(img, pixels) {
  if (!(Math.abs(pixels) > .05)) return img;
  const out = clone(img), cx = img.w / 2, cy = img.h / 2, half = Math.hypot(cx, cy);
  for (const [k, sign] of [[0, 1], [2, -1]]) {
    const scale = 1 + sign * pixels / half;
    for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++)
      out.c[k][y * img.w + x] = bilinear(img.c[k], img.w, img.h, cx + (x + .5 - cx) / scale, cy + (y + .5 - cy) / scale);
  }
  return out;
}
