#!/usr/bin/env node
/**
 * Build a studio character pack from one character folder of the Nano Banana 3 batch split
 * (the output of scripts/nb3-batch-split/batch_split.py), using only the parts it already has.
 *
 *   node "scripts/on-model/build a pack from an nb3 split.mjs" <split folder> <pack id> "<display name>"
 *        [--picture <source picture>]   avatar source (default: the "source" path in manifest.json)
 *        [--accent #E8578A] [--order N] [--creator "Name"] [--creator-url https://...] [--license "<one line>"]
 *        [--license-id CC-BY-NC-ND-4.0]  the card's license field (default: all rights reserved, not for redistribution)
 *        [--i18n <file.json>]           per-language card text, e.g. {"zh-CN": {"name": "..."}}, laid over the default copy
 *                                       (languages zh-CN, zh-TW, en, ja, ko; fields name, studioTitle, tagline,
 *                                       featureHint, keywords; checked before anything is written. Fields longer
 *                                       than the Workshop's limits get a warning.) --i18n and --license-id only
 *                                       go into pack.json, so they do nothing with --out or a kept pack.json.
 *        [--ears cat] [--hair-tie split|paint] [--hair-tie-box x0,y0,x1,y1] [--ear-overfill <px>]   (see below)
 *        [--write-pack-json]            rewrite src/characters/<id>/pack.json if it already exists
 *        [--sanity <file.png>]          also write a restack of every part, for a quick look
 *        [--out <folder>]               write the pack to <folder>/<id>/ instead, and leave pack.json alone
 *                                       (for checking a build without touching the studio)
 *
 * Expression parts (added 2026-12-13): when the split folder's parts/ also holds the files made by
 * "make expression parts.py" (eye_{R,L}_closed, eye_{R,L}_crease, eye_{R,L}_starry, mouth_cavity,
 * mouth_tongue, mouth_teeth, mouth_lip_open, mouth_pout, neck_shadow, named by their studio part ids),
 * they go in with the zIndex order, group, mesh and pivots of the 47 part table.  Closed eyes are used for
 * smiles only: the lashBend blink stays on (her 12-13 test: no ghosting). Arms sit behind the body.
 * A split without these files builds exactly as before.
 *
 * Complete tail (added 2026-12-13): when parts/ holds 16_tail_complete.png (made by "make expression
 * parts.py --only tail": the visible tail plus its hidden part painted up to the root at the hips), it is
 * the whale_tail, with the same mesh and the same pivot rule (the centre of its top band, which is the
 * root), and the tail piece cut from 01_back_hair is dropped. back_hair is still cut at the same row.
 * Without that file the build is byte for byte what it was.
 *
 * What it does, in order:
 *   1. Reads every full canvas RGBA sheet in <split folder>/parts with rigkit (native alpha only).
 *   2. Splits the combined sheets by the empty gap between their pieces, never by inventing art:
 *        01_back_hair  -> back_hair + whale_tail   (only when a separate piece sits below the face)
 *        03_arms       -> arm_R + arm_L            (gap between the arms, else the face's centre line)
 *        05_nose_mouth -> nose + mouth_closed      (gap between them, else everything stays "nose")
 *        15_headwear   -> head_fin_R + head_fin_L  (gap nearest the centre line, else headdress_main)
 *      `_R` is the character's right, which is the viewer's left, as in the split.
 *   3. Keeps the split's own canvas (no padding, no resampling). The renderer and stage fit any
 *      aspect, and the shipped "seria" pack already uses a 9:16 canvas.
 *   4. Computes schema 2 pixel anchors and pivots, builds the pack with rigkit's pack writer in a
 *      temporary folder (the dev server's watcher blocks folder renames inside public/), adds
 *      LICENSE.md, copies it all into public/characters/<id>/, then writes
 *      src/characters/<id>/pack.json if it is missing.
 *
 * It refuses to replace a public/characters/<id>/ folder that this script did not build.
 *
 * Added 2026-12-13 evening (her studio tests of Lily and Pip):
 *   Nose (always on): after the nose / mouth cut, the nose keeps only its largest alpha connected piece; any
 *        other piece (Lily: the top of the mouth line, cut off with the nose) goes to mouth_closed, so nothing
 *        dark stays still on the snout while the mouth moves. Faint pixels (alpha 8 or less) touching no piece
 *        stay with the nose. Vivi, Pip and Zuzu noses are one piece, so they build exactly as before.
 *   --hair-tie split|paint   a dark hair band (scrunchie) inside back_hair, found as the largest thick blob of
 *        dark pixels in the top of back_hair (above the face, unless --hair-tie-box x0,y0,x1,y1 gives the box).
 *        split: cut out as its own part `headdress_hair_tie` (MAID_HEADDRESS role: the head transform at the
 *               hair's crown depth, no back hair warp physics), drawn just above back_hair; the hole left in
 *               back_hair is filled from the hair around it.
 *        paint: the band's pixels are repainted from the hair around it, so nothing dark rides the hair warp.
 *        If 15_headwear draws the same band too (Lily: joined to her left ear, so it rode with cat_ear_L), that
 *        copy is taken out of the headwear (split: it goes into the hair tie part, over the back hair copy).
 *   --ear-overfill <px>      each animal ear's art is extended up to <px> straight down past its base, only
 *        where face_base, the side hair and the bangs (all drawn in front of the ears) cover it (see --ear-hide-at),
 *        so it is hidden at rest; when an ear moves, the gap shows more ear instead of background. Every pixel of the ear
 *        that is hidden at rest is also repainted with that fill (her test: a line at the base slid into view);
 *        the look at rest stays the same or within 5/255 (see --ear-hide-at). Clips or bows in the ear sheet are left alone. The ear pivots are
 *        still worked out from the ear as drawn.
 *   --ear-hide-at <1-255>    with --ear-overfill: how much the front layers must cover a pixel (of 255) for it to
 *        count as hidden at rest. Default 250, which also fills the hair's soft outer edge (255 leaves a dotted
 *        see-through line there); 255 keeps the look at rest exactly as it was.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseArgs } from 'node:util';
import { PNG } from 'pngjs';
import {
  alphaBounds,
  createAtomicPackWriter,
  createEmpty,
  extractLayerAlpha,
  loadRequiredPng,
} from '../rigkit/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const BUILT_BY = 'Built by scripts/on-model/build a pack from an nb3 split.mjs';
const SOLID = 16; // alpha above this counts as "part of the piece" when looking for gaps
const EAR_HIDE_AT = 250; // --ear-overfill: front cover (of 255) that counts as hidden at rest (--ear-hide-at)

// ---------- arguments ----------
const { values: opt, positionals } = parseArgs({
  options: {
    picture: { type: 'string' },
    accent: { type: 'string', default: '#E8578A' },
    order: { type: 'string' },
    ears: { type: 'string' },
    creator: { type: 'string' },
    'creator-url': { type: 'string' },
    i18n: { type: 'string' },
    'license-id': { type: 'string' },
    license: { type: 'string' },
    'hair-tie': { type: 'string' },
    'hair-tie-box': { type: 'string' },
    'ear-overfill': { type: 'string' },
    'ear-hide-at': { type: 'string' },
    'write-pack-json': { type: 'boolean', default: false },
    sanity: { type: 'string' },
    out: { type: 'string' },
  },
  allowPositionals: true,
});
// review 12-13: the studio's parseCreator drops any creator link that isn't https, silently; refuse it here instead
if (opt['creator-url'] !== undefined && !/^https:\/\/\S+$/.test(opt['creator-url'])) {
  console.error(`--creator-url must be an https:// link (the studio ignores anything else): ${opt['creator-url']}`);
  process.exit(1);
}
if (positionals.length !== 3) {
  console.error('Usage: node "scripts/on-model/build a pack from an nb3 split.mjs" <split folder> <pack id> "<display name>" [options]');
  process.exit(2);
}
// review 12-13 night: an empty --license-id would write an empty license field to the card; refuse it
if (opt['license-id'] !== undefined && !opt['license-id'].trim()) {
  console.error('--license-id is empty: give a license id (e.g. CC-BY-NC-ND-4.0), or leave the option out for "all rights reserved"');
  process.exit(1);
}
// review 12-13 night: --i18n is read and checked here, before anything is written, so a bad file stops the build
// with nothing changed. Locales are the studio's PackLocale list (src/characters/types.ts); card fields are the
// CharacterPackCopy fields the studio reads (parseRemoteCopy in src/packages/githubPackageRepo.ts).
const I18N_LOCALES = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko'];
const CARD_FIELDS = ['name', 'studioTitle', 'tagline', 'featureHint', 'keywords'];
const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
let i18nExtra = null;
if (opt.i18n !== undefined) {
  const fail = (why) => {
    console.error(`--i18n ${opt.i18n}: ${why}. Nothing was changed.`);
    process.exit(1);
  };
  let text;
  try {
    text = fs.readFileSync(opt.i18n, 'utf8');
  } catch (err) {
    fail(`could not read the file (${err.code ?? err.message})`);
  }
  try {
    i18nExtra = JSON.parse(text);
  } catch (err) {
    fail(`not valid JSON (${err.message})`);
  }
  if (!isPlainObject(i18nExtra)) fail('the file must hold one object of languages, e.g. {"zh-CN": {"name": "..."}}');
  for (const [lang, fields] of Object.entries(i18nExtra)) {
    if (!I18N_LOCALES.includes(lang)) fail(`unknown language "${lang}" (allowed: ${I18N_LOCALES.join(', ')})`);
    if (!isPlainObject(fields)) fail(`"${lang}" must be an object of card fields`);
    for (const [key, value] of Object.entries(fields)) {
      if (!CARD_FIELDS.includes(key)) fail(`"${lang}" has an unknown card field "${key}" (allowed: ${CARD_FIELDS.join(', ')})`);
      if (typeof value !== 'string' || !value.trim()) fail(`"${lang}.${key}" must be a non-empty string`);
    }
  }
}
const [splitDir, packId, displayName] = positionals;
if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(packId)) throw new Error(`Pack id must be lowercase letters, digits and hyphens: ${packId}`);
if (!displayName.trim()) throw new Error('A display name is required');
if (!/^#[0-9a-fA-F]{6}$/.test(opt.accent)) throw new Error(`Accent must look like #E8578A: ${opt.accent}`);
if (opt['hair-tie'] !== undefined && !['split', 'paint'].includes(opt['hair-tie'])) {
  throw new Error(`--hair-tie must be split or paint: ${opt['hair-tie']}`);
}
const hairTieBox = opt['hair-tie-box'] !== undefined ? opt['hair-tie-box'].split(',').map(Number) : null;
if (hairTieBox && (hairTieBox.length !== 4 || hairTieBox.some((v) => !Number.isInteger(v)))) {
  throw new Error(`--hair-tie-box must be four whole numbers x0,y0,x1,y1: ${opt['hair-tie-box']}`);
}
const earOverfill = opt['ear-overfill'] !== undefined ? Number(opt['ear-overfill']) : 0;
if (!Number.isInteger(earOverfill) || earOverfill < 0 || earOverfill > 200) {
  throw new Error(`--ear-overfill must be a whole number of pixels from 0 to 200: ${opt['ear-overfill']}`);
}
const earHideAt = opt['ear-hide-at'] !== undefined ? Number(opt['ear-hide-at']) : EAR_HIDE_AT;
if (!Number.isInteger(earHideAt) || earHideAt < 1 || earHideAt > 255) throw new Error(`--ear-hide-at must be a whole number from 1 to 255: ${opt['ear-hide-at']}`);

const partsDir = path.join(splitDir, 'parts');
if (!fs.existsSync(partsDir)) throw new Error(`No parts folder in ${splitDir}`);
const manifestPath = path.join(splitDir, 'manifest.json');
const splitManifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : {};

const targetDir = opt.out !== undefined
  ? path.join(path.resolve(opt.out), packId)
  : path.join(REPO_ROOT, 'public', 'characters', packId);
const packJsonPath = path.join(REPO_ROOT, 'src', 'characters', packId, 'pack.json');
if (fs.existsSync(targetDir)) {
  const lic = path.join(targetDir, 'LICENSE.md');
  if (!fs.existsSync(lic) || !fs.readFileSync(lic, 'utf8').includes(BUILT_BY)) {
    throw new Error(`${targetDir} exists and was not built by this script. Nothing was changed.`);
  }
}
if (opt.out === undefined && fs.existsSync(packJsonPath) && !fs.existsSync(targetDir)) {
  throw new Error(`${packJsonPath} already belongs to another pack. Pick a new id. Nothing was changed.`);
}

// ---------- pixel helpers ----------
const W0 = Array.isArray(splitManifest.size) ? splitManifest.size[0] : undefined;
const H0 = Array.isArray(splitManifest.size) ? splitManifest.size[1] : undefined;
let W = W0;
let H = H0;

function loadSheet(file, { required = false } = {}) {
  if (!fs.existsSync(path.join(partsDir, file))) {
    if (required) throw new Error(`Missing required sheet ${file} in ${partsDir}`);
    return null;
  }
  const src = loadRequiredPng(partsDir, file, W, H);
  W ??= src.width;
  H ??= src.height;
  const png = extractLayerAlpha(src, { mode: 'native', label: file });
  return alphaBounds(png, 6) ? png : null; // empty slot: skip
}

/** Counts of solid pixels per row (axis 'y') or per column (axis 'x'). */
function profile(png, axis) {
  const n = axis === 'y' ? png.height : png.width;
  const out = new Uint32Array(n);
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      if (png.data[(y * png.width + x) * 4 + 3] > SOLID) out[axis === 'y' ? y : x]++;
    }
  }
  return out;
}

