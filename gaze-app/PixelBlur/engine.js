// Finds people in a picture and blurs the pixels that RULES.md says to blur.
// Everything runs on this device. A face is never blurred.
//
// Regular hides only what clothes do not cover: hair and bare skin, cleavage included.

const HAIR = 1, SKIN = 2, FACE = 3, CLOTHES = 4, THINGS = 5;
const MAX_SIDE = 960;
const SURE_OF_SEX = 0.85;

export async function createEngine({ vision, faceapi, files, onProgress = () => {} }) {
  const fileset = { wasmLoaderPath: files.wasmLoader, wasmBinaryPath: files.wasm };
  const base = data => ({ ...(typeof data === 'string' ? { modelAssetPath: data } : { modelAssetBuffer: data }), delegate: 'CPU' });
  onProgress('Loading the hair and skin detector');
  const segmenter = await vision.ImageSegmenter.createFromOptions(fileset, {
    baseOptions: base(files.segmenter), runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false,
  });
  onProgress('Loading the body detector');
  const poser = await vision.PoseLandmarker.createFromOptions(fileset, {
    baseOptions: base(files.pose), runningMode: 'IMAGE', numPoses: 6,
  });
  onProgress('Loading the face detector');
  await faceapi.tf.ready();
  await faceapi.nets.ssdMobilenetv1.loadFromUri(files.faceModels);
  await faceapi.nets.ageGenderNet.loadFromUri(files.faceModels);
  return { segmenter, poser, faceapi };
}

/** Everything about the picture that does not depend on the settings. */
export async function analyse(engine, source) {
  const sw = source.naturalWidth || source.width, sh = source.naturalHeight || source.height;
  const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const w = Math.round(sw * scale), h = Math.round(sh * scale);
  const image = canvas(w, h);
  image.getContext('2d').drawImage(source, 0, 0, w, h);

  const { faceapi } = engine;
  const found = await faceapi
    .detectAllFaces(image, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.35, maxResults: 30 }))
    .withAgeAndGender();
  const faces = found.map(f => {
    const b = f.detection.box;
    const sure = f.genderProbability >= SURE_OF_SEX;
    return { score: f.detection.score, x: b.x, y: b.y, w: b.width, h: b.height, age: f.age,
      sex: sure ? (f.gender === 'female' ? 'woman' : 'man') : 'unsure', sexScore: f.genderProbability };
  });

  const maps = segment(engine, image, faces);
  dropFalseFaces(faces, maps, w, h);
  const poses = engine.poser.detect(image).landmarks.map(points =>
    points.map(p => ({ x: p.x * w, y: p.y * h, seen: p.visibility ?? 1 })));
  const owner = assignPixels(maps, faces, w, h);
  return { image, w, h, faces, maps, poses, owner };
}

/**
 * Applies the rules. `sexOf[i]` can correct the detected sex of face i.
 * Returns a canvas with the pixels blurred, and what was decided per face.
 */
export function render(picture, { viewer, level, sexOf = [] }) {
  const { image, w, h, faces, maps, poses, owner } = picture;
  const plans = faces.map((f, i) => plan(sexOf[i] ?? f.sex, viewer, level));
  const nobody = plan('unsure', viewer, level); // a body without a visible face
  const people = faces.length || poses.length; // nobody at all: leave the picture alone
  const hand = handPixels(poses, maps[SKIN], w, h);
  const hips = hipToKneePixels(poses, w, h, level === 'strict');

  const weight = new Float32Array(w * h);
  for (let i = 0; i < weight.length && people; i++) {
    const p = owner[i] < 0 ? nobody : plans[owner[i]];
    const hair = maps[HAIR][i], clothes = maps[CLOTHES][i] + maps[THINGS][i];
    let v = p.hair ? hair : 0;
    if (p.skin && !(p.handsClear && hand[i])) v += maps[SKIN][i];
    if (p.clothes) v += clothes;
    if (p.hips && hips[i] && !hand[i]) v = Math.max(v, maps[SKIN][i]);
    weight[i] = v;
  }

  const size = faces.length ? median(faces.map(f => f.h)) : Math.max(w, h) / 6;
  const grow = Math.max(3, Math.round(size * 0.07));
  let mask = weight.map(v => smooth(0.25, 0.55, v));
  mask = boxBlur(spread(mask, w, h, grow), w, h, Math.max(1, Math.round(grow / 2)));
  // Last step, so growing and softening the blur can never reach a face.
  const face = facePixels(faces, maps, w, h);
  for (let i = 0; i < mask.length; i++) mask[i] *= 1 - smooth(0.35, 0.6, face[i]);

  const out = canvas(w, h), ctx = out.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const sharp = ctx.getImageData(0, 0, w, h);
  const soft = unreadable(image, w, h, size).data;
  for (let i = 0; i < mask.length; i++) {
    const m = mask[i];
    if (m <= 0) continue;
    for (let c = 0; c < 3; c++) sharp.data[i * 4 + c] += (soft[i * 4 + c] - sharp.data[i * 4 + c]) * m;
  }
  ctx.putImageData(sharp, 0, 0);
  return { canvas: out, mask, face, plans };
}

