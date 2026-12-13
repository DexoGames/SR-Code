// Real-world uses as parameter distributions. Every trial draws its own
// distance, angle, lighting, camera and damage from these ranges, so a pass
// rate estimates how often a capture in that situation succeeds.

// ------------------------------------------------------------ cameras
// Laptop webcams: fixed focus at arm's length, small aperture, strong noise
// reduction, and auto-exposure set for a face in a dim room — so a bright
// phone screen is usually overexposed.
export const webcam = (r, {res = r.pick([720, 1080]), hard = false} = {}) => ({
  w: res === 720 ? 1280 : 1920, h: res === 720 ? 720 : 1080, fov: r.uniform(64, 74),
  aperture: r.uniform(1.2, 1.6), focus: r.uniform(500, 900), lens: r.uniform(.45, .7),
  aberration: r.uniform(.2, .7), vignette: r.uniform(.1, .35), glare: r.uniform(.015, .05),
  motion: hard ? r.uniform(2, 6) : r.uniform(0, 2.5), motionAngle: r.uniform(0, Math.PI),
  exposure: hard ? r.uniform(1.6, 2.8) : r.uniform(.9, 1.9), shot: .004, read: r.uniform(.005, .015),
  isp: {denoise: r.uniform(.4, .9), chromaDenoise: r.uniform(1.2, 2.2), sharpen: r.uniform(.3, .9)},
  jpeg: r.chance(.3) ? r.uniform(70, 88) : 0
});
// Phone main cameras autofocus, so defocus comes from small focus errors.
export const phoneCam = (r, {distance, exposure = r.uniform(.8, 1.15), motion = r.uniform(0, 1.8)} = {}) => ({
  w: 1920, h: 1080, fov: r.uniform(62, 70), aperture: r.uniform(2.6, 3.4),
  focus: distance * (1 + r.uniform(-.05, .05)), lens: r.uniform(.4, .6), aberration: r.uniform(.1, .4),
  vignette: r.uniform(.05, .2), glare: r.uniform(.008, .025), motion, motionAngle: r.uniform(0, Math.PI),
  exposure, shot: .002, read: r.uniform(.002, .005),
  isp: {denoise: r.uniform(.3, .6), chromaDenoise: r.uniform(1, 1.8), sharpen: r.uniform(.3, .7)}, jpeg: 0
});
const fpx = cam => cam.w / 2 / Math.tan(cam.fov * Math.PI / 360);
// Distance at which a code of `mm` spans `px` pixels.
const distanceFor = (cam, mm, px) => fpx(cam) * mm / px;
const offsetWithin = (r, cam, px, spread = .6) => [r.uniform(-1, 1) * Math.max(0, cam.w / 2 - px * .8) * spread, r.uniform(-1, 1) * Math.max(0, cam.h / 2 - px * .8) * spread];

// ------------------------------------------------------------ media
const phoneDisplay = (r, extra = {}) => ({
  viewport: [390, 844], mmPerCSS: r.uniform(.16, .175), dpr: 3,
  veil: r.uniform(.005, .03),
  glare: r.chance(.4) ? {p: [r.uniform(0, 1000), r.uniform(-300, 1300)], rx: r.uniform(150, 450), ry: r.uniform(100, 350), strength: r.uniform(.1, .5)} : null,
  ...extra
});
const laserPrint = (r, extra = {}) => ({mm: r.uniform(30, 60), dpi: 600, spreadUM: r.uniform(0, 25), raggedUM: r.uniform(5, 15), specks: Math.floor(r.uniform(0, 30)), paper: r.pick(['#f4f2ec', '#f7f7f5', '#efece3']), ...extra});
const roomLight = (r, {shadow = .4} = {}) => ({
  ambient: 1, gradient: r.uniform(.05, .4), gradientAngle: r.uniform(0, 2 * Math.PI),
  shadow: r.chance(shadow) ? {p: [r.uniform(0, 1000), r.uniform(0, 1000)], n: unit(r.uniform(0, 2 * Math.PI)), soft: r.uniform(30, 160), depth: r.uniform(.25, .55)} : null
});
const unit = a => [Math.cos(a), Math.sin(a)];