/** Runs of non empty rows or columns, as [start, end] inclusive. */
function runs(png, axis) {
  const p = profile(png, axis);
  const out = [];
  let s = -1;
  for (let i = 0; i <= p.length; i++) {
    const on = i < p.length && p[i] > 0;
    if (on && s < 0) s = i;
    if (!on && s >= 0) { out.push([s, i - 1]); s = -1; }
  }
  return out;
}

/** Copy of png keeping only pixels whose coordinate on `axis` is < cut (side 0) or >= cut (side 1). */
function keepSide(png, axis, cut, side) {
  const out = createEmpty(png.width, png.height);
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const c = axis === 'y' ? y : x;
      if ((c < cut) === (side === 0)) {
        const i = (y * png.width + x) * 4;
        png.data.copy(out.data, i, i, i + 4);
      }
    }
  }
  return alphaBounds(out, 6) ? out : null;
}

/** Inclusive bounds of the solid pixels. */
function solidBounds(png) {
  return alphaBounds(png, SOLID) ?? alphaBounds(png, 6);
}

/** Alpha weighted centre of the visible pixels. */
function centroid(png) {
  let sx = 0, sy = 0, sw = 0;
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const a = png.data[(y * png.width + x) * 4 + 3];
      if (a > SOLID) { sx += x * a; sy += y * a; sw += a; }
    }
  }
  if (!sw) throw new Error('centroid of an empty layer');
  return [sx / sw, sy / sw];
}

/** Mean x of the solid pixels between rows y0 and y1 (inclusive). */
function bandCentreX(png, y0, y1) {
  let sx = 0, n = 0;
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(png.height - 1, Math.ceil(y1)); y++) {
    for (let x = 0; x < png.width; x++) {
      if (png.data[(y * png.width + x) * 4 + 3] > SOLID) { sx += x; n++; }
    }
  }
  return n ? sx / n : null;
}

const lumAt = (png, k) => 0.299 * png.data[k * 4] + 0.587 * png.data[k * 4 + 1] + 0.114 * png.data[k * 4 + 2];

/**
 * 8-connected components of the pixels where inMask(k) is true. Returns { labels (Int32Array, -1 = none),
 * sizes } with labels numbered in scan order.
 */
function components(w, h, inMask) {
  const labels = new Int32Array(w * h).fill(-1);
  const sizes = [];
  const stack = [];
  for (let s = 0; s < w * h; s++) {
    if (labels[s] >= 0 || !inMask(s)) continue;
    const id = sizes.length;
    let n = 0;
    labels[s] = id;
    stack.push(s);
    while (stack.length) {
      const k = stack.pop();
      n++;
      const x = k % w, y = (k - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const X = x + dx, Y = y + dy;
          if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
          const q = Y * w + X;
          if (labels[q] < 0 && inMask(q)) { labels[q] = id; stack.push(q); }
        }
      }
    }
    sizes.push(n);
  }
  return { labels, sizes };
}

