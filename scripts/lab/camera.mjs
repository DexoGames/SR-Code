// Camera optics, sensor and image signal processor.
import {blank, blurPlane, chromaticAberration, clone, discBlur, gaussian, linearToSrgb, motionBlur, srgbToLinear, toRGBA, veilingGlare, fromRGBA} from './image.mjs';
import {sharp} from '../runtime.mjs';

// Optics act on linear scene light before the sensor clips it.
export function optics(img, {defocus = 0, lens = .5, motion = 0, motionAngle = 0, glare = 0, glareSigma = 40, aberration = 0, vignette = 0}) {
  let out = discBlur(img, defocus);
  out = motionBlur(out, motion, motionAngle);
  out = gaussian(out, lens);
  out = veilingGlare(out, glare, glareSigma);
  out = chromaticAberration(out, aberration);
  if (vignette > 0) {
    const cx = out.w / 2, cy = out.h / 2, r2 = cx * cx + cy * cy;
    for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
      const f = 1 - vignette * ((x - cx) ** 2 + (y - cy) ** 2) / r2;
      for (let k = 0; k < 3; k++) out.c[k][y * out.w + x] *= f;
    }
  }
  return out;
}

// Scene light → raw sensor values. Exposure scales scene light so 1.0 is the
// sensor's full well; anything brighter clips. A Bayer mosaic samples one
// colour per photosite, then photon (shot) and read noise are added.
export function sensor(img, rng, {exposure = 1, shot = .003, read = .004, bayer = true}) {
  const {w, h} = img, raw = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, channel = bayer ? ((y & 1) ? ((x & 1) ? 2 : 1) : ((x & 1) ? 1 : 0)) : -1;
    let v = channel < 0 ? (.2126 * img.c[0][i] + .7152 * img.c[1][i] + .0722 * img.c[2][i]) : img.c[channel][i];
    v *= exposure;
    v += rng.normal() * Math.sqrt(shot * Math.max(0, Math.min(1, v)) + read * read);
    raw[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  if (!bayer) return {w, h, c: [raw, Float32Array.from(raw), Float32Array.from(raw)]};
  return demosaic(raw, w, h);
}

// Bilinear demosaic of an RGGB mosaic. Fine high-contrast detail produces
// the colour fringes and zipper artefacts of real low-cost cameras.
function demosaic(raw, w, h) {
  const out = blank(w, h), at = (x, y) => raw[(y < 0 ? 1 : y >= h ? h - 2 : y) * w + (x < 0 ? 1 : x >= w ? w - 2 : x)];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, even = !(y & 1), evenX = !(x & 1);
    const cross = (at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1)) / 4;
    const diag = (at(x - 1, y - 1) + at(x + 1, y - 1) + at(x - 1, y + 1) + at(x + 1, y + 1)) / 4;
    const horiz = (at(x - 1, y) + at(x + 1, y)) / 2, vert = (at(x, y - 1) + at(x, y + 1)) / 2, self = raw[i];
    let r, g, b;
    if (even && evenX) { r = self; g = cross; b = diag; }
    else if (!even && !evenX) { b = self; g = cross; r = diag; }
    else if (even) { g = self; r = horiz; b = vert; }
    else { g = self; b = horiz; r = vert; }
    out.c[0][i] = r; out.c[1][i] = g; out.c[2][i] = b;
  }
  return out;
}

// The ISP works in gamma-encoded YCbCr: chroma is smoothed heavily, luma
// less so, then an unsharp mask restores apparent crispness (with halos).
export function isp(img, {denoise = .6, chromaDenoise = 1.5, sharpen = .5, sharpenSigma = 1, contrast = 0}) {
  const {w, h} = img, n = w * h, Y = new Float32Array(n), Cb = new Float32Array(n), Cr = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let r = linearToSrgb(img.c[0][i]) / 255, g = linearToSrgb(img.c[1][i]) / 255, b = linearToSrgb(img.c[2][i]) / 255;
    if (contrast) {
      const s = v => v + contrast * (v - .5) * (1 - Math.abs(2 * v - 1));
      r = s(r); g = s(g); b = s(b);
    }
    Y[i] = .299 * r + .587 * g + .114 * b;
    Cb[i] = b - Y[i]; Cr[i] = r - Y[i];
  }
  let luma = blurPlane(Y, w, h, denoise);
  if (sharpen > 0) {
    const soft = blurPlane(luma, w, h, sharpenSigma), sharp = new Float32Array(n);
    for (let i = 0; i < n; i++) sharp[i] = luma[i] + sharpen * (luma[i] - soft[i]);
    luma = sharp;
  }
  const cb = blurPlane(Cb, w, h, chromaDenoise), cr = blurPlane(Cr, w, h, chromaDenoise);
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const y = luma[i], r = y + cr[i], b = y + cb[i], g = (y - .299 * r - .114 * b) / .587;
    data[i * 4] = clamp255(r * 255); data[i * 4 + 1] = clamp255(g * 255); data[i * 4 + 2] = clamp255(b * 255); data[i * 4 + 3] = 255;
  }
  return {data, width: w, height: h};
}
const clamp255 = v => v < 0 ? 0 : v > 255 ? 255 : Math.round(v);

// Video frames are 4:2:0; uploads and messaging apps add JPEG generations.
export async function compress(rgba, {jpeg = 0, chroma420 = true, generations = 1, resize = 0}) {
  let buffer = rgba.data, info = {width: rgba.width, height: rgba.height};
  if (!jpeg && !chroma420 && !resize) return rgba;
  for (let g = 0; g < Math.max(1, generations); g++) {
    let p = sharp(Buffer.from(buffer), {raw: {width: info.width, height: info.height, channels: 4}});
    if (resize && g === 0) p = p.resize({width: Math.round(resize), height: Math.round(resize * info.height / info.width), kernel: 'lanczos3'});
    const quality = jpeg || 97;
    const encoded = await p.removeAlpha().jpeg({quality: Math.round(quality), chromaSubsampling: chroma420 || jpeg ? '4:2:0' : '4:4:4', mozjpeg: false}).toBuffer();
    const decoded = await sharp(encoded).ensureAlpha().raw().toBuffer({resolveWithObject: true});
    buffer = decoded.data; info = decoded.info;
  }
  return {data: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.length), width: info.width, height: info.height};
}

// A file that never went through a camera: a digital image resized and
// recompressed by apps along the way.
export async function digitalCopy(rgba, {resize, jpeg, generations = 1}) {
  return compress(rgba, {resize, jpeg, generations, chroma420: true});
}

export {fromRGBA, toRGBA, clone, srgbToLinear};
