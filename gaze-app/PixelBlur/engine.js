// Finds people in a picture and blurs the pixels that RULES.md says to blur.
// Everything runs on this device. Faces and hands are never blurred.
//
// Regular hides what clothes do not cover (hair and bare skin, cleavage included)
// and the chest and hips where tight clothes show their shape.

const HAIR = 1, SKIN = 2, FACE = 3, CLOTHES = 4, THINGS = 5;
const MAX_SIDE = 960; // what the detectors look at
const MASK_SIDE = 448; // what the blur is worked out on
const MAX_CLOSE_LOOKS = 5;
const FACE_F = 1, FACE_M = 12, FACE_SCORE = 0.25;
const SURE_OF_SEX = 0.85;
// Classes of the shape detector that mean "covered, but the shape shows".
const SHAPES = { 0: 'hips', 15: 'hips', 16: 'chest', 17: 'hips' };
const SHAPE_SCORE = { chest: 0.25, hips: 0.2 };
// A trouser leg narrower than this share of the thigh's length follows the leg.
const TIGHT_LEG = 0.5;

export async function createEngine({ vision, faceapi, ort, files, onProgress = () => {} }) {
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
  const hander = await vision.HandLandmarker.createFromOptions(fileset, {
    baseOptions: base(files.hands), runningMode: 'IMAGE', numHands: 10, minHandDetectionConfidence: 0.3, minHandPresenceConfidence: 0.3,
  });
  onProgress('Loading the man or woman detector');
  await faceapi.tf.ready();
  await faceapi.nets.ageGenderNet.loadFromUri(files.faceModels);
  onProgress('Loading the clothing detector');
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = files.ortWasm;
  const shaper = await ort.InferenceSession.create(files.shapes, { executionProviders: ['wasm'] });
  onProgress('Almost ready');
  // The first run of each detector is slow, so do it before there is a picture.
  const blank = canvas(256, 256);
  blank.getContext('2d').fillRect(0, 0, 256, 256);
  segmenter.segment(blank).close();
  poser.detect(blank);
  hander.detect(blank);
  await faceapi.nets.ageGenderNet.predictAgeAndGender(blank);
  return { segmenter, poser, hander, faceapi, ort, shaper };
}

/**
 * Everything about the picture that does not depend on the settings.
 * All positions are in mask pixels. Pictures without people return early.
 */
export async function analyse(engine, source) {
  const sw = source.naturalWidth || source.width, sh = source.naturalHeight || source.height;
  const [iw, ih] = fit(sw, sh, MAX_SIDE), [w, h] = fit(sw, sh, MASK_SIDE);
  const image = scaled(source, iw, ih);
  const k = w / iw; // from detector pixels to mask pixels

  const { faces, shapes: seen } = await findFacesAndShapes(engine, image, k);
  const maps = Array.from({ length: 6 }, () => new Float32Array(w * h));
  segment(engine, image, maps, w, h, k, 0, 0, w, h, false);
  const picture = { source, sw, sh, w, h, maps, faces, poses: [], hands: [], shapes: [], owner: null };
  if (!faces.length && !somebody(maps)) return { ...picture, empty: true };

  picture.poses = engine.poser.detect(image).landmarks.map(points =>
    points.map(p => ({ x: p.x * w, y: p.y * h, seen: p.visibility ?? 1 })));
  addFacesFromPoses(faces, picture.poses, w, h);
  // The model sees 256 pixels at a time, so heads and shoulders get a closer look.
  for (const c of closeLooks(faces, w, h)) segment(engine, image, maps, w, h, k, c.x, c.y, c.x2 - c.x, c.y2 - c.y, true);
  dropFalseFaces(faces, maps, w, h);
  if (!faces.length && !picture.poses.length) return { ...picture, empty: true };

  await tellSex(engine, image, faces, k);
  picture.hands = engine.hander.detect(image).landmarks.map(points => points.map(p => ({ x: p.x * w, y: p.y * h })));
  picture.owner = assignPixels(maps, faces, w, h);
  picture.shapes = [...seen, ...hipsBelow(seen, faces, picture.poses, picture.owner, w, h), ...tightLegs(picture.poses, maps, w, h)];
  return picture;
}

/**
 * Applies the rules. `sexOf[i]` can correct the detected sex of face i.
 * Returns a full-size canvas with the pixels blurred. `changed` is false when
 * the picture can be shown as it is.
 */