// A phone held up to a webcam: the screen is roughly upright and facing the camera.
function phoneToWebcam(r, {hard = false, distance, extra = {}, camera = {}} = {}) {
  const cam = {...webcam(r, {hard}), ...camera}, d = distance ?? (hard ? r.uniform(140, 450) : r.uniform(190, 380));
  const px = fpx(cam) * 59 / d;
  return {
    medium: 'phone', display: phoneDisplay(r), room: r.uniform(.06, .25), camera: cam,
    pose: {distance: d, yaw: r.uniform(-1, 1) * (hard ? 28 : 18), pitch: r.uniform(-1, 1) * (hard ? 28 : 18), roll: r.uniform(-1, 1) * (hard ? 35 : 15), offset: offsetWithin(r, cam, px * 2.2, .5)},
    thumb: hard && r.chance(.4) ? {fraction: r.uniform(.03, .08)} : null,
    ...extra
  };
}
// A phone camera pointed at a print lying on a desk or stuck to a wall.
function printToPhone(r, {print = laserPrint(r), px = r.uniform(.3, .75) * 1080, tilt = r.uniform(0, 35), extra = {}, light = roomLight(r), camera = {}} = {}) {
  const base = phoneCam(r, {distance: 1}), d = distanceFor(base, print.mm, px), cam = {...phoneCam(r, {distance: d}), ...camera};
  const a = r.uniform(0, 2 * Math.PI);
  return {
    medium: 'print', print, light, room: r.uniform(.15, .5), camera: cam,
    pose: {distance: d, yaw: tilt * Math.cos(a), pitch: tilt * Math.sin(a), roll: r.uniform(0, 360), offset: offsetWithin(r, cam, px)},
    ...extra
  };
}

// A phone camera pointed at a laptop or desktop display.
function monitorToPhone(r, extra = {}) {
  const codeCSS = r.uniform(300, 800), dpr = r.pick([1, 2]), vw = (codeCSS + 20) / .96, mmPerCSS = dpr === 1 ? r.uniform(.24, .28) : r.uniform(.19, .22);
  const mm = codeCSS * mmPerCSS, px = r.uniform(.35, .8) * 1080, base = phoneCam(r, {distance: 1}), d = distanceFor(base, mm, px), cam = phoneCam(r, {distance: d, exposure: r.uniform(.9, 1.5)});
  return {medium: 'monitor', display: {viewport: [vw, vw * 1.6], mmPerCSS, dpr, subpixels: true, veil: r.uniform(.005, .02), crop: [-250, -250, 1250, 1250], glare: r.chance(.3) ? {p: [r.uniform(0, 1000), r.uniform(0, 1000)], rx: 300, ry: 200, strength: r.uniform(.05, .25)} : null},
    room: r.uniform(.05, .2), camera: cam, pose: {distance: d, yaw: r.uniform(-25, 25), pitch: r.uniform(-25, 25), roll: r.uniform(-20, 20), offset: offsetWithin(r, cam, px)}, ...extra};
}