/** Square erosion (grow = false) or dilation (grow = true) of a 0/1 mask by r pixels. */
function morph(mask, w, h, r, grow) {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = grow ? 0 : 1;
      for (let d = -r; d <= r; d++) {
        const X = x + d;
        const m = X < 0 || X >= w ? 0 : mask[y * w + X];
        if (grow ? m : !m) { v = grow ? 1 : 0; break; }
      }
      tmp[y * w + x] = v;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = grow ? 0 : 1;
      for (let d = -r; d <= r; d++) {
        const Y = y + d;
        const m = Y < 0 || Y >= h ? 0 : tmp[Y * w + x];
        if (grow ? m : !m) { v = grow ? 1 : 0; break; }
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

/**
 * Repaints the RGB of every pixel in `mask` from the hair around it. Known = outside the mask, alpha 200+, and
 * not line art or its soft edge (luminance 150+), so dark outlines touching the band do not bleed in. First from the outside in
 * (each ring takes the mean of its known neighbours), then smoothed as a harmonic fill (each masked pixel
 * relaxed to the mean of its masked and known neighbours, 300 rounds), so the patch has no ring streaks.
 * Alpha is left as it is.
 */
function fillFromSurroundings(png, mask) {
  const w = png.width, h = png.height;
  const known = new Uint8Array(w * h);
  const list = [];
  for (let k = 0; k < w * h; k++) {
    if (mask[k]) list.push(k);
    else if (png.data[k * 4 + 3] >= 200 && lumAt(png, k) >= 150) known[k] = 1;
  }
  const rgb = new Float32Array(w * h * 3);
  for (let k = 0; k < w * h; k++) if (known[k]) for (let c = 0; c < 3; c++) rgb[k * 3 + c] = png.data[k * 4 + c];
  const nbrs = (k) => {
    const x = k % w, y = (k - x) / w, out = [];
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy;
        if ((dx || dy) && X >= 0 && Y >= 0 && X < w && Y < h) out.push(Y * w + X);
      }
    }
    return out;
  };
  const near = new Map(list.map((k) => [k, nbrs(k)]));
  const done = new Uint8Array(w * h);
  let left = list.filter((k) => !known[k]);
  while (left.length) {
    const ring = [];
    for (const k of left) {
      let r = 0, g = 0, b = 0, n = 0;
      for (const q of near.get(k)) {
        if (!known[q] && !done[q]) continue;
        r += rgb[q * 3]; g += rgb[q * 3 + 1]; b += rgb[q * 3 + 2]; n++;
      }
      if (n) ring.push([k, r / n, g / n, b / n]);
    }
    if (!ring.length) throw new Error('fillFromSurroundings: no light hair around the band to fill from (--hair-tie expects light hair: band luminance under 70, fill from luminance 150 or more)');
    for (const [k, r, g, b] of ring) { rgb[k * 3] = r; rgb[k * 3 + 1] = g; rgb[k * 3 + 2] = b; done[k] = 1; }
    left = left.filter((k) => !done[k]);
  }
  for (let round = 0; round < 300; round++) {
    for (const k of list) {
      let r = 0, g = 0, b = 0, n = 0;
      for (const q of near.get(k)) {
        if (!known[q] && !mask[q]) continue;
        r += rgb[q * 3]; g += rgb[q * 3 + 1]; b += rgb[q * 3 + 2]; n++;
      }
      if (n) { rgb[k * 3] = r / n; rgb[k * 3 + 1] = g / n; rgb[k * 3 + 2] = b / n; }
    }
  }
  for (const k of list) for (let c = 0; c < 3; c++) png.data[k * 4 + c] = Math.round(rgb[k * 3 + c]);
}

const r2 = (v) => Number(v.toFixed(2));
const pt = (x, y) => [r2(x), r2(y)];

// ---------- read the split ----------
const sheets = {
  backHair: loadSheet('01_back_hair.png', { required: true }),
  body: loadSheet('02_body_inner.png', { required: true }),
  arms: loadSheet('03_arms.png'),
  face: loadSheet('04_face_base.png', { required: true }),
  noseMouth: loadSheet('05_nose_mouth.png'),
  hairSideR: loadSheet('12_hair_side_R.png'),
  hairSideL: loadSheet('13_hair_side_L.png'),
  bangs: loadSheet('14_hair_bangs.png'),
  headwear: loadSheet('15_headwear.png'),
};
const eyeLayers = ['sclera', 'iris', 'highlight_main', 'lashes_lower', 'lashes_upper'];
const eyeFile = { sclera: '06', iris: '07', highlight_main: '08', lashes_lower: '09', lashes_upper: '10' };
const eyes = { R: {}, L: {} };
for (const side of ['R', 'L']) {
  for (const k of eyeLayers) eyes[side][k] = loadSheet(`${eyeFile[k]}_eye_${side}_${k}.png`);
}
const brows = { R: loadSheet('11_brow_R.png'), L: loadSheet('11_brow_L.png') };
// Expression parts from "make expression parts.py", named by their studio part ids (all optional).
const eyeExtraLayers = ['starry', 'crease', 'closed'];
for (const side of ['R', 'L']) {
  for (const k of eyeExtraLayers) eyes[side][k] = loadSheet(`eye_${side}_${k}.png`);
}
const mouthSet = {};
for (const id of ['mouth_cavity', 'mouth_tongue', 'mouth_teeth', 'mouth_lip_open', 'mouth_pout']) mouthSet[id] = loadSheet(`${id}.png`);
const neckShadow = loadSheet('neck_shadow.png');
const tailComplete = loadSheet('16_tail_complete.png'); // the whole tail, hidden part included (optional)
if (!W || !H) throw new Error('Could not work out the canvas size');

const notes = [];

// ---------- head anchors ----------
const faceB = solidBounds(sheets.face);
const faceH = faceB.maxY - faceB.minY + 1;
function eyeCentre(side) {
  const src = eyes[side].iris ?? eyes[side].sclera;
  return src ? centroid(src) : null;
}
const eyeR = eyeCentre('R');
const eyeL = eyeCentre('L');
if (!eyeR || !eyeL) throw new Error('Both eyes need an iris or sclera layer to place the eye centres');
const headX = (eyeR[0] + eyeL[0]) / 2;
// Chin height, like the shipped packs, but never above the bottom of the mouth (a muzzle can sit
// at the very bottom of the face layer).
const mouthBottom = sheets.noseMouth ? solidBounds(sheets.noseMouth).maxY : -Infinity;
const chinY = Math.max(faceB.minY + faceH * 0.96, mouthBottom + faceH * 0.03);
const headPivot = pt(headX, chinY);
const neckPivot = pt(headX, chinY + faceH * 0.09);

// ---------- derived splits ----------
// Back hair and a separate tail piece below the face.
let backHair = sheets.backHair;
let tail = null;
{
  const rr = runs(sheets.backHair, 'y');
  const lower = rr.find((r, i) => i > 0 && r[0] > faceB.maxY);
  if (lower) {
    const prev = rr[rr.indexOf(lower) - 1];
    const cut = Math.round((prev[1] + lower[0]) / 2);
    backHair = keepSide(sheets.backHair, 'y', cut, 0);
    tail = keepSide(sheets.backHair, 'y', cut, 1);
    notes.push(tailComplete
      ? `01_back_hair split at row ${cut}: hair above; the tail piece below is dropped for 16_tail_complete`
      : `01_back_hair split at row ${cut}: hair above, tail (whale_tail) below`);
  } else {
    notes.push(tailComplete
      ? '01_back_hair has no separate piece below the face; kept whole as back_hair'
      : '01_back_hair has no separate piece below the face, so no tail part was made');
  }
  if (tailComplete) {
    tail = tailComplete;
    notes.push('whale_tail: 16_tail_complete.png (the whole tail, hidden part included)');
  }
}

// Hair tie (--hair-tie split|paint): a dark band inside back_hair that should not ride the back hair's warp.
// Lily (12-13 evening): the split drew the band twice, in 01_back_hair and again in 15_headwear, where it
// touches the left ear and so rode along as part of cat_ear_L. Both copies are handled.
/**
 * The band in one sheet: dark pixels (luminance under 70) in the box, opened by 3 px so thin line art drops
 * out, then the solid piece picked by pick(labels, sizes) (-1: none), plus its soft edge (within grow px and
 * luminance under 150), kept to the one piece joined to the band. Returns { mask, n, box } or null.
 */
