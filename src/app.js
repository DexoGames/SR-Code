import { EXTENT, FIELD } from './patterns/common.js';
import { TYPES, SIZES, LEVELS, plan, encode, encodeSequence, assemble } from './format.js';
import { toNativeSVG, geometry } from './render.js';
import { startCounting } from './dexo-count.js';

startCounting('sr');

const $ = id => document.getElementById(id);
const state = { type: 0, size: 0, level: 2, codes: [], part: 0, file: null, fileName: '', stream: null, base: null, decoded: null, parts: new Map() };
const textEncoder = new TextEncoder();
const previewActions = ['test-code', 'download-png', 'download-svg', 'show-code'].map($);
let previewBlob, previewURL, generationTimer, formatKey, compareLoaded = false;
let reader, job = 0, busy = false, queued = null, damageTimer, cameraTimer, capturing=false, burstCanvases=null, trackedRegion=null;

function options(select, values, selected) {
  values.forEach((value, i) => select.add(new Option(value, i)));
  select.value = selected;
}
options($('size'), SIZES.map(s => s.name), state.size);
options($('level'), LEVELS.map(l => l.name), state.level);
options($('compare-level'), LEVELS.map(l => l.name), state.level);

function icon(type) {
  const art = [
    '<path d="M2 16Q2 9 9 9T23 2M2 30Q2 23 9 23T23 16T30 9"/>',
    '<ellipse cx="10" cy="18" rx="7.5" ry="9" fill="currentColor"/><path d="M22 9l1 -1m4 6 1 -1m-7 6 1 -1m4 6 1 -1" stroke-width="5"/>',
    '<path d="M3 14Q4 4 13 5Q21 3 27 10Q34 19 26 25Q22 31 14 28Q4 28 3 14ZM6 9l7 5m6-9-2 6m10-1-5 5m7 7-9-4m-5 10 1-7m-11-1 5-2"/>',
    '<path d="M7 22C-2 19 3 7 10 7C17 7 28 18 24 26C20 33 8 28 8 20C8 12 19 3 25 7C32 10 29 20 22 21C17 22 12 20 10 18"/>',
    '<path d="M3 23C0 8 12 0 21 4C30 8 32 22 25 29M5 27C1 12 11 5 18 7C27 9 29 22 22 27M9 28C5 20 8 11 14 11C22 9 26 21 20 24M13 26C9 22 10 15 15 15C19 14 23 20 18 21"/>',
    '<path d="M3 21l8-14 10 12 8-9M11 7l4 20 6-8"/><g fill="currentColor"><circle cx="3" cy="21" r="2"/><circle cx="11" cy="7" r="3"/><circle cx="21" cy="19" r="2.5"/><circle cx="29" cy="10" r="2"/><circle cx="15" cy="27" r="2"/></g>'
  ];
  return `<svg aria-hidden="true" viewBox="-1 -1 34 34" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">${art[type]}</svg>`;
}
TYPES.forEach((type, i) => {
  const button = document.createElement('button');
  button.className = 'format-option';
  button.innerHTML = icon(i) + `<span>${type.name}</span>`;
  button.setAttribute('aria-pressed', String(i === state.type));
  button.onclick = () => { state.type = i; generate(); };
  $('format-options').append(button);
});

function setTab(name) {
  for (const button of document.querySelectorAll('[data-tab]')) {
    const active = button.dataset.tab === name;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
    $('panel-' + button.dataset.tab).hidden = !active;
  }
  if (name !== 'read') stopCamera();
  if (name === 'compare' && !compareLoaded) loadComparison();
}
document.querySelector('nav').setAttribute('role', 'tablist');
for (const button of document.querySelectorAll('[data-tab]')) {
  button.onclick = () => setTab(button.dataset.tab);
  button.onkeydown = e => {
    const tabs = [...document.querySelectorAll('[data-tab]')], i = tabs.indexOf(button);
    const next = e.key === 'ArrowRight' ? (i + 1) % 3 : e.key === 'ArrowLeft' ? (i + 2) % 3 : e.key === 'Home' ? 0 : e.key === 'End' ? 2 : -1;
    if (next >= 0) { e.preventDefault(); setTab(tabs[next].dataset.tab); tabs[next].focus(); }
  };
}