// ------------------------------------------------------------ use cases
export const scenarios = [
  {id: 'phone-webcam', group: 'Screen', name: 'Phone screen → laptop webcam', note: 'Held 19–38 cm away. Auto-exposure set for the room overexposes the screen. Fixed-focus blur, hand shake, glass reflections.', make: r => phoneToWebcam(r)},
  {id: 'phone-webcam-hard', group: 'Screen', name: 'Phone screen → webcam, careless', note: '14–45 cm, stronger tilt and shake, heavy overexposure, sometimes a thumb over an edge.', make: r => phoneToWebcam(r, {hard: true})},
  {id: 'phone-webcam-m', group: 'Screen', size: 1, name: 'Phone → webcam, size M', note: 'As the typical webcam case with an M code: more data in the same screen area.', make: r => phoneToWebcam(r)},
  {id: 'monitor-phone', group: 'Screen', name: 'Laptop or monitor → phone camera', note: 'The display pixel grid is visible to the phone, producing moiré. 1× and 2× displays; code 300–800 CSS px.', make: r => monitorToPhone(r)},
  {id: 'print-laser', group: 'Print', name: 'Office laser print → phone', note: '3–6 cm wide at 600 dpi, slight toner spread, room lighting with gradients and shadows, up to 35° tilt.', make: r => printToPhone(r)},
  {id: 'print-inkjet', group: 'Print', name: 'Small inkjet print on plain paper', note: '2–3 cm wide at 300 dpi. Ink bleeds 30–70 µm into the paper.', make: r => printToPhone(r, {print: laserPrint(r, {mm: r.uniform(20, 30), dpi: 300, spreadUM: r.uniform(30, 70), raggedUM: r.uniform(15, 35)}), px: r.uniform(.3, .6) * 1080})},
  {id: 'print-faded', group: 'Print', name: 'Faded, low-toner print', note: 'Grey ink, toner streaks and thinned strokes.', make: r => printToPhone(r, {print: laserPrint(r, {ink: r.pick(['#5a5a5a', '#6b6b6b', '#7a7a7a']), inkFloor: .05, spreadUM: -r.uniform(10, 30), streaks: r.uniform(.25, .55)})})},
  {id: 'label-thermal', group: 'Print', name: 'Thermal label printer (203 dpi)', note: '2.5–4 cm at 203 dpi, black or white only, slightly faded.', make: r => printToPhone(r, {print: laserPrint(r, {mm: r.uniform(25, 40), dpi: 203, binarize: true, spreadUM: r.uniform(-20, 25), raggedUM: r.uniform(10, 30), ink: r.pick(['#222222', '#3a3a3a']), paper: '#f2f1ec'})})},
  {id: 'bottle', group: 'Print', name: 'Label on a curved bottle', note: 'Wrapped round a 4–7 cm radius, often with a glossy highlight.', make: null},
  {id: 'glossy-glare', group: 'Print', name: 'Glossy print with lamp reflection', note: 'A bright, partly saturated reflection crosses 5–25% of the code.', make: r => printToPhone(r, {light: {...roomLight(r), glare: {p: [r.uniform(200, 800), r.uniform(200, 800)], rx: r.uniform(70, 200), ry: r.uniform(50, 160), strength: r.uniform(.6, 2)}}})},
  {id: 'steep-angle', group: 'Print', name: 'Steep viewing angle (45–60°)', note: 'Strong perspective: the far side is foreshortened and less sharp.', make: r => printToPhone(r, {tilt: r.uniform(45, 60), px: r.uniform(.45, .8) * 1080})},
  {id: 'low-light', group: 'Print', name: 'Dim room: noise and shake', note: 'Under-exposed by 1–1.5 stops; high sensor gain; 3–8 px of motion blur.', make: r => printToPhone(r, {camera: {exposure: r.uniform(.35, .6), read: r.uniform(.015, .035), motion: r.uniform(3, 8), isp: {denoise: r.uniform(.8, 1.3), chromaDenoise: 2.5, sharpen: .4}}})},
  {id: 'far-small', group: 'Print', name: 'Small in the frame (poster across a room)', note: 'The code spans only 120–200 px of a 1920-px frame.', make: r => printToPhone(r, {px: r.uniform(120, 200), tilt: r.uniform(0, 25)})},
  {id: 'sticker', group: 'Damage', name: 'Sticker over 10–20%', note: 'An opaque label anywhere on the code, including over guide features.', make: r => printToPhone(r, {extra: {occluders: [{kind: 'sticker', fraction: r.uniform(.1, .2)}]}})},
  {id: 'thumb', group: 'Damage', name: 'Thumb over an edge (5–12%)', note: 'A finger in front of the code, not on it.', make: r => printToPhone(r, {extra: {thumb: {fraction: r.uniform(.05, .12)}}})},
  {id: 'scribble', group: 'Damage', name: 'Pen marks across the code', note: 'Two to four ink strokes. Dark damage looks like data.', make: r => printToPhone(r, {extra: {occluders: [{kind: 'scribble', strokes: 2 + Math.floor(r.uniform(0, 3))}]}})},
  {id: 'stain-crease', group: 'Damage', name: 'Coffee stain, fold and dirt', note: 'Translucent stain, a crease that changes the light, scattered specks.', make: r => printToPhone(r, {light: {...roomLight(r), crease: {p: [r.uniform(250, 750), r.uniform(250, 750)], n: unit(r.uniform(0, 2 * Math.PI)), side: r.uniform(.75, .92), line: r.uniform(.15, .35), width: r.uniform(3, 8)}},
    extra: {occluders: [{kind: 'stain'}, {kind: 'dirt', count: 40 + Math.floor(r.uniform(0, 60))}]}})},
  {id: 'crop-edge', group: 'Damage', name: 'Partly outside the frame', note: '5–12% of the code is cut off by the image edge.', make: r => {
    const px = r.uniform(.4, .6) * 1080, p = printToPhone(r, {px, tilt: r.uniform(0, 20)}), cut = r.uniform(.05, .12);
    const side = r.pick([0, 1, 2, 3]), dx = side === 0 ? -1 : side === 1 ? 1 : 0, dy = side === 2 ? -1 : side === 3 ? 1 : 0;
    p.pose.offset = [dx * (p.camera.w / 2 - px * (.5 - cut)), dy * (p.camera.h / 2 - px * (.5 - cut))];
    p.pose.roll = r.uniform(-15, 15);
    return p;
  }},
  {id: 'chat-app', group: 'File', name: 'Sent through a chat app', note: 'The PNG export resized to 400–640 px and saved as JPEG once or twice.', make: r => ({medium: 'file', file: {width: 968, resize: r.uniform(400, 640), jpeg: r.uniform(45, 75), generations: r.pick([1, 2])}})},
  {id: 'screenshot', group: 'File', name: 'Phone screenshot, shared small', note: 'A screenshot of the Show code view, scaled to 500–800 px wide and compressed.', make: r => ({medium: 'file', file: {screenshot: true, resize: r.uniform(500, 800), jpeg: r.uniform(55, 80)}})},
  {id: 'colours', group: 'Appearance', name: 'Brand colours with lower contrast', note: 'Printed in a dark colour on tinted paper with 35–60% contrast.', make: r => {
    const [ink, paper] = r.pick([['#1f3a68', '#f3ead3'], ['#7a2e2e', '#f6efe6'], ['#2f5d50', '#e4f0e8'], ['#5b4a8a', '#ece8f4'], ['#8a5a00', '#fff6dc']]);
    return printToPhone(r, {print: laserPrint(r, {ink, paper, inkFloor: .04})});
  }},
  {id: 'inverted', group: 'Appearance', name: 'Light code on a dark screen', note: 'An inverted image (dark-mode viewer or edited export) on a monitor, photographed by a phone.', make: r => monitorToPhone(r, {ink: '#f2f2ee', paper: '#121212'})},
  {id: 'mirrored', group: 'Appearance', name: 'Mirrored by a front camera', note: 'A monitor photographed with a front camera that saves mirror images.', make: r => { const p = monitorToPhone(r); p.pose.mirror = true; return p; }}
];
// A label wrapped round a bottle: a cylindrical surface with a vertical highlight.
scenarios.find(s => s.id === 'bottle').make = r => {
  const p = printToPhone(r, {print: laserPrint(r, {mm: r.uniform(30, 45)}), tilt: r.uniform(0, 12), px: r.uniform(.4, .75) * 1080});
  p.pose.cylinder = r.uniform(40, 70);
  p.pose.roll = r.uniform(-12, 12);
  p.light = {...roomLight(r), glare: r.chance(.6) ? {p: [r.uniform(250, 750), 500], rx: r.uniform(40, 90), ry: r.uniform(400, 800), strength: r.uniform(.3, 1.2)} : null};
  return p;
};