export function render(picture, { viewer, level, sexOf = [] }) {
  const { source, sw, sh, w, h, faces, maps, poses, hands, owner, shapes } = picture;
  const out = canvas(sw, sh), ctx = out.getContext('2d');
  ctx.drawImage(source, 0, 0, sw, sh);
  if (picture.empty) return { canvas: out, changed: false, plans: [] };
  const plans = faces.map((f, i) => plan(sexOf[i] ?? f.sex, viewer, level));
  const nobody = plan('unsure', viewer, level); // a body without a visible face
  const hand = handPixels(hands, poses, maps[SKIN], w, h);
  const hips = hipToKneePixels(poses, w, h, level === 'strict');

  const shape = shapePixels(shapes, w, h);
  const weight = new Float32Array(w * h);
  for (let i = 0; i < weight.length; i++) {
    const p = owner[i] < 0 ? nobody : plans[owner[i]];
    const hair = maps[HAIR][i], clothes = maps[CLOTHES][i] + maps[THINGS][i];
    let v = p.hair ? hair : 0;
    if (p.skin) v += maps[SKIN][i];
    if (p.clothes) v += clothes;
    else if (p.shape && shape[i]) v += clothes;
    if (p.hips && hips[i]) v = Math.max(v, maps[SKIN][i]);
    weight[i] = v;
  }

  const size = faces.length ? median(faces.map(f => f.h)) : Math.max(w, h) / 6;
  const grow = Math.max(3, Math.round(size * 0.07));
  let mask = weight.map(v => smooth(0.25, 0.55, v));
  mask = boxBlur(spread(mask, w, h, grow), w, h, Math.max(1, Math.round(grow / 2)));
  // Last step, so growing and softening the blur can never reach a face or a hand.
  const face = facePixels(faces, maps, w, h), handEdge = boxBlur(hand, w, h, 1);
  for (let i = 0; i < mask.length; i++) mask[i] *= (1 - smooth(0.35, 0.6, face[i])) * (1 - handEdge[i]);

  const alpha = canvas(w, h), actx = alpha.getContext('2d'), px = actx.createImageData(w, h);
  let changed = false;
  for (let i = 0; i < mask.length; i++) {
    px.data[i * 4 + 3] = mask[i] * 255;
    if (mask[i] > 0.1) changed = true;
  }
  if (!changed) return { canvas: out, changed, mask, face, plans };
  actx.putImageData(px, 0, 0);
  const soft = unreadable(source, sw, sh, size * sw / w), sctx = soft.getContext('2d');
  sctx.globalCompositeOperation = 'destination-in';
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(alpha, 0, 0, sw, sh);
  ctx.drawImage(soft, 0, 0);
  return { canvas: out, changed, mask, face, plans };
}

/** Mirrors GazeCore's Rules.swift for the parts this detector can tell apart. */
export function plan(sex, viewer, level) {
  const strict = level === 'strict';
  const man = viewer === 'man'
    ? { hips: true }
    : strict ? { hair: true, skin: true, clothes: true } : { hips: true };
  const woman = viewer === 'man'
    ? { hair: true, skin: true, clothes: strict, shape: true }
    : { hips: true };
  if (sex === 'man') return man;
  if (sex === 'woman') return woman;
  const both = {};
  for (const k of ['hair', 'skin', 'clothes', 'shape', 'hips']) both[k] = !!(man[k] || woman[k]);
  return both;
}

/** Looks at one part of the picture and adds what it sees to the maps. */
function segment({ segmenter }, image, maps, w, h, k, x, y, cw, ch, blend) {
  x = Math.max(0, Math.floor(x)); y = Math.max(0, Math.floor(y));
  cw = Math.min(w - x, Math.ceil(cw)); ch = Math.min(h - y, Math.ceil(ch));
  if (cw < 8 || ch < 8) return;
  const crop = canvas(256, 256), ctx = crop.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, x / k, y / k, cw / k, ch / k, 0, 0, 256, 256);
  const result = segmenter.segment(crop);
  const feather = Math.min(cw, ch) / 7;
  result.confidenceMasks.forEach((m, n) => {
    const src = m.getAsFloat32Array(), mw = m.width, mh = m.height, map = maps[n];
    for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
      const v = sample(src, mw, mh, (i + 0.5) * mw / cw - 0.5, (j + 0.5) * mh / ch - 0.5);
      const at = (y + j) * w + x + i;
      if (!blend) { map[at] = v; continue; }
      // Fade in from the crop's inner edges, which know less about their surroundings.
      const edge = Math.min(x ? i : 1e9, y ? j : 1e9, x + cw < w ? cw - 1 - i : 1e9, y + ch < h ? ch - 1 - j : 1e9);
      map[at] += (v - map[at]) * Math.min(1, edge / feather);
    }
  });
  result.close();
}