function findBand(png, [x0, y0, x1, y1], pick, grow) {
  const w = png.width, h = png.height;
  const dark = new Uint8Array(w * h);
  for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y++) {
    for (let x = Math.max(0, x0); x <= Math.min(w - 1, x1); x++) {
      const k = y * w + x;
      if (png.data[k * 4 + 3] >= 128 && lumAt(png, k) < 70) dark[k] = 1;
    }
  }
  const opened = morph(morph(dark, w, h, 3, false), w, h, 3, true);
  const solid = components(w, h, (k) => opened[k] === 1);
  const core = solid.sizes.length ? pick(solid.labels, solid.sizes) : -1;
  if (core < 0) return null;
  const coreMask = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k++) if (solid.labels[k] === core) coreMask[k] = 1;
  const near = morph(coreMask, w, h, grow, true);
  const edge = (k) => near[k] && png.data[k * 4 + 3] > 0 && (coreMask[k] || lumAt(png, k) < 150);
  // Only the piece joined to the band: loose dark flecks of the strands around it stay where they are.
  const pieces = components(w, h, edge);
  const bandPiece = pieces.sizes.indexOf(Math.max(...pieces.sizes));
  const mask = new Uint8Array(w * h);
  const box = { minX: w, minY: h, maxX: -1, maxY: -1 };
  let n = 0;
  for (let k = 0; k < w * h; k++) {
    if (pieces.labels[k] !== bandPiece) continue;
    mask[k] = 1;
    n++;
    const x = k % w, y = (k - x) / w;
    box.minX = Math.min(box.minX, x); box.maxX = Math.max(box.maxX, x);
    box.minY = Math.min(box.minY, y); box.maxY = Math.max(box.maxY, y);
  }
  return { mask, n, box };
}
const ownCopy = (png) => { const c = createEmpty(png.width, png.height); png.data.copy(c.data); return c; };
let hairTie = null;
if (opt['hair-tie']) {
  const w = W, h = H;
  const bb = solidBounds(backHair);
  // Default search box: the top of back_hair, above the face (where a ponytail is gathered).
  const searchBox = hairTieBox ?? [bb.minX, bb.minY, bb.maxX, faceB.minY];
  const largest = (labels, sizes) => sizes.indexOf(Math.max(...sizes));
  const inHair = findBand(backHair, searchBox, largest, 5);
  if (!inHair) throw new Error(`--hair-tie: no solid dark band in back_hair inside ${searchBox.join(',')}`);
  // The same band in the headwear sheet: the solid dark piece there that overlaps the band in back_hair most.
  const inHeadwear = sheets.headwear && findBand(sheets.headwear, searchBox, (labels, sizes) => {
    const overlap = new Array(sizes.length).fill(0);
    for (let k = 0; k < w * h; k++) if (labels[k] >= 0 && inHair.mask[k]) overlap[labels[k]]++;
    const best = overlap.indexOf(Math.max(...overlap));
    return overlap[best] > 0 ? best : -1;
  }, 2); // 2 px, not 5: the band touches the ear there, and the ear keeps its outline
  if (inHeadwear) {
    // Crumbs of the band's soft edge left loose in the headwear (any piece lying wholly inside the band's box
    // plus 8 px, which an ear never does) go with it, so no dark speck rides the ear.
    const { box } = inHeadwear;
    const hw = sheets.headwear;
    const loose = components(w, h, (k) => hw.data[k * 4 + 3] > 0 && !inHeadwear.mask[k]);
    const inside = new Array(loose.sizes.length).fill(true);
    for (let k = 0; k < w * h; k++) {
      const id = loose.labels[k];
      if (id < 0 || !inside[id]) continue;
      const x = k % w, y = (k - x) / w;
      if (x < box.minX - 8 || x > box.maxX + 8 || y < box.minY - 8 || y > box.maxY + 8) inside[id] = false;
    }
    for (let k = 0; k < w * h; k++) {
      const id = loose.labels[k];
      if (id >= 0 && inside[id]) { inHeadwear.mask[k] = 1; inHeadwear.n++; }
    }
  }
  backHair = ownCopy(backHair); // the sheets themselves stay as read
  if (opt['hair-tie'] === 'split') {
    // The part is the band as it showed: the back hair copy with the headwear copy over it.
    hairTie = createEmpty(w, h);
    for (let k = 0; k < w * h; k++) if (inHair.mask[k]) backHair.data.copy(hairTie.data, k * 4, k * 4, k * 4 + 4);
    if (inHeadwear) {
      for (let k = 0; k < w * h; k++) {
        if (!inHeadwear.mask[k]) continue;
        const i = k * 4, a = sheets.headwear.data[i + 3] / 255, da = hairTie.data[i + 3] / 255;
        const oa = a + da * (1 - a);
        for (let c = 0; c < 3; c++) {
          hairTie.data[i + c] = Math.round((sheets.headwear.data[i + c] * a + hairTie.data[i + c] * da * (1 - a)) / (oa || 1));
        }
        hairTie.data[i + 3] = Math.round(oa * 255);
      }
    }
  }
  fillFromSurroundings(backHair, inHair.mask);
  if (inHeadwear) {
    sheets.headwear = ownCopy(sheets.headwear);
    for (let k = 0; k < w * h; k++) if (inHeadwear.mask[k]) sheets.headwear.data.fill(0, k * 4, k * 4 + 4);
    // review 12-13: a headwear sheet that held only the band is now empty; treat it as missing, not as ears
    if (!alphaBounds(sheets.headwear, 6)) { sheets.headwear = null; notes.push('15_headwear held only the hair tie: no headwear part'); }
  }
  const where = (f) => `${f.n} px at x ${f.box.minX}-${f.box.maxX}, y ${f.box.minY}-${f.box.maxY}`;
  notes.push(`hair tie (${opt['hair-tie']}), searched ${searchBox.join(',')}: in back_hair ${where(inHair)}` +
    (inHeadwear ? `; also in 15_headwear ${where(inHeadwear)}, taken out of the headwear` : '; none in 15_headwear') + '; ' +
    (opt['hair-tie'] === 'split'
      ? 'cut out as headdress_hair_tie above back_hair, the hole in back_hair filled from the hair around it'
      : 'repainted in back_hair from the hair around it'));
}

// Arms: the widest empty column gap, else the face's centre line.
let armR = null, armL = null;
if (sheets.arms) {
  const cr = runs(sheets.arms, 'x');
  let cut = Math.round(headX);
  let how = 'the face centre line (no empty gap between the arms)';
  if (cr.length >= 2) {
    let best = null;
    for (let i = 1; i < cr.length; i++) {
      const gap = [cr[i - 1][1], cr[i][0]];
      const mid = (gap[0] + gap[1]) / 2;
      if (!best || Math.abs(mid - headX) < Math.abs(best - headX)) best = mid;
    }
    cut = Math.round(best);
    how = 'the empty gap between the arms';
  }
  armR = keepSide(sheets.arms, 'x', cut, 0);
  armL = keepSide(sheets.arms, 'x', cut, 1);
  notes.push(`03_arms split at column ${cut} (${how}): viewer's left = arm_R, viewer's right = arm_L`);
}