// ------------------------------------------------------------ sweeps
// One factor at a time from an easy baseline: a sharp phone photo of a
// 4 cm laser print with the code 450 px wide. The limit is the harshest step
// where at least 80% of trials still read.
const baseline = (r, over = {}) => {
  const print = laserPrint(r, {mm: 40, spreadUM: 0, raggedUM: 6, specks: 0, ...over.print});
  const p = printToPhone(r, {print, px: over.px ?? 450, tilt: over.tilt ?? r.uniform(0, 15), light: {ambient: 1, gradient: r.uniform(0, .15), gradientAngle: r.uniform(0, 6)}});
  p.camera = {...p.camera, motion: over.motion ?? 0, ...(over.camera ?? {})};
  if (over.defocus !== undefined) p.camera.defocus = over.defocus;
  return {...p, ...(over.extra ?? {})};
};
export const sweeps = [
  {id: 'size', name: 'Code width in the image', unit: 'px', steps: [600, 450, 350, 280, 220, 180, 150, 120], harsher: 'smaller', make: (r, v) => baseline(r, {px: v})},
  {id: 'defocus', name: 'Out of focus (blur radius)', unit: 'px at 450 px', steps: [0, .75, 1.5, 2.25, 3, 4, 5], make: (r, v) => baseline(r, {defocus: v})},
  {id: 'motion', name: 'Motion blur', unit: 'px at 450 px', steps: [0, 2, 4, 6, 8, 11, 14], make: (r, v) => baseline(r, {motion: v})},
  {id: 'bloom', name: 'Screen overexposure (bloom)', unit: '× clipping', steps: [1, 1.5, 2, 2.5, 3, 4, 5], make: (r, v) => {
    const p = phoneToWebcam(r, {distance: 300});
    p.camera = {...p.camera, exposure: v, motion: 0, w: 1920, h: 1080, fov: 68, focus: 300, defocus: .75, glare: .03};
    p.pose.distance = fpx(p.camera) * 59 / 450; p.pose.offset = [0, 0]; p.display.glare = null; p.thumb = null;
    return p;
  }},
  {id: 'spread', name: 'Ink spread per edge', unit: '‰ of code width', steps: [0, 2, 4, 6, 8, 10, 12], make: (r, v) => baseline(r, {print: {spreadUM: v * 40}})},
  {id: 'loss', name: 'Ink loss per edge', unit: '‰ of code width', steps: [0, 1.5, 3, 4.5, 6, 8], make: (r, v) => baseline(r, {print: {spreadUM: -v * 40}})},
  {id: 'cover', name: 'White sticker anywhere', unit: '% of field', steps: [0, 5, 10, 15, 20, 25, 30], make: (r, v) => baseline(r, {extra: {occluders: v ? [{kind: 'sticker', fraction: v / 100, color: '#fbfaf4'}] : []}})},
  {id: 'finger', name: 'Finger over an edge', unit: '% of code', steps: [0, 3, 6, 9, 12, 15], make: (r, v) => baseline(r, {extra: {thumb: v ? {fraction: v / 100} : null}})},
  {id: 'tilt', name: 'Viewing angle', unit: '°', steps: [0, 20, 35, 45, 55, 65], make: (r, v) => baseline(r, {tilt: v, px: 520})},
  {id: 'jpeg', name: 'JPEG quality at 480 px', unit: 'quality', steps: [90, 70, 50, 35, 25, 15], harsher: 'smaller', make: (r, v) => ({medium: 'file', file: {width: 968, resize: 480, jpeg: v}})},
  {id: 'noise', name: 'Sensor noise in a dim room', unit: 'σ at half exposure', steps: [.005, .01, .02, .03, .045, .06], make: (r, v) => baseline(r, {camera: {exposure: .5, read: v}})},
  {id: 'contrast', name: 'Ink-to-paper contrast', unit: '%', steps: [100, 70, 50, 35, 25, 18], harsher: 'smaller', make: (r, v) => {
    const c = v / 100, paperL = .86, inkL = paperL * (1 - c * .97), g = Math.round(255 * (inkL <= .0031308 ? 12.92 * inkL : 1.055 * inkL ** (1 / 2.4) - .055));
    return baseline(r, {print: {ink: '#' + g.toString(16).padStart(2, '0').repeat(3), paper: '#eeeeee', inkFloor: 0}});
  }}
];

export const messages = ['https://dexo.games', 'sr.dexo.games/x7Q2', 'Hello, world! 👋', 'tel:+447700900123', 'MEET 14:30 RM 4B', 'Paper trial 17', 'Table 12 · order', 'café ☕ 3 sugars'];
