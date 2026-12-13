// Static HTML report for the capture lab.
import {TYPES} from '../../src/format.js';
import {scenarios, sweeps} from './scenarios.mjs';

const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const tone = v => v === null ? 'none' : v >= 90 ? 'good' : v >= 60 ? 'fair' : v >= 30 ? 'poor' : 'bad';
const cell = (v, title = '', href = '') => {
  const body = v === null ? '–' : v + '%';
  return `<td class="${tone(v)}"${title ? ` title="${esc(title)}"` : ''}>${href ? `<a href="${esc(href)}">${body}</a>` : body}</td>`;
};

export function summarise(rows, styles) {
  const rate = list => list.length ? Math.round(100 * list.filter(r => r.pass).length / list.length) : null;
  const scenarioRates = scenarios.filter(s => rows.some(r => r.kind === 'scenario' && r.id === s.id)).map(s => ({
    id: s.id, group: s.group,
    rates: styles.map(style => rate(rows.filter(r => r.kind === 'scenario' && r.id === s.id && r.style === style))),
    ms: styles.map(style => median(rows.filter(r => r.kind === 'scenario' && r.id === s.id && r.style === style && r.pass).map(r => r.ms))),
    px: median(rows.filter(r => r.kind === 'scenario' && r.id === s.id).map(r => r.codePx))
  }));
  const sweepRates = sweeps.filter(s => rows.some(r => r.kind === 'sweep' && r.id === s.id)).map(s => {
    const steps = s.steps.map((value, step) => ({value, rates: styles.map(style => rate(rows.filter(r => r.kind === 'sweep' && r.id === s.id && r.step === step && r.style === style)))}));
    // The limit is the harshest step reached before any step falls under 80%.
    const limits = styles.map((_, k) => {
      let limit = null;
      for (const st of steps) { if (st.rates[k] >= 80) limit = st.value; else break; }
      return limit;
    });
    return {id: s.id, steps, limits};
  });
  const groups = [...new Set(scenarioRates.map(s => s.group))];
  const mean = v => v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
  const styleRows = styles.map((style, k) => ({
    style,
    score: mean(scenarioRates.map(s => s.rates[k]).filter(v => v !== null)),
    groups: groups.map(group => ({group, rate: mean(scenarioRates.filter(s => s.group === group).map(s => s.rates[k]).filter(v => v !== null))}))
  }));
  return {scenarios: scenarioRates, sweeps: sweepRates, styles: styleRows, groups};
}
function median(v) {
  if (!v.length) return null;
  const s = v.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

export function report({results, summary, styles, trials, sweepTrials}) {
  const names = styles.map(s => TYPES[s].name);
  const frame = (kind, id, step, style) => results.find(r => r.kind === kind && r.id === id && (r.step ?? 0) === step && r.style === style && r.frame)?.frame;
  const head = `<tr><th></th>${names.map(n => `<th>${n}</th>`).join('')}</tr>`;

  const overview = `<table class="matrix"><tr><th></th><th>Score</th>${summary.groups.map(g => `<th>${g}</th>`).join('')}<th>Smallest readable</th></tr>${summary.styles.map((row, k) => {
    const size = summary.sweeps.find(s => s.id === 'size')?.limits[k];
    return `<tr><th>${TYPES[row.style].name}</th>${cell(row.score)}${row.groups.map(g => cell(g.rate)).join('')}<td>${size ? size + ' px' : '–'}</td></tr>`;
  }).join('')}</table>`;

  const groups = summary.groups.map(group => {
    const rows = summary.scenarios.filter(s => s.group === group).map(s => {
      const def = scenarios.find(d => d.id === s.id), sample = frame('scenario', s.id, 0, styles[styles.length > 4 ? 4 : 0]);
      return `<tr><th class="scenario">${sample ? `<img loading="lazy" src="${sample}" alt="">` : ''}<b>${esc(def.name)}</b><small>${esc(def.note)}${s.px ? ` Median code width ${s.px} px.` : ''}</small></th>${s.rates.map((v, k) => cell(v, s.ms[k] ? `median read ${s.ms[k]} ms` : '', frame('scenario', s.id, 0, styles[k]) || '')).join('')}</tr>`;
    }).join('');
    return `<h3>${group}</h3><table class="matrix">${head}${rows}</table>`;
  }).join('');

  const sweepTables = summary.sweeps.map(s => {
    const def = sweeps.find(d => d.id === s.id), focus = styles.includes(4) ? 4 : styles[0];
    const thumbs = def.steps.map((_, step) => frame('sweep', s.id, step, focus)).map(f => `<td>${f ? `<a href="${f}"><img loading="lazy" src="${f}" alt=""></a>` : ''}</td>`).join('');
    return `<h3>${esc(def.name)} <small>(${esc(def.unit)})</small></h3><table class="matrix sweep"><tr><th></th>${def.steps.map(v => `<th>${v}</th>`).join('')}<th>Limit</th></tr>
<tr class="thumbs"><th>${TYPES[focus].name}</th>${thumbs}<td></td></tr>
${styles.map((style, k) => `<tr><th>${TYPES[style].name}</th>${s.steps.map(st => cell(st.rates[k])).join('')}<td>${s.limits[k] ?? 'none'}</td></tr>`).join('')}</table>`;
  }).join('');

  const wrong = results.filter(r => r.wrong);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SR Code capture lab</title>
<style>
body{font:14px/1.45 system-ui,sans-serif;margin:24px;color:#1b1b18;background:#f6f5f0;max-width:1400px}
h1{font-size:22px;margin:0 0 4px}h2{margin-top:36px;font-size:18px}h3{font-size:15px;margin:22px 0 6px}
p.meta{color:#666;margin:0 0 18px}
table.matrix{border-collapse:collapse;background:#fff;margin-bottom:8px}
.matrix th,.matrix td{border:1px solid #ddd;padding:5px 9px;text-align:center}
.matrix th.scenario{text-align:left;font-weight:normal;max-width:520px}
.scenario img{float:left;width:72px;height:72px;object-fit:cover;margin:0 10px 0 0;border-radius:3px}
.scenario b{display:block}.scenario small{color:#666}
td a{color:inherit;text-decoration:none}
.good{background:#cfe9cf}.fair{background:#f3ecbf}.poor{background:#f5d3b0}.bad{background:#efb9b2}.none{color:#aaa}
.sweep .thumbs img{width:84px;height:84px;object-fit:cover;display:block}
.warn{background:#efb9b2;padding:8px 12px;border-radius:4px}
details{margin-top:28px}
</style></head><body>
<h1>SR Code capture lab</h1>
<p class="meta">${new Date().toLocaleString('en-GB')} · ${trials} trials per situation, ${sweepTrials} per sweep step · all styles size S, Strong unless stated · every style sees the same situations</p>
${wrong.length ? `<p class="warn">${wrong.length} captures decoded to a wrong message.</p>` : ''}
<h2>Summary</h2>${overview}
<h2>Situations</h2>${groups}
<h2>One factor at a time</h2><p class="meta">From a sharp 450 px photo of a 4 cm laser print. Limit: harshest step before the pass rate first falls under 80%.</p>${sweepTables}
<details><summary>How captures are simulated</summary><ul>
<li>Codes are rendered on a phone screen (the Show code dialog), a monitor with its RGB pixel grid, or paper with printer dot gain, raggedness, streaks and specks.</li>
<li>A pinhole camera views the surface in 3D: distance, tilt, rotation, curvature. Lighting adds gradients, shadows, folds and reflections.</li>
<li>Optics: thin-lens defocus from the focus distance, lens softness, motion blur, veiling glare, chromatic aberration and vignetting, all in linear light.</li>
<li>Sensor: exposure with clipping (bright screens bloom), Bayer mosaic, shot and read noise. ISP: demosaic, noise reduction, sharpening, 4:2:0 chroma, optional JPEG.</li>
<li>Files: exports and screenshots resized and recompressed as chat apps do.</li>
</ul></details>
</body></html>`;
}