// Nose and mouth: empty row gap, else everything stays the nose.
let nose = null, mouth = null;
let mouthCentroid = null; // of the mouth as cut, before any stray nose piece joins it
let thinCut = null; // the row of a thin-line nose/mouth cut (12-13 review: the stray-piece rule runs only after one)
if (sheets.noseMouth) {
  const rr = runs(sheets.noseMouth, 'y');
  if (rr.length >= 2) {
    const cut = Math.round((rr[rr.length - 2][1] + rr[rr.length - 1][0]) / 2);
    nose = keepSide(sheets.noseMouth, 'y', cut, 0);
    mouth = keepSide(sheets.noseMouth, 'y', cut, 1);
    notes.push(`05_nose_mouth split at row ${cut}: nose above, mouth_closed below`);
  } else {
    // 12-13 (Pip round 2): no empty row, but the nose blob and the closed mouth are often joined only by the thin
    // philtrum line. Cut at the first thin row below the nose's widest row, so mouth_closed can hide while talking.
    const png = sheets.noseMouth, W = png.width;
    const widths = [];
    for (let y = 0; y < png.height; y++) {
      let lo = -1, hi = -1;
      for (let x = 0; x < W; x++) if (png.data[(y * W + x) * 4 + 3] > 8) { if (lo < 0) lo = x; hi = x; }
      widths.push(lo < 0 ? 0 : hi - lo + 1);
    }
    const ys = widths.map((w, y) => (w > 0 ? y : -1)).filter((y) => y >= 0);
    let cut = null;
    if (ys.length) {
      const top = ys[0], bottom = ys[ys.length - 1], span = bottom - top + 1;
      let widest = top;
      for (let y = top; y < top + Math.ceil(span * 0.6); y++) if (widths[y] > widths[widest]) widest = y;
      const thin = Math.max(3, Math.round(widths[widest] * 0.12));
      for (let y = widest; y < bottom; y++) if (widths[y] > 0 && widths[y] <= thin) { cut = y + 1; break; }
    }
    if (cut !== null) {
      thinCut = cut;
      nose = keepSide(png, 'y', cut, 0);
      mouth = keepSide(png, 'y', cut, 1);
      notes.push('05_nose_mouth split at row ' + cut + ' (no empty gap: cut at the thin line under the nose): nose above, mouth_closed below');
    } else {
      nose = sheets.noseMouth;
      notes.push('05_nose_mouth has no gap between nose and mouth, so it stays one "nose" part');
    }
  }
  // 12-13 evening (Lily): a thin-line cut can leave a stray piece of the mouth line in the nose, which then stays
  // still on the snout while the mouth moves. The nose keeps its largest piece; a smaller piece that reaches within
  // 3 rows of the cut joins the mouth. Pieces away from the cut (nostril dots, highlights) stay with the nose, and an
  // empty-row cut never runs this (review 12-13: a mouth piece cannot land on the nose side there).
  if (nose && mouth && thinCut !== null) {
    // The mouth centre (pivot of the whole mouth set) stays where the cut put it: the moved piece is a
    // fleck of line art and should not pull the open mouth shapes off their pivot.
    mouthCentroid = centroid(mouth);
    const w = nose.width, h = nose.height;
    const { labels, sizes } = components(w, h, (k) => nose.data[k * 4 + 3] > 8);
    if (sizes.length > 1) {
      const keep = sizes.indexOf(Math.max(...sizes));
      // Faint edge pixels (alpha 1 to 8) go with the piece they touch, found outwards from the pieces.
      let frontier = [];
      for (let k = 0; k < w * h; k++) if (labels[k] >= 0) frontier.push(k);
      while (frontier.length) {
        const next = [];
        for (const k of frontier) {
          const x = k % w, y = (k - x) / w;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const X = x + dx, Y = y + dy;
              if (X < 0 || Y < 0 || X >= w || Y >= h) continue;
              const q = Y * w + X;
              if (labels[q] < 0 && nose.data[q * 4 + 3] > 0) { labels[q] = labels[k]; next.push(q); }
            }
          }
        }
        frontier = next;
      }
      const pieceMaxY = new Array(sizes.length).fill(-1);
      for (let k = 0; k < w * h; k++) if (labels[k] >= 0) pieceMaxY[labels[k]] = Math.max(pieceMaxY[labels[k]], (k - (k % w)) / w);
      const reachesCut = (l) => l !== keep && pieceMaxY[l] >= thinCut - 3;
      let moved = 0;
      const box = { minX: w, minY: h, maxX: -1, maxY: -1 };
      for (let k = 0; k < w * h; k++) {
        if (labels[k] < 0 || !reachesCut(labels[k])) continue;
        const i = k * 4, a = nose.data[i + 3] / 255, da = mouth.data[i + 3] / 255;
        // Over whatever the mouth already has there (normally nothing).
        const oa = a + da * (1 - a);
        for (let c = 0; c < 3; c++) {
          mouth.data[i + c] = Math.round((nose.data[i + c] * a + mouth.data[i + c] * da * (1 - a)) / (oa || 1));
        }
        mouth.data[i + 3] = Math.round(oa * 255);
        nose.data[i] = nose.data[i + 1] = nose.data[i + 2] = nose.data[i + 3] = 0;
        moved++;
        const x = k % w, y = (k - x) / w;
        box.minX = Math.min(box.minX, x); box.maxX = Math.max(box.maxX, x);
        box.minY = Math.min(box.minY, y); box.maxY = Math.max(box.maxY, y);
      }
      const nMoved = pieceMaxY.filter((_, l) => reachesCut(l)).length;
      notes.push(nMoved ? `nose: kept its largest piece; ${nMoved} piece(s) touching the cut, ${moved} px at x ${box.minX}-${box.maxX}, y ${box.minY}-${box.maxY}, moved to mouth_closed` : `nose: ${sizes.length} pieces, none touching the cut, unchanged`);
    } else {
      notes.push('nose: one piece, unchanged');
    }
  }
}

// Headwear: two pieces either side of the centre line become animal ears (head_fin, no LED tint).
let finR = null, finL = null, headdress = null;
if (sheets.headwear) {
  const cr = runs(sheets.headwear, 'x');
  if (cr.length >= 2) {
    let best = null;
    for (let i = 1; i < cr.length; i++) {
      const mid = (cr[i - 1][1] + cr[i][0]) / 2;
      if (!best || Math.abs(mid - headX) < Math.abs(best - headX)) best = mid;
    }
    const cut = Math.round(best);
    finR = keepSide(sheets.headwear, 'x', cut, 0);
    finL = keepSide(sheets.headwear, 'x', cut, 1);
    notes.push(`15_headwear split at column ${cut}: two ears as head_fin_R / head_fin_L`);
  } else {
    headdress = sheets.headwear;
    notes.push('15_headwear is one piece, kept as headdress_main');
  }
}

