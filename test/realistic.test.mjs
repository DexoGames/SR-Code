import test from 'node:test';
import assert from 'node:assert/strict';
import {TYPES} from '../src/format.js';
import {hash} from '../scripts/lab/capture.mjs';
import {scenarios} from '../scripts/lab/scenarios.mjs';
import {runTasks} from '../scripts/lab/pool.mjs';

// Simulated captures from `npm run lab` that must keep reading. Each is a
// fixed seed: the same phone, distance, light and damage every run. They were
// chosen from captures that pass, so a failure here is a regression.
const everyStyle = ['monitor-phone', 'print-laser', 'crop-edge', 'chat-app', 'screenshot', 'colours'];
const firstPass = {0: {'print-laser': 1}, 2: {'crop-edge': 1}};
const fingerprint = [['phone-webcam', 0], ['phone-webcam', 1], ['print-inkjet', 0], ['print-faded', 0], ['low-light', 1], ['sticker', 0], ['stain-crease', 0], ['glossy-glare', 0]];
const cases = [];
for (let style = 0; style < TYPES.length; style++) for (const id of everyStyle) cases.push([style, id, firstPass[style]?.[id] ?? 0]);
for (const [id, trial] of fingerprint) cases.push([4, id, trial]);

test('Realistic captures keep reading: screens, prints, damage and sharing', async () => {
  const tasks = cases.map(([style, id, trial]) => ({kind: 'scenario', id, style, trial, size: scenarios.find(s => s.id === id).size ?? 0, seed: hash('scenario', id, trial)}));
  const rows = await runTasks(tasks);
  assert.equal(rows.filter(r => r.wrong).length, 0, 'a capture decoded to the wrong message');
  const failed = rows.filter(r => !r.pass).map(r => `${TYPES[r.style].name} · ${r.id} #${r.trial}: ${r.error}`).sort();
  assert.deepEqual(failed, []);
});