/** Mirrors GazeCore's Rules.swift for the parts this detector can tell apart. */
export function plan(sex, viewer, level) {
  const strict = level === 'strict';
  const man = viewer === 'man'
    ? { hips: true }
    : strict ? { hair: true, skin: true, clothes: true } : { hips: true };
  const woman = viewer === 'man'
    ? { hair: true, skin: true, clothes: strict, handsClear: !strict }
    : { hips: true };
  if (sex === 'man') return man;
  if (sex === 'woman') return woman;
  const both = {};
  for (const k of ['hair', 'skin', 'clothes', 'hips']) both[k] = !!(man[k] || woman[k]);
  both.handsClear = !!(woman.handsClear && !man.skin);
  return both;
}

function segment({ segmenter }, image, faces) {
  const { width: w, height: h } = image;
  const maps = Array.from({ length: 6 }, () => new Float32Array(w * h));
  const run = (x, y, cw, ch, feather) => {
    x = Math.max(0, Math.floor(x)); y = Math.max(0, Math.floor(y));
    cw = Math.min(w - x, Math.ceil(cw)); ch = Math.min(h - y, Math.ceil(ch));
    if (cw < 16 || ch < 16) return;
    const crop = canvas(cw, ch);
    crop.getContext('2d').drawImage(image, x, y, cw, ch, 0, 0, cw, ch);
    const result = segmenter.segment(crop);
    result.confidenceMasks.forEach((m, k) => {
      const src = m.getAsFloat32Array(), mw = m.width, mh = m.height;
      for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
        const v = sample(src, mw, mh, (i + 0.5) * mw / cw - 0.5, (j + 0.5) * mh / ch - 0.5);
        // Fade in from the crop's inner edges, which know less about their surroundings.
        const edge = Math.min(x ? i : 1e9, y ? j : 1e9, x + cw < w ? cw - 1 - i : 1e9, y + ch < h ? ch - 1 - j : 1e9);
        const a = feather ? Math.min(1, edge / feather) : 1;
        const at = (y + j) * w + x + i;
        maps[k][at] += (v - maps[k][at]) * a;
      }
    });
    result.close();
  };
  run(0, 0, w, h, 0);
  // The model sees 256 pixels at a time, so look again, closer, at each person and head.
  for (const f of faces) run(f.x - f.w * 2.5, f.y - f.h, f.w * 6, f.h * 7, f.h);
  for (const f of faces) run(f.x - f.w, f.y - f.h * 0.9, f.w * 3, f.h * 3, f.h * 0.5);
  return maps;
}

/** Which face each pixel belongs to, or -1 when no face is near enough. */
function assignPixels(maps, faces, w, h) {
  const owner = new Int16Array(w * h).fill(-1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let best = 1, who = -1;
    faces.forEach((f, i) => {
      const dx = (x - f.x - f.w / 2) / (f.w * 7), below = (y - f.y - f.h / 2) / f.h;
      const d = Math.hypot(dx, below > 0 ? below / 13 : below / 3);
      if (d < best) { best = d; who = i; }
    });
    owner[y * w + x] = who;
  }
  return owner;
}

/** Animals and food sometimes look like a face to the detector. */
function dropFalseFaces(faces, maps, w, h) {
  for (let n = faces.length - 1; n >= 0; n--) {
    const f = faces[n];
    let hit = 0, all = 0;
    for (let y = Math.max(0, f.y | 0); y < Math.min(h, f.y + f.h); y++)
      for (let x = Math.max(0, f.x | 0); x < Math.min(w, f.x + f.w); x++) { all++; hit += maps[FACE][y * w + x] > 0.5; }
    f.faceSkin = all ? hit / all : 0;
    // A doubtful detection needs clear face skin to count.
    if (f.faceSkin < (f.score < 0.6 ? 0.45 : 0.15)) faces.splice(n, 1);
  }
}

/**
 * Pixels that must stay clear: skin of the face, plus whatever is worn on it
 * (glasses, a mask). Hair falling over the face is not part of the face.
 */
function facePixels(faces, maps, w, h) {
  const out = Float32Array.from(maps[FACE]);
  for (const f of faces) {
    const cx = f.x + f.w / 2, cy = f.y + f.h / 2, rx = f.w * 0.42, ry = f.h * 0.46;
    for (let y = Math.max(0, Math.floor(cy - ry)); y < Math.min(h, cy + ry); y++)
      for (let x = Math.max(0, Math.floor(cx - rx)); x < Math.min(w, cx + rx); x++) {
        if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 > 1) continue;
        const i = y * w + x;
        out[i] = Math.max(out[i], 1 - maps[HAIR][i]);
      }
  }
  return out;
}