/** Areas worth a closer look. Neighbours share one, because every look takes time. */
function closeLooks(faces, w, h) {
  const area = c => (c.x2 - c.x) * (c.y2 - c.y);
  const looks = [];
  for (const f of [...faces].sort((a, b) => a.x - b.x)) {
    const c = { x: Math.max(0, f.x - f.w * 1.8), y: Math.max(0, f.y - f.h * 0.8),
      x2: Math.min(w, f.x + f.w * 2.8), y2: Math.min(h, f.y + f.h * 4), size: f.h };
    const last = looks[looks.length - 1];
    const both = last && { x: Math.min(last.x, c.x), y: Math.min(last.y, c.y), x2: Math.max(last.x2, c.x2), y2: Math.max(last.y2, c.y2), size: Math.max(last.size, c.size) };
    if (both && area(both) < Math.max(w * h * 0.5, area(c) * 1.3) && area(both) < area(c) * 2.5) looks[looks.length - 1] = both;
    else looks.push(c);
  }
  return looks.filter(c => area(c) < w * h * 0.65).sort((a, b) => b.size - a.size).slice(0, MAX_CLOSE_LOOKS);
}

/** Whether enough of the picture looks like skin or hair to look for people. */
function somebody(maps) {
  let n = 0;
  for (let i = 0; i < maps[0].length; i++) if (maps[HAIR][i] + maps[SKIN][i] + maps[FACE][i] > 0.5) n++;
  return n > maps[0].length * 0.004;
}

/** Faces, and boxes where clothes show the shape of the chest or hips. */
async function findFacesAndShapes({ ort, shaper }, image, k) {
  const longest = Math.max(image.width, image.height), size = longest > 420 ? 640 : 416;
  const c = canvas(size, size), ctx = c.getContext('2d', { willReadFrequently: true }), r = size / longest;
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(image, 0, 0, image.width * r, image.height * r);
  const px = ctx.getImageData(0, 0, size, size).data, n = size * size, input = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) input[j * n + i] = px[i * 4 + j] / 255;
  const out = Object.values(await shaper.run({ [shaper.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, size, size]) }))[0];
  const count = out.dims[2], at = (row, i) => out.data[row * count + i], f = k / r;

  const hits = [];
  for (let i = 0; i < count; i++) {
    const box = { x: at(0, i) * f, y: at(1, i) * f, bw: at(2, i) * f, bh: at(3, i) * f };
    const face = Math.max(at(4 + FACE_F, i), at(4 + FACE_M, i));
    if (face > FACE_SCORE) hits.push({ ...box, part: 'face', score: face });
    for (const c in SHAPES) if (at(4 + +c, i) > SHAPE_SCORE[SHAPES[c]]) hits.push({ ...box, part: SHAPES[c], score: at(4 + +c, i) });
  }
  hits.sort((a, b) => b.score - a.score); // many boxes describe the same thing: keep the best
  const best = [];
  for (const t of hits) if (!best.some(s => s.part === t.part && Math.hypot(s.x - t.x, s.y - t.y) < Math.max(s.bw, t.bw) * 0.4)) best.push(t);

  const shapes = best.filter(t => t.part !== 'face').map(t => ({ ...t, rx: t.bw * 0.65, ry: t.bh * 0.65 }));
  // The detector's face box is wide and starts at the brow. Make it a face from hairline to chin.
  const faces = best.filter(t => t.part === 'face').map(t => faceBox(t.x, t.y - t.bh * 0.17, t.bw * 0.83, t.bh * 1.25, t.score));
  return { faces, shapes };
}

const faceBox = (cx, cy, w, h, score) => ({ x: cx - w / 2, y: cy - h / 2, w, h, score, sex: 'unsure', sexScore: 0.5 });

