// Capture lab: run every style through simulated real-world captures.
//
//   npm run lab                      full run (about 10 minutes)
//   npm run lab -- --quick           2 trials per cell
//   npm run lab -- --styles=fingerprint,weave --only=phone-webcam,size
//   npm run lab -- --trials=12 --no-sweeps
//
// Writes test-output/lab/report.html, results.json and sample frames.
import {runTasks} from './pool.mjs';
import {availableParallelism} from 'node:os';
import {mkdirSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {TYPES} from '../../src/format.js';
import {hash} from './capture.mjs';
import {scenarios, sweeps} from './scenarios.mjs';
import {report, summarise} from './report.mjs';

const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v ?? true];
}));
const quick = Boolean(args.quick), trials = Number(args.trials ?? (quick ? 2 : 8)), sweepTrials = Number(args['sweep-trials'] ?? (quick ? 2 : 5));
const styles = args.styles ? String(args.styles).split(',').map(id => TYPES.findIndex(t => t.id === id)).filter(i => i >= 0) : TYPES.map((_, i) => i);
const only = args.only ? new Set(String(args.only).split(',')) : null;
const out = resolve(args.out ?? 'test-output/lab'), framesDir = out + '/frames';
mkdirSync(framesDir, {recursive: true});

const tasks = [];
for (const s of scenarios) {
  if (only && !only.has(s.id)) continue;
  for (const style of styles) for (let trial = 0; trial < trials; trial++)
    tasks.push({kind: 'scenario', id: s.id, style, trial, size: s.size ?? 0, seed: hash('scenario', s.id, trial), thumb: trial === 0});
}
if (!args['no-sweeps']) for (const s of sweeps) {
  if (only && !only.has(s.id)) continue;
  s.steps.forEach((value, step) => {
    for (const style of styles) for (let trial = 0; trial < sweepTrials; trial++)
      tasks.push({kind: 'sweep', id: s.id, step, value, style, trial, seed: hash('sweep', s.id, step, trial), thumb: trial === 0});
  });
}
// Situations depend on the trial, not the style: every style faces the same
// distance, angle, lighting and damage, so differences are the design's.

const threads = Math.max(1, Math.min(Number(args.threads ?? availableParallelism() - 1), tasks.length));
const started = Date.now();
console.log(`${tasks.length} captures on ${threads} threads`);
const results = await runTasks(tasks, {threads, framesDir, progress: (done, total) => {
  if (done % 50 === 0 || done === total) process.stdout.write(`\r${done}/${total} · ${Math.round((Date.now() - started) / 1000)} s`);
}});
console.log();

const summary = summarise(results, styles);
for (const row of summary.styles) console.log(`${TYPES[row.style].name.padEnd(14)} score ${String(row.score).padStart(3)}%  ` + row.groups.map(g => `${g.group} ${g.rate}%`).join('  '));
const wrong = results.filter(r => r.wrong).length, crashed = results.filter(r => r.crashed);
if (wrong) console.log(`WARNING: ${wrong} captures decoded to the wrong message`);
if (crashed.length) console.log(`${crashed.length} simulations failed, e.g. ${crashed[0].error}`);
writeFileSync(out + '/results.json', JSON.stringify({createdAt: new Date().toISOString(), trials, sweepTrials, styles, results, summary}, null, 1));
writeFileSync(out + '/report.html', report({results, summary, styles, trials, sweepTrials}));
console.log('Report: ' + out + '/report.html');