function dl(element, pairs) {
  element.replaceChildren();
  for (const [key, value] of pairs) {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = key; dd.textContent = value; element.append(dt, dd);
  }
}
function updateFormatDetails(p) {
  const key = `${state.type}/${state.size}/${state.level}`;
  if (key === formatKey) return;
  formatKey = key;
  [...$('format-options').children].forEach((b, i) => b.setAttribute('aria-pressed', String(i === state.type)));
  $('format-description').textContent = TYPES[state.type].probe + ' ' + TYPES[state.type].risk;
  $('preview-name').textContent = `${TYPES[state.type].name.toUpperCase()} / ${SIZES[state.size].name}`;
  const count=p.grid*p.grid, g=geometry(state.size);
  const features=[`${count} yarn turns`,'Single and merged pebbles',`${count/4} coral cups`,`${count/2} braid crossings`,`${count/2} ridge sections`,`${Math.ceil(count*.345)} movable stars`];
  dl($('format-stats'), [['Payload per code', `${p.capacity} bytes`], ['Encoded bits', p.total * 8], ['Physical features', features[state.type]], ['Parity bytes', `${p.parity} / ${p.total}`], ['Export size', `${g.width} × ${g.width} px`]]);
}
function generate() {
  clearTimeout(generationTimer);
  state.size = Number($('size').value);
  state.level = Number($('level').value);
  const payload = state.file ?? textEncoder.encode($('message').value);
  const p = plan(state.type, state.size, state.level);
  $('byte-count').textContent = `${payload.length} / ${p.capacity} bytes`;
  updateFormatDetails(p);
  try {
    const opts = { type: state.type, size: state.size, level: state.level, binary: !!state.file };
    state.codes = $('split').checked ? encodeSequence(payload, opts) : [encode(payload, opts)];
    state.part = 0;
  } catch (error) {
    showGenerationError('Message exceeds this size.', error.message + ' Choose a larger size or enable splitting.');
    return;
  }
  showCode();
}
function showGenerationError(status, message) {
  state.codes = [];
  releasePreview();
  $('preview-status').textContent = status;
  $('preview-status').hidden = false;
  $('make-error').textContent = message;
  $('make-error').hidden = false;
  $('parts-control').hidden = true;
  for (const button of previewActions) button.disabled = true;
}
function releasePreview() {
  if (previewURL) URL.revokeObjectURL(previewURL);
  previewURL = undefined;
  previewBlob = undefined;
  $('preview-image').removeAttribute('src');
  $('preview-image').hidden = true;
}
function showCode() {
  try {
    const svg = toNativeSVG(state.codes[state.part]);
    releasePreview();
    previewBlob = new Blob([svg], { type: 'image/svg+xml' });
    previewURL = URL.createObjectURL(previewBlob);
    $('preview-image').src = previewURL;
    $('preview-image').hidden = false;
  } catch (error) {
    console.error(error);
    showGenerationError('Could not generate this code.', 'Try another visual language or size.');
    return;
  }
  $('preview-status').hidden = true;
  $('make-error').hidden = true;
  $('parts-control').hidden = state.codes.length < 2;
  $('part-counter').textContent = `${state.part + 1} / ${state.codes.length}`;
  $('part-prev').disabled = state.part === 0; $('part-next').disabled = state.part === state.codes.length - 1;
  for (const button of previewActions) button.disabled = false;
}
$('message').addEventListener('input', () => {
  clearTimeout(generationTimer);
  for (const button of previewActions) button.disabled = true;
  $('parts-control').hidden = true;
  generationTimer = setTimeout(generate, 100);
});
for (const id of ['size', 'level', 'split']) $(id).addEventListener('change', generate);
$('part-prev').onclick = () => { state.part--; showCode(); };
$('part-next').onclick = () => { state.part++; showCode(); };
$('encode-file').onclick = () => $('payload-file').click();
$('payload-file').onchange = async e => {
  const file = e.target.files[0]; if (!file) return;
  if (file.size > 26000) { $('make-error').hidden = false; $('make-error').textContent = 'This prototype supports files up to 26 KB across multiple codes.'; return; }
  state.file = new Uint8Array(await file.arrayBuffer()); state.fileName = file.name;
  $('file-name').textContent = file.name; $('clear-file').hidden = false; $('message').disabled = true; generate();
};
$('clear-file').onclick = () => {
  state.file = null; state.fileName = ''; $('payload-file').value = ''; $('file-name').textContent = '';
  $('clear-file').hidden = true; $('message').disabled = false; generate();
};
function download(blob, name) {
  const a = document.createElement('a'), url = URL.createObjectURL(blob); a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function codeName() { return `sr-${TYPES[state.type].id}-${SIZES[state.size].name.toLowerCase()}${state.codes.length > 1 ? '-' + (state.part + 1) : ''}`; }
function canvas(width, height = width) { const c = document.createElement('canvas'); c.width = width; c.height = height; return c; }
async function imageCanvas(blob) {
  const url = URL.createObjectURL(blob), image = new Image();
  try {
    image.src = url; await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw Error('This image has no dimensions.');
    const scale = Math.min(1, 3600 / Math.max(image.naturalWidth, image.naturalHeight));
    const c = canvas(Math.round(image.naturalWidth * scale), Math.round(image.naturalHeight * scale));
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(image, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(url); }
}
const saveCanvas = (c, name) => c.toBlob(blob => blob && download(blob, name), 'image/png');
$('download-svg').onclick = () => download(previewBlob, codeName() + '.svg');
$('download-png').onclick = async () => {
  const name = codeName() + '.png';
  saveCanvas(await imageCanvas(previewBlob), name);
};
$('test-code').onclick = async () => {
  stopCamera(); state.base = await imageCanvas(previewBlob);
  resetDamage(); setTab('read'); $('damage-controls').hidden = false; $('damage-controls').open = true; applyDamage();
};

function clearResult() {
  state.decoded = null; document.querySelector('.scan-result').classList.remove('success', 'failure');
  for (const id of ['decoded-text', 'copy-result', 'open-result', 'save-payload', 'scan-details']) $(id).hidden = true;
}
function invalidateReading() { job++; queued = null; }
function scan(c, camera = false) {
  if(!camera){clearResult(); $('scan-status').textContent = 'Reading…'; $('scan-message').textContent = 'Locating the pattern and verifying its message.';}
  const ctx = c.getContext('2d', { willReadFrequently: true }), image = ctx.getImageData(0, 0, c.width, c.height);
  const request = { id: ++job, image: { data: image.data, width: image.width, height: image.height }, camera };
  if (busy) queued = request; else sendScan(request);
}
function sendScan(request) {
  busy = true;
  $('scan-busy').hidden = false;
  try {
    if (!reader) {
      reader = new Worker(new URL(SR_READER_WORKER_PATH, import.meta.url));
      reader.onmessage = handleScan;
      reader.onerror = readerUnavailable;
    }
    reader.postMessage(request, request.frames ? request.frames.map(f=>f.image.data.buffer) : [request.image.data.buffer]);
  } catch (error) {
    console.error(error);
    readerUnavailable();
  }
}
function handleScan({ data }) {
  busy = false;
  $('scan-busy').hidden = true;
  if (data.id === job) {
    if(data.frameIndex!==undefined&&burstCanvases?.id===data.id){state.base=burstCanvases.frames[data.frameIndex];showCameraFrame(state.base);}
    const outline=data.result?.outline??data.outline;if(outline)trackedRegion={outline,width:data.width,height:data.height,at:performance.now()};
    if (data.error) {
      if (!state.stream) {
        document.querySelector('.scan-result').classList.add('failure'); $('scan-status').textContent = 'No verified read.';
        $('scan-message').textContent = data.error + ' Try a larger, sharper image or reduce the damage.';
      } else { $('scan-status').textContent = data.found>=3 ? 'Code located.' : 'Looking for a code…'; $('scan-message').textContent = data.error; drawCameraOutline(data.outline,data.width,data.height); }
    } else {
      showResult(data.result); if(state.stream)drawCameraOutline(data.result.outline,data.width,data.height);
      if (state.stream && data.result.parts === 1) stopCamera();
    }
  }
  if (queued) { const next = queued; queued = null; sendScan(next); }
}
function readerUnavailable() {
  if (reader) reader.terminate();
  reader = null;
  busy = false;
  invalidateReading();
  stopCamera();
  $('scan-busy').hidden = true;
  $('scan-status').textContent = 'Reader unavailable.';
  $('scan-message').textContent = 'Try opening the image again or reload the page.';
}
function showResult(result) {
  clearResult();
  $('scan-details').hidden = false;
  dl($('scan-stats'), [['Format', TYPES[result.type].name], ['Size / protection', `${SIZES[result.size].name} / ${LEVELS[result.level].name}`], ['Alignment', result.registration || 'whole shape'], ['Shape variant', (result.variant ?? 0) + 1], ['Changed codewords', result.corrected], ['Erased codewords', result.erasures], ['Reader time', `${Math.round(result.elapsedMs)} ms`]]);
  let decoded = result;
  if (result.parts > 1) {
    const key = `${result.group}:${result.parts}:${result.totalLength}:${result.binary}`;
    if (!state.parts.has(key)) state.parts.set(key, new Map());
    const parts = state.parts.get(key); parts.set(result.part, result); $('clear-parts').hidden = false;
    if (parts.size < result.parts) {
      $('scan-status').textContent = `${parts.size} of ${result.parts} parts.`;
      $('scan-message').textContent = `Part ${result.part + 1} verified. Read the remaining codes to assemble the message.`; return;
    }
    try { decoded = { ...result, ...assemble([...parts.values()]) }; }
    catch (error) { $('scan-status').textContent = 'Parts do not match.'; $('scan-message').textContent = error.message; return; }
    if (state.stream) stopCamera();
  }
  state.decoded = decoded; document.querySelector('.scan-result').classList.add('success');
  $('scan-status').textContent = 'Message recovered.';
  $('scan-message').textContent = `${decoded.data.length} bytes · checksum verified${result.parts > 1 ? ' · all parts assembled' : ''}`;
  $('save-payload').hidden = false;
  if (decoded.text !== null) {
    $('decoded-text').textContent = decoded.text || '(empty message)'; $('decoded-text').hidden = false; $('copy-result').hidden = false;
    try { const url = new URL(decoded.text); if (['http:', 'https:'].includes(url.protocol)) { $('open-result').href = url.href; $('open-result').hidden = false; } } catch { /* Plain text is not a link. */ }
  }
}
$('copy-result').onclick = async () => {
  try { await navigator.clipboard.writeText(state.decoded.text); $('copy-result').textContent = 'Copied'; setTimeout(() => $('copy-result').textContent = 'Copy', 1500); }
  catch { $('scan-message').textContent = 'Select the decoded message to copy it.'; }
};
$('save-payload').onclick = () => download(new Blob([state.decoded.data], { type: state.decoded.text === null ? 'application/octet-stream' : 'text/plain;charset=utf-8' }), state.decoded.text === null ? 'sr-payload.bin' : 'sr-message.txt');
$('clear-parts').onclick = () => { state.parts.clear(); $('clear-parts').hidden = true; clearResult(); $('scan-status').textContent = 'Parts cleared.'; $('scan-message').textContent = 'Read another code to start a new message.'; };

async function openImage(file) {
  if (!file) return; stopCamera(); invalidateReading();
  try {
    if (file.size > 25 * 1024 * 1024) throw Error('Choose an image smaller than 25 MB.');
    state.base = await imageCanvas(file); $('damage-controls').hidden = true;
    showCanvas(state.base); scan($('scan-canvas')); setTab('read');
  } catch (error) { clearResult(); $('scan-status').textContent = 'Could not open image.'; $('scan-message').textContent = error.message; }
}
$('choose-image').onclick = () => $('image-file').click();
$('image-file').onchange = e => { openImage(e.target.files[0]); e.target.value = ''; };
for (const name of ['dragenter', 'dragover']) $('drop-zone').addEventListener(name, e => { e.preventDefault(); $('drop-zone').classList.add('drag-over'); });
for (const name of ['dragleave', 'drop']) $('drop-zone').addEventListener(name, e => { e.preventDefault(); $('drop-zone').classList.remove('drag-over'); if (name === 'drop') openImage(e.dataTransfer.files[0]); });
function showCanvas(source) {
  const c = $('scan-canvas'); c.width = source.width; c.height = source.height; c.getContext('2d').drawImage(source, 0, 0);
  c.hidden = false; $('scan-placeholder').hidden = true; $('camera').hidden = true; $('camera-guide').hidden = true;
}
function resetDamage() { for (const id of ['cover', 'crop', 'rotation', 'blur']) $(id).value = 0; }
function applyDamage() {
  if (!state.base || $('damage-controls').hidden) return;
  stopCamera(); invalidateReading();
  const cover = Number($('cover').value) / 100, crop = Number($('crop').value) / 100, angle = Number($('rotation').value), blur = Number($('blur').value);
  $('cover-output').textContent = `${Math.round(cover * 100)}%`; $('crop-output').textContent = `${Math.round(crop * 100)}%`;
  $('rotation-output').textContent = `${angle}°`; $('blur-output').textContent = `${blur} px`;
  const base = state.base, marked = canvas(base.width, base.height), m = marked.getContext('2d'); m.drawImage(base, 0, 0);
  const side = Math.sqrt(cover) * base.width * FIELD / EXTENT;
  m.fillStyle = '#fff'; m.fillRect((base.width - side) / 2, (base.height - side) / 2, side, side);
  const cut = Math.floor(base.width * crop), size = base.width - cut, rad = angle * Math.PI / 180, extent = Math.ceil(size * (Math.abs(Math.sin(rad)) + Math.abs(Math.cos(rad))));
  const out = canvas(extent), ctx = out.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, extent, extent);
  ctx.translate(extent / 2, extent / 2); ctx.rotate(rad); ctx.filter = blur ? `blur(${blur}px)` : 'none';
  ctx.drawImage(marked, cut, cut, size, size, -size / 2, -size / 2, size, size);
  showCanvas(out); scan($('scan-canvas'));
}
for (const id of ['cover', 'crop', 'rotation', 'blur']) $(id).oninput = () => { invalidateReading(); clearTimeout(damageTimer); damageTimer = setTimeout(applyDamage, 140); };
$('reset-damage').onclick = () => { resetDamage(); applyDamage(); };
$('save-test-image').onclick = () => saveCanvas($('scan-canvas'), 'sr-damage-test.png');

function stopCamera() {
  if (!state.stream) return;
  state.stream.getTracks().forEach(t => t.stop()); state.stream = null; clearTimeout(cameraTimer);
  $('camera').srcObject = null; $('camera').hidden = true; $('camera-guide').hidden = true;
  $('stop-camera').hidden = true; $('start-camera').hidden = false; $('camera-overlay').hidden=true; $('save-camera-frame').hidden=true;
  if ($('scan-canvas').width > 0 && state.base) $('scan-canvas').hidden = false; else $('scan-placeholder').hidden = false;
}
$('stop-camera').onclick = () => { invalidateReading(); stopCamera(); $('scan-busy').hidden = true; };
$('start-camera').onclick = async () => {
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw Error('Camera access needs HTTPS or localhost and a supported browser.');
    stopCamera(); invalidateReading(); clearResult(); trackedRegion=null;
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1440 } }, audio: false });
    if ($('panel-read').hidden) { stream.getTracks().forEach(t => t.stop()); return; }
    state.stream = stream;
    try{const track=stream.getVideoTracks()[0],caps=track.getCapabilities?.();if(caps?.focusMode?.includes('continuous'))await track.applyConstraints({advanced:[{focusMode:'continuous'}]});}catch{}
    $('scan-status').textContent='Looking for a code…'; $('scan-message').textContent='Show the full pattern and bring it into focus.';
    $('camera').srcObject = stream; await $('camera').play();
    $('camera').hidden = false; $('scan-canvas').hidden = true; $('scan-placeholder').hidden = true; $('camera-guide').hidden = true; $('camera-overlay').hidden=false;
    $('damage-controls').hidden = true; $('start-camera').hidden = true; $('stop-camera').hidden = false; $('save-camera-frame').hidden=false;
    const frame = async () => {
      if (!state.stream) return;
      if (!busy && !capturing && $('camera').videoWidth) {
        capturing=true; const streamAtStart=state.stream,frames=[];
        try{
          for(let i=0;i<3;i++){
            if(i)await new Promise(resolve=>setTimeout(resolve,45));
            if(state.stream!==streamAtStart)return;
            const v=$('camera'),scale=Math.min(1,2560/v.videoWidth),c=canvas(Math.round(v.videoWidth*scale),Math.round(v.videoHeight*scale));
            c.getContext('2d').drawImage(v,0,0,c.width,c.height);frames.push(c);
          }
          state.base=frames[0];showCameraFrame(frames[0]);
          const id=++job;burstCanvases={id,frames};
          sendScan({id,camera:true,frames:frames.map(c=>{const quality=frameSharpness(c),pixels=c.getContext('2d').getImageData(0,0,c.width,c.height);return{quality,image:{data:pixels.data,width:c.width,height:c.height}};})});
        }finally{capturing=false;}
      }
      if(state.stream)cameraTimer=setTimeout(frame,180);
    };
    frame();
  } catch (error) { stopCamera(); $('scan-status').textContent = 'Camera unavailable.'; $('scan-message').textContent = error.name === 'NotAllowedError' ? 'Camera permission was declined. You can open an image instead.' : error.message; }
};
function showCameraFrame(c) { const target = $('scan-canvas'); target.width = c.width; target.height = c.height; target.getContext('2d').drawImage(c, 0, 0); }
window.addEventListener('pagehide', stopCamera);
document.addEventListener('visibilitychange', () => { if (document.hidden) stopCamera(); });

