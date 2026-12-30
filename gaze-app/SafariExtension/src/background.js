// Checks pictures for the pages. Nothing leaves the phone: the only requests are
// for the pictures the page is showing anyway.
import { createEngine, analyse, render } from './engine.js';
import * as vision from './lib/vision_bundle.mjs';

const api = globalThis.browser ?? globalThis.chrome;
const at = path => api.runtime.getURL(path);
const MAX_SIDE = 1280, KEEP = 200;

let engine, problem = '';
function start() {
  engine ??= createEngine({ vision, faceapi, ort, files: {
    wasmLoader: at('lib/vision_wasm_internal.js'), wasm: at('lib/vision_wasm_internal.wasm'),
    segmenter: at('lib/segmenter.bin'), pose: at('lib/pose.bin'), hands: at('lib/hands.bin'), shapes: at('lib/shapes.bin'),
    ortWasm: at('lib/'), faceModels: 'lib', // this one only understands http and relative addresses
  } }).catch(e => { problem = String(e?.message ?? e); engine = undefined; throw e; });
  return engine;
}
start().catch(e => console.error('Gaze could not start', e));

const done = new Map(); // finished checks, oldest first
const waiting = []; // checks to do; the newest is what the person is looking at
let busy = false;

function check(job) {
  const key = `${job.settings.viewer} ${job.settings.level} ${job.url}`;
  if (done.has(key)) return done.get(key);
  const result = new Promise((resolve, reject) => waiting.push({ job, resolve, reject }));
  done.set(key, result);
  result.catch(() => done.delete(key)); // let a failed picture be tried again
  if (done.size > KEEP) done.delete(done.keys().next().value);
  next();
  return result;
}

async function next() {
  if (busy || !waiting.length) return;
  busy = true;
  const { job, resolve, reject } = waiting.pop();
  try { resolve(await judge(job)); } catch (e) { reject(e); }
  busy = false;
  next();
}

async function judge({ url, settings }) {
  const ready = await start();
  const answer = await fetch(url, { credentials: 'include', cache: 'force-cache' });
  if (!answer.ok) throw Error(`The picture could not be loaded (${answer.status})`);
  const bitmap = await decode(await answer.blob());
  const r = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const picture = document.createElement('canvas');
  picture.width = Math.max(1, Math.round(bitmap.width * r));
  picture.height = Math.max(1, Math.round(bitmap.height * r));
  picture.getContext('2d').drawImage(bitmap, 0, 0, picture.width, picture.height);
  const result = render(await analyse(ready, picture), settings);
  return result.changed ? { state: 'blurred', picture: result.canvas.toDataURL('image/jpeg', 0.85) } : { state: 'clear' };
}

/**
 * An <img> is used because it also reads SVG, which createImageBitmap cannot.
 * Not decode(): that waits for the page to be drawn, and this page never is.
 */
async function decode(blob) {
  const url = URL.createObjectURL(blob), img = new Image();
  try {
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(Error('The picture could not be read'));
      img.src = url;
    });
  } finally { URL.revokeObjectURL(url); }
  if (!img.width || !img.height) throw Error('The picture has no size');
  return img;
}

api.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type === 'check') {
    check(message).then(reply, e => reply({ state: 'failed', why: String(e?.message ?? e) }));
    return true; // the reply comes later
  }
  if (message?.type === 'status') {
    start().then(() => reply({ ready: true }), () => reply({ ready: false, problem }));
    return true;
  }
});
api.runtime.onConnect.addListener(() => {}); // an open page keeps the detectors loaded