// Ear overfill (--ear-overfill <px>, her fix from her own older rig): each ear's art goes on down past its
// base, hidden behind the layers drawn in front of the ears, so a moving ear shows more ear, not a gap.
const finPivotR = finR && bottomBandPivot(finR); // pivots from the ears as drawn
const finPivotL = finL && bottomBandPivot(finL);
const finDrawnR = finR, finDrawnL = finL; // for the avatar crop
if (earOverfill > 0 && (finR || finL)) {
  const w = W, h = H;
  // Hidden at rest = the layers drawn in front of the ears together cover the pixel to --ear-hide-at of 255
  // (default 250). 12-13 evening, her field test (a line at the ear's base when it moved): with exactly 255 the
  // extension skipped the hair's soft outer edge (front cover 236 to 254), leaving a dotted see-through line
  // there. At 250 the look at rest changes by at most 5/255 of a change (Pip: 130 px, at most 3 levels).
  const front = [sheets.face, sheets.hairSideR, sheets.hairSideL, sheets.bangs].filter(Boolean);
  const cover = new Uint8Array(w * h);
  for (let k = 0; k < w * h; k++) {
    let clear = 1;
    for (const p of front) clear *= 1 - p.data[k * 4 + 3] / 255;
    cover[k] = Math.round((1 - clear) * 255);
  }
  const hidden = (k) => cover[k] >= earHideAt;
  const overfill = (ear, side) => {
    const out = createEmpty(w, h);
    ear.data.copy(out.data);
    // The ear itself is its largest solid piece (the sheet can also carry clips or bows on that side; those
    // are left exactly as they are).
    const { labels, sizes } = components(w, h, (k) => ear.data[k * 4 + 3] > SOLID);
    const main = sizes.indexOf(Math.max(...sizes));
    // Per column: the base (lowest pixel of the ear) and a fill colour from the ear above it (the median by
    // brightness of the opaque ear pixels 4 to 12 rows above the base, skipping any hidden at rest, so a line of fur ink does not streak), smoothed across 7 columns.
    const base = new Int32Array(w).fill(-1);
    const col = new Float32Array(w * 3);
    for (let x = 0; x < w; x++) {
      for (let y = h - 1; y >= 0; y--) if (labels[y * w + x] === main) { base[x] = y; break; }
      if (base[x] < 0) continue;
      const picks = [];
      for (let d = 4; d <= 12; d++) {
        const k = (base[x] - d) * w + x;
        if (base[x] - d >= 0 && labels[k] === main && ear.data[k * 4 + 3] === 255 && !hidden(k)) picks.push(k);
      }
      if (!picks.length) {
        for (let d = 4; d <= 12; d++) {
          const k = (base[x] - d) * w + x;
          if (base[x] - d >= 0 && labels[k] === main && ear.data[k * 4 + 3] === 255) picks.push(k);
        }
      }
      if (!picks.length) picks.push(base[x] * w + x);
      picks.sort((a, b) => lumAt(ear, a) - lumAt(ear, b));
      const k = picks[picks.length >> 1];
      for (let c = 0; c < 3; c++) col[x * 3 + c] = ear.data[k * 4 + c];
    }
    const paint = (k, r, g, b) => {
      out.data[k * 4] = Math.round(r);
      out.data[k * 4 + 1] = Math.round(g);
      out.data[k * 4 + 2] = Math.round(b);
      out.data[k * 4 + 3] = 255;
    };
    let added = 0, repainted = 0;
    for (let x = 0; x < w; x++) {
      if (base[x] < 0) continue;
      let r = 0, g = 0, b = 0, n = 0;
      for (let d = -3; d <= 3; d++) {
        const X = x + d;
        if (X < 0 || X >= w || base[X] < 0) continue;
        r += col[X * 3]; g += col[X * 3 + 1]; b += col[X * 3 + 2]; n++;
      }
      r /= n; g /= n; b /= n;
      // 12-13 evening (her field test, a line at the ear's base when it moves): every pixel of the ear
      // (its main piece, plus the faint edge around it) that is hidden at rest is repainted with the fill,
      // so nothing baked in there (a hair outline, a see-through edge) can slide into view.
      for (let y = 0; y <= base[x]; y++) {
        const k = y * w + x;
        if (out.data[k * 4 + 3] === 0 || !hidden(k)) continue;
        if (labels[k] >= 0 && labels[k] !== main) continue; // a clip or bow: left alone
        if (labels[k] < 0) {
          // A faint pixel: only the ear's own edge (touching its main piece), never a clip's.
          let touches = false;
          for (let dy = -2; dy <= 2 && !touches; dy++) {
            for (let dx = -2; dx <= 2 && !touches; dx++) {
              const X = x + dx, Y = y + dy;
              if (X >= 0 && Y >= 0 && X < w && Y < h && labels[Y * w + X] === main) touches = true;
            }
          }
          if (!touches) continue;
        }
        paint(k, r, g, b);
        repainted++;
      }
      for (let y = base[x] + 1; y <= Math.min(h - 1, base[x] + earOverfill); y++) {
        const k = y * w + x;
        if (!hidden(k) || out.data[k * 4 + 3] === 255) continue;
        paint(k, r, g, b);
        added++;
      }
    }
    notes.push(`ear overfill ${side}: ${added} px added up to ${earOverfill} px below the ear's base, ${repainted} px of the ear ` +
      `hidden at rest repainted, all behind ${front.length} front layer(s) covering ${earHideAt}/255 or more`);
    return out;
  };
  if (finR) finR = overfill(finR, 'R');
  if (finL) finL = overfill(finL, 'L');
}

// ---------- mouth centre ----------
let mouthCenter;
if (mouth) mouthCenter = pt(...(mouthCentroid ?? centroid(mouth)));
else if (nose) {
  const b = solidBounds(nose);
  mouthCenter = pt(headX, b.maxY);
} else mouthCenter = pt(headX, faceB.minY + faceH * 0.82);

// ---------- rear hair check (same rule as the ai-girls recipe, reported, not fatal) ----------
let holes = 0;
for (let i = 3; i < sheets.face.data.length; i += 4) {
  if (sheets.face.data[i] > 128 && backHair.data[i] < 128) holes++;
}
notes.push(holes
  ? `rear hair check: ${holes} face pixels have no back hair behind them (a gap may show when the head turns)`
  : 'rear hair check: back hair covers the whole face');