/** The body detector sometimes sees a head the face detector missed, such as a masked one. */
function addFacesFromPoses(faces, poses, w, h) {
  for (const p of poses) {
    const nose = p[0], ears = Math.hypot(p[7].x - p[8].x, p[7].y - p[8].y), body = Math.hypot(p[11].x - p[12].x, p[11].y - p[12].y);
    if (nose.seen < 0.8 || nose.x < 0 || nose.y < 0 || nose.x > w || nose.y > h) continue;
    if (faces.some(f => Math.hypot(f.x + f.w / 2 - nose.x, f.y + f.h / 2 - nose.y) < f.h)) continue;
    const fw = Math.max(ears, body * 0.4);
    if (fw > 4) faces.push(faceBox(nose.x, nose.y, fw, fw * 1.3, 0.5));
  }
}

async function tellSex({ faceapi }, image, faces, k) {
  if (!faces.length) return;
  const crops = faces.map(f => {
    const c = canvas(112, 112), ctx = c.getContext('2d'), r = 112 / Math.max(f.w, f.h);
    ctx.fillRect(0, 0, 112, 112);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, f.x / k, f.y / k, f.w / k, f.h / k, 56 - f.w * r / 2, 56 - f.h * r / 2, f.w * r, f.h * r);
    return c;
  });
  for (const [i, f] of faces.entries()) { // one at a time: a new batch size makes the GPU start over
    const g = await faceapi.nets.ageGenderNet.predictAgeAndGender(crops[i]);
    f.age = g.age; f.sexScore = g.genderProbability;
    f.sex = g.genderProbability < SURE_OF_SEX ? 'unsure' : g.gender === 'female' ? 'woman' : 'man';
  }
}

/**
 * The detector often misses hips. When a woman's top is fitted, the rest of the
 * outfit usually is too, so her hips are hidden with it.
 */
function hipsBelow(seen, faces, poses, owner, w, h) {
  const found = [];
  faces.forEach((f, n) => {
    const chest = seen.filter(s => s.part === 'chest' && s.x >= 0 && s.y >= 0 && s.x < w && s.y < h
      && owner[(s.y | 0) * w + (s.x | 0)] === n).sort((a, b) => b.score - a.score)[0];
    if (!chest) return;
    const fx = f.x + f.w / 2, fy = f.y + f.h / 2;
    const pose = poses.find(p => Math.hypot(p[0].x - fx, p[0].y - fy) < f.h * 0.6 && p[23].seen > 0.5 && p[24].seen > 0.5);
    // Without a body outline, the hips are about as far below the chest as the chest is below the face.
    const x = pose ? (pose[23].x + pose[24].x) / 2 : fx + (chest.x - fx) * 2.1;
    const y = pose ? (pose[23].y + pose[24].y) / 2 : fy + Math.max(chest.y - fy, f.h) * 2.1;
    found.push({ part: 'hips', score: chest.score, x, y, rx: f.h * 1.3, ry: f.h * 1.35 });
  });
  return found;
}

/** Hips and thighs where the clothes follow the leg, measured across the thigh. */
function tightLegs(poses, maps, w, h) {
  const found = [];
  const dressed = (x, y) => {
    x = Math.round(x); y = Math.round(y);
    return x >= 0 && y >= 0 && x < w && y < h && maps[CLOTHES][y * w + x] > 0.5;
  };
  for (const p of poses) for (const [hip, knee] of [[23, 25], [24, 26]]) {
    if (p[hip].seen < 0.6 || p[knee].seen < 0.6 || p[knee].y > h) continue;
    const dx = p[knee].x - p[hip].x, dy = p[knee].y - p[hip].y, len = Math.hypot(dx, dy);
    if (len < 10) continue;
    const widths = [0.55, 0.65, 0.75, 0.85].map(t => {
      const x = p[hip].x + dx * t, y = p[hip].y + dy * t;
      if (!dressed(x, y)) return Infinity;
      let a = 0, b = 0;
      while (a < len && dressed(x - dy / len * a, y + dx / len * a)) a++;
      while (b < len && dressed(x + dy / len * b, y - dx / len * b)) b++;
      return (a + b) / len;
    });
    const width = Math.min(...widths);
    if (width > TIGHT_LEG) continue;
    for (let t = -0.15; t <= 0.8; t += 0.12)
      found.push({ part: 'hips', score: width, x: p[hip].x + dx * t, y: p[hip].y + dy * t, rx: len * 0.38, ry: len * 0.38 });
  }
  return found;
}