function handPixels(poses, skin, w, h) {
  const out = new Uint8Array(w * h);
  for (const p of poses) for (const [wrist, elbow, ...tips] of [[15, 13, 17, 19, 21], [16, 14, 18, 20, 22]]) {
    if (p[wrist].seen < 0.5) continue;
    const arm = Math.hypot(p[wrist].x - p[elbow].x, p[wrist].y - p[elbow].y);
    const cx = tips.reduce((s, t) => s + p[t].x, 0) / 3, cy = tips.reduce((s, t) => s + p[t].y, 0) / 3;
    const reach = Math.max(Math.hypot(cx - p[wrist].x, cy - p[wrist].y) * 1.6, arm * 0.3);
    // Only the hand's side of the wrist.
    const ux = p[wrist].x - p[elbow].x, uy = p[wrist].y - p[elbow].y;
    const beyondWrist = (x, y) => (x - p[wrist].x) * ux + (y - p[wrist].y) * uy > 0;
    // A hand resting on other bare skin cannot be told apart from it, so it is not kept clear.
    let around = 0, bare = 0;
    for (let a = 0; a < 6.28; a += 0.2) {
      const x = Math.round(cx + Math.cos(a) * reach * 1.15), y = Math.round(cy + Math.sin(a) * reach * 1.15);
      if (x < 0 || y < 0 || x >= w || y >= h || !beyondWrist(x, y)) continue;
      around++; bare += skin[y * w + x] > 0.4;
    }
    if (around && bare / around > 0.2) continue;
    disc(out, w, h, cx, cy, reach, beyondWrist);
  }
  return out;
}

function hipToKneePixels(poses, w, h, withKnee) {
  const out = new Uint8Array(w * h);
  for (const p of poses) {
    const width = Math.hypot(p[23].x - p[24].x, p[23].y - p[24].y);
    for (const [hip, knee] of [[23, 25], [24, 26]]) {
      if (p[hip].seen < 0.5 || p[hip].y > h * 0.97) continue; // guessed, out of the picture
      const len = Math.hypot(p[knee].x - p[hip].x, p[knee].y - p[hip].y), r = Math.max(width * 0.7, len * 0.32);
      for (let t = 0; t <= (withKnee ? 1.05 : 0.85); t += 0.04)
        disc(out, w, h, p[hip].x + (p[knee].x - p[hip].x) * t, p[hip].y + (p[knee].y - p[hip].y) * t, r);
    }
  }
  return out;
}

function disc(out, w, h, cx, cy, r, keep) {
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(h - 1, cy + r); y++)
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(w - 1, cx + r); x++)
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r && (!keep || keep(x, y))) out[y * w + x] = 1;
}

/** Averages big blocks, then smooths them. The detail is gone, not just hidden. */
function unreadable(image, w, h, faceHeight) {
  const block = Math.max(12, faceHeight * 0.45);
  const bw = Math.max(2, Math.round(w / block)), bh = Math.max(2, Math.round(h / block));
  let step = image, sw = w, sh = h;
  while (sw > bw * 2 || sh > bh * 2) { // halving keeps a true average in every browser
    sw = Math.max(bw, Math.round(sw / 2)); sh = Math.max(bh, Math.round(sh / 2));
    step = scaled(step, sw, sh);
  }
  return scaled(scaled(step, bw, bh), w, h).getContext('2d').getImageData(0, 0, w, h);
}

function scaled(from, w, h) {
  const c = canvas(w, h), ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(from, 0, 0, w, h);
  return c;
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

const smooth = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const median = a => [...a].sort((x, y) => x - y)[a.length >> 1];

function sample(src, w, h, x, y) {
  x = Math.min(w - 1, Math.max(0, x)); y = Math.min(h - 1, Math.max(0, y));
  const x0 = x | 0, y0 = y | 0, x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), fx = x - x0, fy = y - y0;
  return (src[y0 * w + x0] * (1 - fx) + src[y0 * w + x1] * fx) * (1 - fy) + (src[y1 * w + x0] * (1 - fx) + src[y1 * w + x1] * fx) * fy;
}

/** Grows the bright areas of a mask by r pixels. */
function spread(m, w, h, r) {
  const pass = (src, n, lines, step, stride) => {
    const out = new Float32Array(src.length);
    for (let l = 0; l < lines; l++) for (let i = 0; i < n; i++) {
      let v = 0;
      for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r); k++) v = Math.max(v, src[l * stride + k * step]);
      out[l * stride + i * step] = v;
    }
    return out;
  };
  return pass(pass(m, w, h, 1, w), h, w, w, 1);
}

function boxBlur(m, w, h, r) {
  const pass = (src, n, lines, step, stride) => {
    const out = new Float32Array(src.length);
    for (let l = 0; l < lines; l++) {
      let sum = 0, count = 0;
      const at = k => src[l * stride + k * step];
      for (let k = 0; k < Math.min(r, n); k++) { sum += at(k); count++; }
      for (let i = 0; i < n; i++) {
        if (i + r < n) { sum += at(i + r); count++; }
        if (i - r - 1 >= 0) { sum -= at(i - r - 1); count--; }
        out[l * stride + i * step] = sum / count;
      }
    }
    return out;
  };
  return pass(pass(m, w, h, 1, w), h, w, w, 1);
}
