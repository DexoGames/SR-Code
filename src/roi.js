// Find small codes in large frames.
//
// Discovery runs on a copy of the frame reduced to about 850 pixels. A phone
// held at a comfortable distance from a laptop webcam fills only a quarter of
// the frame, so its guide features shrink below the detector's size limits.
// Every style is dense, fine detail on a plainer surround, so rank regions by
// edge density and let the reader try enlarged crops around the strongest.
export function codeRegions(gray, width, height, {limit = 3} = {}) {
  const cell = Math.max(4, Math.round(Math.max(width, height) / 160));
  // Average k × k pixels first: sensor noise cancels while the code's own
  // structure, several pixels across, survives.
  const k = Math.max(1, Math.min(3, Math.round(Math.max(width, height) / 640))), w2 = Math.floor(width / k), h2 = Math.floor(height / k);
  let small = gray;
  if (k > 1) {
    small = new Float32Array(w2 * h2);
    for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
      let sum = 0;
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) sum += gray[(y * k + j) * width + x * k + i];
      small[y * w2 + x] = sum / (k * k);
    }
  }
  const cw = Math.ceil(width / cell), ch = Math.ceil(height / cell), energy = new Float32Array(cw * ch), per = cell / k;
  for (let y = 0; y < h2 - 1; y++) {
    const row = y * w2, cy = Math.min(ch - 1, Math.floor(y / per)) * cw;
    for (let x = 0; x < w2 - 1; x++) {
      const g = small[row + x];
      energy[cy + Math.min(cw - 1, Math.floor(x / per))] += Math.abs(small[row + x + 1] - g) + Math.abs(small[row + x + w2] - g);
    }
  }
  // A 3 × 3 cell average joins the gaps of sparse styles such as Constellation.
  const smooth = new Float32Array(cw * ch);
  let peak = 0;
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    let sum = 0, n = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const xx = x + i, yy = y + j;
      if (xx >= 0 && yy >= 0 && xx < cw && yy < ch) { sum += energy[yy * cw + xx]; n++; }
    }
    smooth[y * cw + x] = sum / n;
    peak = Math.max(peak, sum / n);
  }
  if (!peak) return [];
  // Strong edges find crisp codes. A washed-out screen or faint print keeps
  // only weak texture, so also look a few times above the frame's noise floor,
  // where flat background stays quiet but every style still fills its area.
  const floor = [...smooth].sort((a, b) => a - b)[Math.floor(smooth.length * .5)];
  const thresholds = [peak * .32, Math.min(peak * .32, Math.max(floor * 3.2, per * per * 2))];
  const regions = [];
  for (const threshold of thresholds) {
    const seen = new Uint8Array(cw * ch);
    for (let start = 0; start < smooth.length; start++) {
      if (seen[start] || smooth[start] < threshold) continue;
      const stack = [start];
      seen[start] = 1;
      let x0 = cw, y0 = ch, x1 = 0, y1 = 0, mass = 0, count = 0;
      while (stack.length) {
        const k = stack.pop(), x = k % cw, y = Math.floor(k / cw);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        mass += smooth[k]; count++;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const xx = x + dx, yy = y + dy, kk = yy * cw + xx;
          if (xx < 0 || yy < 0 || xx >= cw || yy >= ch || seen[kk] || smooth[kk] < threshold) continue;
          seen[kk] = 1;
          stack.push(kk);
        }
      }
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      // A code is compact: it fills a fair share of its own bounding box.
      if (w < 5 || h < 5 || count < .3 * w * h || Math.max(w, h) > 3 * Math.min(w, h)) continue;
      const box = {x0: x0 * cell, y0: y0 * cell, x1: (x1 + 1) * cell, y1: (y1 + 1) * cell, score: mass / threshold};
      // The same area found at both levels is kept once.
      const twin = regions.find(r => overlap(r, box) > .5);
      if (!twin) regions.push(box);
      else if (box.score > twin.score) Object.assign(twin, box);
    }
  }
  return regions.sort((a, b) => b.score - a.score).slice(0, limit).map(r => {
    // Square crop with room for the quiet zone and guide features at the edge.
    const side = Math.max(r.x1 - r.x0, r.y1 - r.y0) * 1.5, cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2;
    const x = Math.max(0, Math.round(cx - side / 2)), y = Math.max(0, Math.round(cy - side / 2));
    const w = Math.min(width - x, Math.round(side)), h = Math.min(height - y, Math.round(side));
    return {x, y, w, h, share: w * h / (width * height)};
  });
}
function overlap(a, b) {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (w <= 0 || h <= 0) return 0;
  const area = r => (r.x1 - r.x0) * (r.y1 - r.y0);
  return w * h / Math.min(area(a), area(b));
}

// Copy a crop, enlarging small ones so fine features survive discovery.
export function cropImage(image, {x, y, w, h}, target = 560) {
  const scale = Math.min(2.5, Math.max(1, target / Math.max(w, h)));
  const W = Math.round(w * scale), H = Math.round(h * scale), data = new Uint8ClampedArray(W * H * 4), src = image.data, sw = image.width;
  const channels = src.length / (image.width * image.height);
  // Transparent pixels read as paper, as in grayscale().
  const value = channels === 4 ? (p, k) => src[p + k] * src[p + 3] / 255 + 255 * (1 - src[p + 3] / 255) : (p, k) => src[p + k];
  for (let j = 0; j < H; j++) {
    const fy = Math.max(0, Math.min(h - 1.001, (j + .5) / scale - .5)), iy = Math.floor(fy), dy = fy - iy;
    for (let i = 0; i < W; i++) {
      const fx = Math.max(0, Math.min(w - 1.001, (i + .5) / scale - .5)), ix = Math.floor(fx), dx = fx - ix;
      const a = ((y + iy) * sw + x + ix) * channels, b = a + channels, c = a + sw * channels, d = c + channels, o = (j * W + i) * 4;
      for (let k = 0; k < 3; k++) data[o + k] = value(a, k) * (1 - dx) * (1 - dy) + value(b, k) * dx * (1 - dy) + value(c, k) * (1 - dx) * dy + value(d, k) * dx * dy;
      data[o + 3] = 255;
    }
  }
  // Maps crop pixels back to frame pixels, for outlines and homographies.
  const toFrame = ([u, v]) => [x + u / scale, y + v / scale];
  const frameH = H => [H[0] / scale + x * H[6], H[1] / scale + x * H[7], H[2] / scale + x * H[8], H[3] / scale + y * H[6], H[4] / scale + y * H[7], H[5] / scale + y * H[8], H[6], H[7], H[8]];
  return {image: {data, width: W, height: H}, toFrame, frameH, scale};
}