function capacityTable() {
  const level = Number($('compare-level').value), table = $('capacity-table');
  table.innerHTML = '<thead><tr><th>Language</th>' + SIZES.map(s => `<th>${s.name}</th>`).join('') + '</tr></thead>';
  const body = table.createTBody();
  TYPES.forEach((t, type) => { const row = body.insertRow(); row.insertCell().textContent = t.name; SIZES.forEach((_, size) => row.insertCell().textContent = `${plan(type, size, level).capacity.toLocaleString()} B`); });
}
$('compare-level').onchange = capacityTable;
function loadComparison() {
  compareLoaded = true;
  capacityTable();
  TYPES.forEach(t => {
    const card=document.createElement('article'), title=document.createElement('h3'), description=document.createElement('p');
    title.textContent=t.name; description.textContent=t.probe;
    card.append(title,description); $('potential-grid').append(card);
  });
  benchmarks('./benchmark.json','benchmark-table','benchmark-method');
  benchmarks('./webcam-benchmark.json','webcam-table','webcam-method');
}
async function benchmarks(path, tableId, methodId) {
  try {
    const response = await fetch(path); if (!response.ok) throw Error(); const report = await response.json();
    $(methodId).textContent = typeof report.method==='string' ? `S size · Strong protection · ${report.samples} messages per condition · synthetic frames` : `${report.method.size} size · ${report.method.level} protection · ${report.method.samplesPerScenario} messages per condition · synthetic images`;
    const table = $(tableId); table.innerHTML = '<thead><tr><th>Condition</th>' + TYPES.map(t => `<th>${t.name}</th>`).join('') + '</tr></thead>';
    const body = table.createTBody();
    report.scenarios.forEach(scenario => {
      const row = body.insertRow(); row.insertCell().textContent = scenario.name;
      TYPES.forEach(t => { const trials = report.results.find(r => r.type === t.id).rows.filter(r => r.scenario === scenario.id), passed = trials.filter(r => r.pass).length, cell = row.insertCell(); cell.textContent = `${passed} / ${trials.length}`; cell.className = passed === trials.length ? 'pass' : 'fail'; });
    });
  } catch { $(methodId).textContent = 'Measured results could not be loaded. Download the report or reload the page.'; }
}
$('scan-status').setAttribute('aria-live', 'polite');
setTab('make'); generate();

