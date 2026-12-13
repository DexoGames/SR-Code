// One trial: draw a situation, simulate the capture, read it, grade it.
import {encode, TYPES} from '../../src/format.js';
import {decodeImage} from '../../src/vision.js';
import {sharp} from '../runtime.mjs';
import {rng, simulate} from './capture.mjs';
import {scenarios, sweeps, messages} from './scenarios.mjs';

export function situation(task) {
  const r = rng(task.seed);
  if (task.kind === 'scenario') return scenarios.find(s => s.id === task.id).make(r);
  return sweeps.find(s => s.id === task.id).make(r, task.value);
}

export async function runTrial(task, {framesDir = null} = {}) {
  const text = messages[task.trial % messages.length];
  const code = encode(text, {type: task.style, size: task.size ?? 0, level: task.level ?? 2});
  const params = situation(task);
  const sim = await simulate(code, params, task.seed ^ 0x9e3779b9);
  const started = performance.now();
  let row;
  try {
    const result = decodeImage(sim.image, {camera: sim.camera});
    const pass = result.text === text;
    row = {pass, wrong: !pass};
  } catch (error) {
    row = {pass: false, wrong: false, error: error.message.slice(0, 80)};
  }
  row.ms = Math.round(performance.now() - started);
  row.codePx = Math.round(sim.info.codePx);
  if (framesDir && task.thumb) row.frame = await thumbnail(sim, `${framesDir}/${task.kind}-${task.id}-${task.step ?? 0}-${TYPES[task.style].id}-${task.trial}.jpg`);
  return row;
}

// A crop around the code for the report, at most 420 px.
async function thumbnail(sim, file) {
  const {image, corners} = sim, raw = {raw: {width: image.width, height: image.height, channels: 4}};
  let p = sharp(Buffer.from(image.data.buffer, image.data.byteOffset, image.data.length), raw);
  if (corners) {
    const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]), s = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const left = Math.max(0, Math.floor(Math.min(...xs) - s * .25)), top = Math.max(0, Math.floor(Math.min(...ys) - s * .25));
    const right = Math.min(image.width, Math.ceil(Math.max(...xs) + s * .25)), bottom = Math.min(image.height, Math.ceil(Math.max(...ys) + s * .25));
    if (right - left > 8 && bottom - top > 8) p = p.extract({left, top, width: right - left, height: bottom - top});
  }
  await p.resize(420, 420, {fit: 'inside', withoutEnlargement: true, kernel: 'nearest'}).jpeg({quality: 82}).toFile(file);
  return file.split('/').slice(-2).join('/');
}