// ---------- pivots ----------
function topBandPivot(png, bandFrac, yFrac) {
  const b = solidBounds(png);
  const h = b.maxY - b.minY + 1;
  const x = bandCentreX(png, b.minY, b.minY + h * bandFrac) ?? (b.minX + b.maxX) / 2;
  return pt(x, b.minY + h * yFrac);
}
function bottomBandPivot(png) {
  const b = solidBounds(png);
  const h = b.maxY - b.minY + 1;
  const x = bandCentreX(png, b.maxY - h * 0.15, b.maxY) ?? (b.minX + b.maxX) / 2;
  return pt(x, b.maxY - h * 0.15);
}
function boxCentre(png) {
  const b = solidBounds(png);
  return pt((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2);
}

// ---------- part list, back to front ----------
const parts = [];
const add = (id, name, group, png, pivot, mesh, extra = {}) => {
  if (png) parts.push({ id, name, group, png, pivot, mesh, ...extra });
};
const backB = solidBounds(backHair);
const bodyB = solidBounds(sheets.body);

const tailPivot = tail && topBandPivot(tail, 0.06, 0.05);
if (tailComplete) {
  // The root should sit near the body's centre line, at the hips. If it is far off, the model probably
  // drew the tail curling up (its tip is the top band), and the pivot needs a look.
  const off = Math.abs(tailPivot[0] - headX) / (bodyB.maxX - bodyB.minX + 1);
  notes.push(`whale_tail pivot ${tailPivot} (root), ${(off * 100).toFixed(0)}% of the body width from the centre line${off > 0.2 ? ': CHECK, a root at the hips should be near the centre' : ''}`);
}
add('whale_tail', 'Tail', 'body', tail, tailPivot, [16, 18]);
add('back_hair', 'Back Hair', 'hair', backHair, pt(headX, backB.minY + (backB.maxY - backB.minY + 1) * 0.15), [16, 14]);
// --hair-tie split: headdress_* is the MAID_HEADDRESS role (partRole.ts). Its deform (webglRenderer.ts) is the head
// transform at CROWN_DEPTH, the depth the hair's roots also blend to, with no back hair warp and no hair relax; only
// the small accessory bounce (ParamCatEarBounce: up to 2 px at its ends, a 0.025 rad turn). Right above back_hair,
// so the ponytail hangs from it, and under the ears, face and front hair as the band was.
add('headdress_hair_tie', 'Hair Tie', 'accessory', hairTie, hairTie && boxCentre(hairTie), [6, 4]);
// 12-13, her field test (Zuzu): arms sit BEHIND the body, as the 47 part table says (arm_R/arm_L z2-3,
// body_inner z4), so round shoulder caps drawn into the arm layer hide under the torso.
add('arm_R', 'Right Arm', 'body', armR, armR && topBandPivot(armR, 0.14, 0.07), [10, 14]);
add('arm_L', 'Left Arm', 'body', armL, armL && topBandPivot(armL, 0.14, 0.07), [10, 14]);
add('body_inner', 'Body', 'body', sheets.body, pt(headX, bodyB.minY + (bodyB.maxY - bodyB.minY + 1) * 0.3), [16, 36]);
add('neck_shadow', 'Neck Shadow', 'body', neckShadow, neckPivot, [6, 4], { clipBy: 'body_inner' });
// 12-13 (Pip): --ears cat uses the studio's cat_ear role, which pins each ear's base to the crown it stands on
// (head_fin, the default, follows headwear motion unpinned; fine for Vivi's ears, Pip's lift off on head up/down).
const earId = opt.ears === 'cat' ? 'cat_ear' : 'head_fin';
add(earId + '_R', 'Right Animal Ear', 'accessory', finR, finPivotR, [8, 8]);
add(earId + '_L', 'Left Animal Ear', 'accessory', finL, finPivotL, [8, 8]);
add('face_base', 'Face Base', 'head', sheets.face, headPivot, [14, 14]);
add('nose', 'Nose', 'face', nose, nose && boxCentre(nose), [2, 2]);
const eyeMesh = {
  sclera: [8, 4], iris: [6, 6], highlight_main: [4, 4], starry: [4, 4],
  lashes_lower: [6, 2], lashes_upper: [8, 4], crease: [6, 2], closed: [8, 4],
};
const eyeName = {
  sclera: 'Sclera', iris: 'Iris', highlight_main: 'Highlight', starry: 'Starry Eye',
  lashes_lower: 'Lower Lashes', lashes_upper: 'Upper Lashes', crease: 'Crease', closed: 'Closed Eye',
};
// Back to front, as in the 47 part table; the expression parts are skipped when the split has none.
const eyeOrder = ['sclera', 'iris', 'highlight_main', 'starry', 'lashes_lower', 'lashes_upper', 'crease', 'closed'];
const overlay = { includeInSanity: false }; // drawn only for an expression, so left out of restacks
for (const side of ['R', 'L']) {
  const centre = side === 'R' ? eyeR : eyeL;
  const word = side === 'R' ? 'Right' : 'Left';
  for (const k of eyeOrder) {
    const clip = (k === 'iris' || k === 'highlight_main' || k === 'starry') && eyes[side].sclera ? `eye_${side}_sclera` : undefined;
    const extra = { ...(clip ? { clipBy: clip } : {}), ...(k === 'starry' || k === 'closed' ? overlay : {}) };
    add(`eye_${side}_${k}`, `${word} ${eyeName[k]}`, 'face', eyes[side][k], pt(...centre), eyeMesh[k], extra);
  }
}
// The open mouth: the cavity is the stencil the tongue and teeth are clipped into.
const inCavity = mouthSet.mouth_cavity ? { clipBy: 'mouth_cavity' } : {};
add('mouth_cavity', 'Mouth Cavity', 'face', mouthSet.mouth_cavity, mouthCenter, [8, 6], overlay);
add('mouth_tongue', 'Tongue', 'face', mouthSet.mouth_tongue, mouthCenter, [6, 4], { ...inCavity, ...overlay });
add('mouth_teeth', 'Teeth', 'face', mouthSet.mouth_teeth, mouthCenter, [6, 2], { ...inCavity, ...overlay });
add('mouth_lip_open', 'Open Lips', 'face', mouthSet.mouth_lip_open, mouthCenter, [8, 6], overlay);
add('mouth_pout', 'Pout', 'face', mouthSet.mouth_pout, mouthCenter, [8, 4], overlay);
add('mouth_closed', 'Closed Mouth', 'face', mouth, mouthCenter, [8, 4]);
add('brow_R', 'Right Brow', 'face', brows.R, brows.R && boxCentre(brows.R), [8, 2]);
add('brow_L', 'Left Brow', 'face', brows.L, brows.L && boxCentre(brows.L), [8, 2]);
add('hair_side_R', 'Right Side Hair', 'hair', sheets.hairSideR, sheets.hairSideR && topBandPivot(sheets.hairSideR, 0.05, 0), [10, 14]);
add('hair_side_L', 'Left Side Hair', 'hair', sheets.hairSideL, sheets.hairSideL && topBandPivot(sheets.hairSideL, 0.05, 0), [10, 14]);
add('hair_bangs', 'Bangs', 'hair', sheets.bangs, sheets.bangs && topBandPivot(sheets.bangs, 1, 0.2), [14, 12]);
add('headdress_main', 'Headwear', 'accessory', headdress, headdress && bottomBandPivot(headdress), [8, 8]);

// ---------- avatar: a square crop of the face from her picture, at native pixels ----------
function headBox() {
  let b = { ...faceB };
  for (const png of [sheets.bangs, finDrawnR, finDrawnL, headdress, sheets.headwear]) {
    const o = png && solidBounds(png);
    if (!o) continue;
    b = { minX: Math.min(b.minX, o.minX), minY: Math.min(b.minY, o.minY), maxX: Math.max(b.maxX, o.maxX), maxY: Math.max(b.maxY, o.maxY) };
  }
  return b;
}
function cropSquare(src, box) {
  const side = Math.min(src.width, src.height, Math.round(Math.max(box.maxX - box.minX, box.maxY - box.minY) * 1.2));
  const cx = (box.minX + box.maxX) / 2;
  const cy = (box.minY + box.maxY) / 2;
  const x0 = Math.max(0, Math.min(src.width - side, Math.round(cx - side / 2)));
  const y0 = Math.max(0, Math.min(src.height - side, Math.round(cy - side / 2)));
  const out = new PNG({ width: side, height: side });
  PNG.bitblt(src, out, x0, y0, side, side, 0, 0);
  return out;
}
let avatarPng;
let avatarFrom;
{
  const picturePath = opt.picture ?? splitManifest.source;
  const box = headBox();
  if (picturePath && fs.existsSync(picturePath)) {
    const pic = PNG.sync.read(fs.readFileSync(picturePath));
    if (pic.width === W && pic.height === H) {
      avatarPng = cropSquare(pic, box);
      avatarFrom = picturePath;
    } else {
      notes.push(`picture is ${pic.width}x${pic.height}, not the ${W}x${H} canvas, so the avatar comes from the parts instead`);
    }
  }
  if (!avatarPng) {
    const comp = createEmpty(W, H);
    for (const p of parts) {
      if (p.includeInSanity === false) continue; // closed eyes, open mouth and the like
      for (let i = 0; i < comp.data.length; i += 4) {
        const sa = p.png.data[i + 3] / 255;
        if (sa <= 0) continue;
        const da = comp.data[i + 3] / 255;
        const oa = sa + da * (1 - sa);
        for (let c = 0; c < 3; c++) comp.data[i + c] = Math.round((p.png.data[i + c] * sa + comp.data[i + c] * da * (1 - sa)) / oa);
        comp.data[i + 3] = Math.round(oa * 255);
      }
    }
    avatarPng = cropSquare(comp, box);
    avatarFrom = 'a restack of the parts';
  }
}

// ---------- write the pack ----------
const hasClosedEyes = Boolean(eyes.R.closed && eyes.L.closed); // made by "make expression parts.py"
// rigkit's writer stages the pack and swaps the folder in with a rename. The running dev server
// watches public/, and Windows refuses to rename a folder that a watcher holds open (EPERM), so the
// pack is built and validated in a temporary folder first, then its files are copied into place.
const buildRoot = fs.mkdtempSync(path.join(os.tmpdir(), `on-model pack ${packId} `));
const builtDir = path.join(buildRoot, packId);
const writer = createAtomicPackWriter(builtDir, packId, W, H);
let rig;
try {
  for (const p of parts) {
    writer.registerPart({
      id: p.id,
      name: p.name,
      nameZh: p.name,
      group: p.group,
      png: p.png,
      pivotPx: p.pivot,
      meshCols: p.mesh[0],
      meshRows: p.mesh[1],
      clipBy: p.clipBy,
      includeInSanity: p.includeInSanity,
    });
  }
  writer.writeAvatar(avatarPng);
  rig = writer.commit(
    {
      modelName: `${displayName} (Nano Banana 3 split, ${parts.length} parts)`,
      version: '0.1.0',
      headPivot,
      neckPivot,
      eyeLCenter: pt(...eyeL),
      eyeRCenter: pt(...eyeR),
      mouthCenter,
      bust: false,
    },
    opt.sanity ? path.resolve(opt.sanity) : null
  );
} catch (err) {
  writer.abort();
  throw err;
}

// commit() swaps the whole folder, so LICENSE.md goes in afterwards.
const licenseLine = opt.license ?? `${displayName} is the user's own original character. All rights reserved. Not for redistribution.`;
const splitName = path.resolve(splitDir).split(path.sep).slice(-2).join('/');
fs.writeFileSync(
  path.join(builtDir, 'LICENSE.md'),
  `# ${displayName}: artwork license\n\n` +
    `This file covers the artwork, layered PNG parts, avatar and character specific rig data under \`public/characters/${packId}/\`. ` +
    'They are not covered by the repository\'s AGPL-3.0 or its default asset license.\n\n' +
    `${licenseLine}\n\n` +
    '## Provenance\n\n' +
    `- Parts: the Nano Banana 3 batch split \`${splitName}\`, used as is. Hidden areas were painted by the model.\n` +
    (tailComplete ? '- Tail: `parts/16_tail_complete.png` from "make expression parts.py", the hidden part painted by the model.\n' : '') +
    (opt['hair-tie'] === 'split' ? '- Hair tie: cut out of the back hair by the builder (`--hair-tie split`); the hole filled from the hair around it.\n' : '') +
    (opt['hair-tie'] === 'paint' ? '- Hair tie: repainted from the hair around it by the builder (`--hair-tie paint`).\n' : '') +
    (earOverfill > 0 ? `- Ears: extended ${earOverfill} px below their base by the builder (\`--ear-overfill\`), hidden behind the face and front hair.\n` : '') +
    `- Avatar: cropped from ${avatarFrom === 'a restack of the parts' ? avatarFrom : 'her source picture'}.\n` +
    `- ${BUILT_BY}\n`
);

// Copy the finished pack into public/characters/<id>/, file by file (overwriting a previous build).
// Files a previous build left that this one no longer makes are listed, never deleted.
const builtFiles = [];
(function walk(rel) {
  for (const e of fs.readdirSync(path.join(builtDir, rel), { withFileTypes: true })) {
    const r = path.join(rel, e.name);
    if (e.isDirectory()) walk(r);
    else builtFiles.push(r);
  }
})('');
for (const rel of builtFiles) {
  fs.mkdirSync(path.dirname(path.join(targetDir, rel)), { recursive: true });
  fs.copyFileSync(path.join(builtDir, rel), path.join(targetDir, rel));
}
const leftovers = [];
(function walk(rel) {
  for (const e of fs.readdirSync(path.join(targetDir, rel), { withFileTypes: true })) {
    const r = path.join(rel, e.name);
    if (e.isDirectory()) walk(r);
    else if (!builtFiles.includes(r)) leftovers.push(r);
  }
})('');
if (leftovers.length) notes.push(`files from an earlier build that rig.json no longer uses: ${leftovers.join(', ')}`);
fs.rmSync(buildRoot, { recursive: true, force: true }); // our own temporary build folder

// pack.json: written when missing, or on request; never with --out.
const packJsonExists = fs.existsSync(packJsonPath);
let packJsonState = packJsonExists && !opt['write-pack-json'] ? 'kept as it was' : 'written';
if (packJsonExists && !opt['write-pack-json'] && opt.out === undefined && (opt.creator !== undefined || opt['creator-url'] !== undefined)) {
  notes.push('--creator / --creator-url NOT written: pack.json already exists; add --write-pack-json to update it');
}
// review 12-13 night: the card options only go into pack.json, so say so when pack.json is not written
{
  const cardOpts = [opt.i18n !== undefined && '--i18n', opt['license-id'] !== undefined && '--license-id'].filter(Boolean);
  if (cardOpts.length && opt.out !== undefined) {
    notes.push(`${cardOpts.join(' / ')} NOT used: --out leaves pack.json alone (the card text and license field live there)`);
  } else if (cardOpts.length && packJsonExists && !opt['write-pack-json']) {
    notes.push(`${cardOpts.join(' / ')} NOT written: pack.json already exists; add --write-pack-json to update it`);
  }
}
if (opt.out !== undefined) {
  packJsonState = 'left alone (--out)';
} else if (packJsonExists && !opt['write-pack-json']) {
  // A kept pack.json: make sure the lashBend blink stays on (see below).
  const kept = JSON.parse(fs.readFileSync(packJsonPath, 'utf8'));
  // 12-13, her field test (Vivi): lashBend stays ON with real closed eyes. With bent lashes a blink
  // closes the eye by itself and only a smile swaps in the closed layer, so a blink never ghosts.
  if (kept.render?.lashBend !== true) {
    kept.render = { ...(kept.render || {}), lashBend: true };
    fs.writeFileSync(packJsonPath, `${JSON.stringify(kept, null, 2)}\n`);
    packJsonState = 'kept, with lashBend turned on';
  }
} else {
  let order = opt.order !== undefined ? Number(opt.order) : null;
  if (order === null || !Number.isFinite(order)) {
    order = 0;
    const charsDir = path.join(REPO_ROOT, 'src', 'characters');
    for (const d of fs.readdirSync(charsDir)) {
      const f = path.join(charsDir, d, 'pack.json');
      if (d === packId || !fs.existsSync(f)) continue;
      const p = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (!p.collection && typeof p.order === 'number' && p.order < 100) order = Math.max(order, p.order + 1);
    }
  }
  const moves = ['head turn', 'breathing', 'hair physics', 'eyes that look around'];
  if (tail) moves.splice(3, 0, 'a swaying tail');
  if (finR) moves.splice(3, 0, 'bouncing ears');
  if (hasClosedEyes) moves.splice(moves.length - 1, 0, 'blinking');
  if (mouthSet.mouth_cavity) moves.splice(moves.length - 1, 0, 'talking');
  const copy = {
    name: displayName,
    studioTitle: `${displayName} Studio`,
    tagline: `Original character · ${parts.length} parts`,
    featureHint: `${moves.slice(0, -1).join(', ')} and ${moves[moves.length - 1]}`,
    keywords: `${displayName} ${packId} original character switch character`,
  };
  const packJson = {
    schema: 1,
    id: packId,
    creator: { name: opt.creator ?? displayName, ...(opt['creator-url'] ? { url: opt['creator-url'] } : {}) },
    order,
    accent: opt.accent.toUpperCase(),
    assetBase: `./characters/${packId}`,
    rig: 'rig.json',
    avatar: { candidates: ['avatar.png', 'parts/face_base.png'], badgeStyle: 'portrait' },
    // Without closed eye layers a blink would fade the whole eye out; with lashBend the upper
    // lash rides the closing lid and is the shut eye (the studio's own mode for that case).
    render: { bangsShadow: { alpha: 0.1, offsetY: 6 }, lashBend: true },
    license: opt['license-id'] ?? 'All rights reserved (the user\'s own original character, not for redistribution)',
    i18n: { 'zh-CN': copy, en: copy },
  };
  // 12-13 (Lily; her Chinese name 莉莉 was Wraith's suggestion, the character is vivianhaydon's): per-language card
  // text from a file, field by field over the English copy. The file was read and checked at the start.
  if (i18nExtra) {
    for (const [lang, fields] of Object.entries(i18nExtra)) {
      packJson.i18n[lang] = { ...copy, ...(packJson.i18n[lang] ?? {}), ...fields };
    }
  }
  // review 12-13 night: the Workshop (GitHub packs) cuts each card field at these lengths (parseRemoteCopy in
  // src/packages/githubPackageRepo.ts: control characters dropped, trimmed, then .slice(0, max), which counts
  // UTF-16 code units). A warning, not a stop: the local studio shows the whole text.
  const CARD_LIMITS = { name: 36, studioTitle: 48, tagline: 80, featureHint: 80, keywords: 120 };
  const cardLength = (s) => s.replace(/[\u0000-\u001f\u007f]/g, '').trim().length;
  // Checked as written: every language block, which is the default copy with any --i18n fields laid over it.
  // The same text in several blocks gets one line.
  const tooLong = new Map();
  for (const [lang, fields] of Object.entries(packJson.i18n)) {
    for (const [key, max] of Object.entries(CARD_LIMITS)) {
      if (typeof fields[key] !== 'string' || cardLength(fields[key]) <= max) continue;
      const from = fields[key] === copy[key] ? 'the default copy' : '--i18n';
      const k = `${key}\u0000${fields[key]}`;
      if (!tooLong.has(k)) tooLong.set(k, { key, max, n: cardLength(fields[key]), from, langs: [] });
      tooLong.get(k).langs.push(lang);
    }
  }
  for (const t of tooLong.values()) {
    console.warn(`warning: card ${t.key} (${t.langs.join(', ')}, from ${t.from}) is ${t.n} characters; the Workshop cuts it at ${t.max}`);
  }
  fs.mkdirSync(path.dirname(packJsonPath), { recursive: true });
  fs.writeFileSync(packJsonPath, `${JSON.stringify(packJson, null, 2)}\n`);
}

// ---------- report ----------
console.log(`OK ${packId}: ${rig.parts.length} parts on a ${W}x${H} canvas -> ${opt.out !== undefined ? targetDir : `public/characters/${packId}`}`);
console.log(`   parts: ${rig.parts.map((p) => p.id).join(', ')}`);
console.log(`   headPivot ${headPivot}  neckPivot ${neckPivot}  eyeR ${rig.eyeRCenter}  eyeL ${rig.eyeLCenter}  mouth ${mouthCenter}`);
console.log(`   avatar: ${avatarPng.width}x${avatarPng.height} from ${avatarFrom}`);
console.log(`   pack.json: ${packJsonState} (${path.relative(REPO_ROOT, packJsonPath)})`);
for (const n of notes) console.log(`   note: ${n}`);