function shapePixels(shapes, w, h) {
  const out = new Uint8Array(w * h);
  for (const s of shapes)
    for (let y = Math.max(0, Math.floor(s.y - s.ry)); y <= Math.min(h - 1, s.y + s.ry); y++)
      for (let x = Math.max(0, Math.floor(s.x - s.rx)); x <= Math.min(w - 1, s.x + s.rx); x++)
        if (((x - s.x) / s.rx) ** 2 + ((y - s.y) / s.ry) ** 2 <= 1) out[y * w + x] = 1;
  return out;
}

/** Which face each pixel belongs to, or -1 when no face is near enough. */
function assignPixels(maps, faces, w, h) {
  const owner = new Int16Array(w * h).fill(-1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let best = 1, who = -1;
    faces.forEach((f, i) => {
      const dx = (x - f.x - f.w / 2) / (f.w * 9), below = (y - f.y - f.h / 2) / f.h;
      const d = Math.hypot(dx, below > 0 ? below / 18 : below / 3);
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

/**
 * Hands must stay clear, arms must not. The hand detector gives 21 points per
 * hand; where it misses one, the wrist and fingertips of the body detector are used.
 */
function handPixels(hands, poses, skin, w, h) {
  const out = new Float32Array(w * h);
  const put = (inside, x1, y1, x2, y2) => {
    for (let y = Math.max(0, Math.floor(y1)); y <= Math.min(h - 1, y2); y++)
      for (let x = Math.max(0, Math.floor(x1)); x <= Math.min(w - 1, x2); x++) if (inside(x, y)) out[y * w + x] = 1;
  };
  const line = (a, b, r) => { // a thick line with round ends
    const dx = b.x - a.x, dy = b.y - a.y, n = dx * dx + dy * dy || 1;
    put((x, y) => {
      const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / n));
      return Math.hypot(x - a.x - dx * t, y - a.y - dy * t) <= r;
    }, Math.min(a.x, b.x) - r, Math.min(a.y, b.y) - r, Math.max(a.x, b.x) + r, Math.max(a.y, b.y) + r);
  };
  for (const p of hands) {
    const palm = Math.hypot(p[0].x - p[9].x, p[0].y - p[9].y), wide = Math.hypot(p[5].x - p[17].x, p[5].y - p[17].y);
    const finger = Math.max(1.5, Math.max(palm, wide) * 0.17);
    for (const f of [1, 5, 9, 13, 17]) for (let j = f; j < f + 3; j++) line(p[j], p[j + 1], finger);
    // The palm, starting a little past the wrist so that no forearm is included.
    const wrist = { x: p[0].x + (p[9].x - p[0].x) * 0.2, y: p[0].y + (p[9].y - p[0].y) * 0.2 };
    for (const k of [1, 5, 9, 13, 17]) line(wrist, p[k], finger * 1.25);
    for (const [a, b] of [[1, 5], [5, 9], [9, 13], [13, 17]]) line(p[a], p[b], finger * 1.1);
  }
  for (const p of poses) for (const [wrist, elbow, ...tips] of [[15, 13, 17, 19, 21], [16, 14, 18, 20, 22]]) {
    if (p[wrist].seen < 0.6) continue;
    const c = { x: tips.reduce((s, t) => s + p[t].x, 0) / 3, y: tips.reduce((s, t) => s + p[t].y, 0) / 3 };
    const arm = Math.hypot(p[wrist].x - p[elbow].x, p[wrist].y - p[elbow].y);
    if (hands.some(q => Math.hypot(q[9].x - c.x, q[9].y - c.y) < Math.max(arm * 0.6, 8))) continue;
    const r = Math.max(Math.hypot(c.x - p[wrist].x, c.y - p[wrist].y) * 1.3, arm * 0.25);
    const ux = p[wrist].x - p[elbow].x, uy = p[wrist].y - p[elbow].y;
    // Only the hand's side of the wrist, and only skin: this is a guess.
    put((x, y) => Math.hypot(x - c.x, y - c.y) <= r && skin[y * w + x] > 0.4
      && (x - p[wrist].x) * ux + (y - p[wrist].y) * uy > 0, c.x - r, c.y - r, c.x + r, c.y + r);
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
  return scaled(scaled(step, bw, bh), w, h);
}

function scaled(from, w, h) {
  const c = canvas(w, h), ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(from, 0, 0, w, h);
  return c;
}

function canvas(w, h) {
  if (typeof document === 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

const fit = (w, h, side) => {
  const r = Math.min(1, side / Math.max(w, h));
  return [Math.max(1, Math.round(w * r)), Math.max(1, Math.round(h * r))];
};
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
