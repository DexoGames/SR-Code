import test from 'node:test';
import assert from 'node:assert/strict';
import {encode, logicalGrid, shapeVariant} from '../src/format.js';
import {fingerprint} from '../src/native/classic-print.js';
import {decodeImage, grayscale, readRegistered} from '../src/vision.js';
import {toSVG} from '../src/render.js';
import {EXTENT, FIELD} from '../src/patterns/common.js';
import {raster} from '../scripts/runtime.mjs';

test('Earlier v6 Fingerprint exports retain their outer-lake reader', async () => {
  const text = 'previous fingerprint';
  const code = encode(text, {type:4, size:1, level:2});
  const variant = shapeVariant(code);
  const earlier = fingerprint(logicalGrid(4,1), variant).render(code, '#171714');
  const image = await raster(`<svg xmlns="http://www.w3.org/2000/svg" width="720" height="720" viewBox="0 0 1000 1000"><rect width="100%" height="100%" fill="white"/>${earlier}</svg>`);
  assert.equal(decodeImage(image).text, text);
  assert.equal(readRegistered(image, grayscale(image), [.72,0,0,0,.72,0,0,0,1], {...code,variant}).text, text);
});

test('Medium Fingerprints recover with 20% of the pattern field covered', async () => {
  const messages = ['https://dexo.games', '🌿 SR Code — test 02', 'third payload 0123456789'];

  for (const text of messages) {
    const code = encode(text, {type:4, size:1, level:2});
    const {data,width,height} = await raster(toSVG(code));
    const cover = width * FIELD / EXTENT * Math.sqrt(.20);
    const start = Math.floor((width-cover)/2);
    const end = Math.ceil((width+cover)/2);

    for (let row=start; row<end; row++) {
      data.fill(255,(row*width+start)*4,(row*width+end)*4);
    }

    assert.equal(decodeImage({data,width,height}).text,text);
  }
});