function drawCameraOutline(points,width,height){
 const c=$('camera-overlay'),stage=$('drop-zone');c.width=stage.clientWidth;c.height=stage.clientHeight;const ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);if(!points)return;
 const scale=Math.min(c.width/width,c.height/height),ox=(c.width-width*scale)/2,oy=(c.height-height*scale)/2;ctx.strokeStyle='#f06a38';ctx.lineWidth=3;ctx.beginPath();points.forEach(([x,y],i)=>i?ctx.lineTo(ox+x*scale,oy+y*scale):ctx.moveTo(ox+x*scale,oy+y*scale));ctx.closePath();ctx.stroke();
}
$('show-code').onclick=()=>{$('large-image').src=previewURL;$('display-code').showModal();};
$('close-display').onclick=()=>$('display-code').close();
$('display-code').onclose=()=>$('large-image').removeAttribute('src');

$('save-camera-frame').onclick=()=>{if(state.base)saveCanvas(state.base,'sr-camera-frame.png');};

function frameSharpness(source){
 let x=source.width*.1,y=source.height*.1,w=source.width*.8,h=source.height*.8;
 if(trackedRegion&&performance.now()-trackedRegion.at<1500){const p=trackedRegion.outline.map(([a,b])=>[a*source.width/trackedRegion.width,b*source.height/trackedRegion.height]),xs=p.map(q=>q[0]),ys=p.map(q=>q[1]);x=Math.max(0,Math.min(...xs)-source.width*.05);y=Math.max(0,Math.min(...ys)-source.height*.05);w=Math.min(source.width-x,Math.max(...xs)-x+source.width*.05);h=Math.min(source.height-y,Math.max(...ys)-y+source.height*.05);}
 const c=canvas(160),ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(source,x,y,w,h,0,0,160,160);const d=ctx.getImageData(0,0,160,160).data,g=new Float32Array(160*160);for(let i=0;i<g.length;i++)g[i]=(d[i*4]+d[i*4+1]+d[i*4+2])/3;let sum=0,count=0;for(let yy=1;yy<159;yy++)for(let xx=1;xx<159;xx++){const i=yy*160+xx,v=4*g[i]-g[i-1]-g[i+1]-g[i-160]-g[i+160];sum+=v*v;count++;}return sum/count;
}
