#!/usr/bin/env node
// The Gilded Flagon asset pipeline.
// Reads raw generated grid sheets from assets/raw/, strips the #FF00FF chroma
// key, trims + nearest-neighbor downscales each cell to exact pixel targets,
// composes final atlases, writes assets/asset-manifest.json and
// assets/contact-sheet.png. Run: node scripts/build-assets.mjs
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const KEY = [255, 0, 255];

const isKey = (r, g, b) => r > 168 && b > 168 && g < 130;

// copy region src -> dst (raw pixel copy)
function blit(src, sx, sy, w, h, dst, dx, dy) {
  for (let y = 0; y < h; y++) {
    const sRow = ((sy + y) * src.width + sx) * 4;
    const dRow = ((dy + y) * dst.width + dx) * 4;
    src.data.copy(dst.data, dRow, sRow, sRow + w * 4);
  }
}
// composite src over dst using src alpha (source-over, replaces dst)
function blitOver(src, dst, dx, dy) {
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const si = (y * src.width + x) * 4;
      const a = src.data[si + 3];
      const di = ((dy + y) * dst.width + (dx + x)) * 4;
      if (a === 255) {
        dst.data[di] = src.data[si]; dst.data[di + 1] = src.data[si + 1];
        dst.data[di + 2] = src.data[si + 2]; dst.data[di + 3] = 255;
      } else if (a > 0) {
        const af = a / 255, inv = 1 - af;
        dst.data[di] = Math.round(src.data[si] * af + dst.data[di] * inv);
        dst.data[di + 1] = Math.round(src.data[si + 1] * af + dst.data[di + 1] * inv);
        dst.data[di + 2] = Math.round(src.data[si + 2] * af + dst.data[di + 2] * inv);
        dst.data[di + 3] = 255;
      }
    }
  }
}

function readPng(p) {
  return PNG.sync.read(fs.readFileSync(p));
}
function writePng(png, p) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, PNG.sync.write(png));
}

// chroma -> alpha, then bbox trim of non-transparent pixels
function keyedTrim(png) {
  const out = new PNG({ width: png.width, height: png.height });
  for (let i = 0; i < png.width * png.height * 4; i += 4) {
    const [r, g, b] = [png.data[i], png.data[i + 1], png.data[i + 2]];
    if (isKey(r, g, b)) {
      out.data[i] = 0; out.data[i + 1] = 0; out.data[i + 2] = 0; out.data[i + 3] = 0;
    } else {
      out.data[i] = r; out.data[i + 1] = g; out.data[i + 2] = b; out.data[i + 3] = 255;
    }
  }
  let minX = png.width, minY = png.height, maxX = -1, maxY = -1;
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      if (out.data[(y * png.width + x) * 4 + 3] > 0) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  const w = maxX - minX + 1, h = maxY - minY + 1;
  const crop = new PNG({ width: w, height: h });
  blit(out, minX, minY, w, h, crop, 0, 0);
  return crop;
}

// nearest-neighbor resize. mode: 'fit-bottom' | 'fit-center' | 'stretch'
function resize(src, w, h, mode) {
  const out = new PNG({ width: w, height: h });
  if (mode === 'stretch') {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const sx = Math.min(src.width - 1, Math.floor((x + 0.5) * src.width / w));
      const sy = Math.min(src.height - 1, Math.floor((y + 0.5) * src.height / h));
      const si = (sy * src.width + sx) * 4, di = (y * w + x) * 4;
      out.data[di] = src.data[si]; out.data[di + 1] = src.data[si + 1];
      out.data[di + 2] = src.data[si + 2]; out.data[di + 3] = src.data[si + 3];
    }
    return out;
  }
  const scale = Math.min(w / src.width, h / src.height);
  const sw = Math.max(1, Math.round(src.width * scale));
  const sh = Math.max(1, Math.round(src.height * scale));
  const ox = Math.floor((w - sw) / 2);
  const oy = mode === 'fit-bottom' ? h - sh : Math.floor((h - sh) / 2);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const sx = Math.min(src.width - 1, Math.floor((x + 0.5) * src.width / sw));
    const sy = Math.min(src.height - 1, Math.floor((y + 0.5) * src.height / sh));
    const si = (sy * src.width + sx) * 4, di = ((y + oy) * w + (x + ox)) * 4;
    out.data[di] = src.data[si]; out.data[di + 1] = src.data[si + 1];
    out.data[di + 2] = src.data[si + 2]; out.data[di + 3] = src.data[si + 3];
  }
  return out;
}

function cellOf(sheet, grid, index, inset = 0.03) {
  const cw = sheet.width / grid.cols, ch = sheet.height / grid.rows;
  const cx = (index % grid.cols) * cw, cy = Math.floor(index / grid.cols) * ch;
  const x0 = Math.round(cx + cw * inset), y0 = Math.round(cy + ch * inset);
  const w = Math.round(cw * (1 - 2 * inset)), h = Math.round(ch * (1 - 2 * inset));
  const cell = new PNG({ width: w, height: h });
  blit(sheet, x0, y0, w, h, cell, 0, 0);
  return cell;
}

// ---------------- SHEET CONFIG -------------------------------------------
// modes:
//  'cell'        : one cell -> one tile (x,y,w,h in item.out)
//  'frames-h'    : one cell containing N frames side-by-side -> vertical strip
//  'row-frames'  : cells [cell .. cell+frames-1], one frame per cell -> vertical strip
//  'bg-cell'     : one cell, chroma off, stretch to w,h, own file
const A = 'assets/sprites';
const U = 'assets/ui';
const B = 'assets/bg';

const SHEETS = [
  {
    id: 'bg-eras', src: 'assets/raw/bg-{i}.png', perItemSrc: true, chroma: false,
    items: [
      ['bg.era.crossroads', 'assets/raw/bg-1.png', 320, 180, `${B}/era-crossroads.png`],
      ['bg.era.market-town', 'assets/raw/bg-2.png', 320, 180, `${B}/era-market-town.png`],
      ['bg.era.royal-capital', 'assets/raw/bg-3.png', 320, 180, `${B}/era-royal-capital.png`],
      ['bg.era.port-city', 'assets/raw/bg-4.png', 320, 180, `${B}/era-port-city.png`],
      ['bg.era.mountain-pass', 'assets/raw/bg-5.png', 320, 180, `${B}/era-mountain-pass.png`],
      ['bg.era.elven-wood', 'assets/raw/bg-6.png', 320, 180, `${B}/era-elven-wood.png`],
      ['bg.era.dragon-roost', 'assets/raw/bg-7.png', 320, 180, `${B}/era-dragon-roost.png`],
    ].map(([name, src, w, h, out]) => ({ name, src, out, w, h, frames: 1, fps: 1, anchor: [0, 0], mode: 'bg-cell' })),
  },
  ...[
    ['facades-1', 'crossroads', 0],
    ['facades-2', 'market-town', 1],
    ['facades-3', 'royal-capital', 2],
    ['facades-4', 'port-city', 3],
    ['facades-5', 'mountain-pass', 4],
  ].map(([id, era, i]) => ({
    id, src: `assets/raw/${id}.png`, grid: { cols: 1, rows: 1 }, mode: 'cell',
    fit: 'fit-bottom', out: `${A}/facades.png`,
    items: [{ name: `facade.stage${i + 1}`, cell: 0, x: i * 96, y: 0, w: 96, h: 96, frames: 1, fps: 1, anchor: [0.5, 1] }],
  })),
  ...[
    ['barkeep', 0], ['wench', 1], ['cook', 2], ['brewer', 3], ['bard', 4],
    ['stable-hand', 5], ['chambermaid', 6], ['jester', 7], ['master-chef', 8], ['alchemist', 9],
  ].map(([n, i]) => ({
    id: `staff-${n}`, src: `assets/raw/staff-${n}.png`, grid: { cols: 1, rows: 1 }, mode: 'frames-bob', frames: 2,
    fit: 'fit-bottom', out: `${A}/staff.png`,
    items: [{ name: `staff.${n}`, cell: 0, x: 0, y: i * 48, w: 16, h: 48, frameW: 16, frameH: 24, frames: 2, fps: 2, anchor: [0.5, 1] }],
  })),
  ...[
    ['peasant', 0], ['merchant', 1], ['guard', 2], ['noble', 3], ['monk', 4], ['king', 5],
    ['wizard', 6], ['elf', 7], ['dwarf', 8], ['goblin', 9], ['ghost', 10], ['bard', 11],
  ].map(([n, i]) => ({
    id: `patron-${n}`, src: `assets/raw/patron-${n}.png`, grid: { cols: 1, rows: 1 }, mode: 'frames-bob', frames: 2,
    fit: 'fit-bottom', out: `${A}/patrons.png`,
    items: [{ name: `patron.${n}`, cell: 0, x: 0, y: i * 48, w: 16, h: 48, frameW: 16, frameH: 24, frames: 2, fps: 2, anchor: [0.5, 1] }],
  })),
  ...[
    'coin1', 'coin2', 'coin3', 'coin4', 'gem', 'crown', 'bread', 'stew', 'ale', 'pie', 'roast', 'fish',
    'wine', 'mead', 'potion', 'cake', 'key', 'heart', 'star', 'hammer', 'scroll', 'chest', 'banner',
  ].map((n, i) => ({
    id: `icon-${n}`, src: `assets/raw/icon-${n}.png`, grid: { cols: 1, rows: 1 }, mode: 'cell',
    fit: 'fit-center', out: `${A}/icons.png`,
    items: [{ name: `icon.${n}`, cell: 0, x: (i % 4) * 16, y: Math.floor(i / 4) * 16, w: 16, h: 16, frames: 1, fps: 1, anchor: [0.5, 0.5] }],
  })),
  ...['sparkle', 'coin-burst', 'heart-float', 'zzz', 'smoke'].map((n, i) => ({
    id: `fx-${n}`, src: `assets/raw/fx-${n}.png`, grid: { cols: 1, rows: 1 }, mode: 'fx-derive', frames: 4,
    fit: 'fit-center', out: `${A}/fx.png`, derive: n,
    items: [{ name: `fx.${n}`, cell: 0, x: 0, y: i * 64, w: 16, h: 64, frameW: 16, frameH: 16, frames: 4, fps: 6, anchor: [0.5, 0.5] }],
  })),
  ...[
    'lantern', 'flower-box', 'cat', 'barrel', 'sign', 'fern', 'tapestry', 'chandelier', 'fireplace', 'harp',
  ].map((n, i) => ({
    id: `decor-${n}`, src: `assets/raw/decor-${n}.png`, grid: { cols: 1, rows: 1 }, mode: 'cell',
    fit: 'fit-bottom', out: `${A}/decor.png`,
    items: [
      { name: `dec.${n}`, cell: 0, x: (i % 4) * 16, y: Math.floor(i / 4) * 16,
        w: 16, h: 16, frames: 1, fps: 1, anchor: [0.5, 1] },
    ],
  })),
  {
    id: 'ui-parchment', src: 'assets/raw/ui-parchment.png', grid: { cols: 1, rows: 1 }, mode: 'cell',
    fit: 'stretch', items: [
      { name: 'ui.parchment', cell: 0, out: `${U}/parchment.png`, x: 0, y: 0, w: 48, h: 48, frames: 1, fps: 1, anchor: [0, 0] },
    ],
  },
  {
    id: 'ui-oak-frame', src: 'assets/raw/ui-oak-frame.png', grid: { cols: 1, rows: 1 }, mode: 'cell',
    fit: 'stretch', items: [
      { name: 'ui.oak-frame', cell: 0, out: `${U}/oak-frame.png`, x: 0, y: 0, w: 48, h: 48, frames: 1, fps: 1, anchor: [0, 0] },
    ],
  },
  {
    id: 'ui-button-normal', src: 'assets/raw/ui-button-normal.png', grid: { cols: 1, rows: 1 }, mode: 'cell',
    fit: 'stretch', items: [
      { name: 'ui.button-normal', cell: 0, out: `${U}/button.png`, x: 0, y: 0, w: 64, h: 20, frames: 1, fps: 1, anchor: [0, 0] },
    ],
  },
  {
    id: 'ui-button-pressed', src: 'assets/raw/ui-button-pressed.png', grid: { cols: 1, rows: 1 }, mode: 'cell',
    fit: 'stretch', items: [
      { name: 'ui.button-pressed', cell: 0, out: `${U}/button.png`, x: 0, y: 20, w: 64, h: 20, frames: 1, fps: 1, anchor: [0, 0] },
    ],
  },
  {
    id: 'ui-ribbon', src: 'assets/raw/ui-ribbon.png', grid: { cols: 1, rows: 1 }, mode: 'cell',
    fit: 'stretch', items: [
      { name: 'ui.ribbon', cell: 0, out: `${U}/ribbon.png`, x: 0, y: 0, w: 96, h: 24, frames: 1, fps: 1, anchor: [0, 0] },
    ],
  },
  {
    id: 'ui-bar-wood', src: 'assets/raw/ui-bar-wood.png', grid: { cols: 1, rows: 1 }, mode: 'cell',
    fit: 'stretch', items: [
      { name: 'ui.bar-wood', cell: 0, out: `${U}/bar-wood.png`, x: 0, y: 0, w: 96, h: 16, frames: 1, fps: 1, anchor: [0, 0] },
    ],
  },
  {
    id: 'ui-bar-gold', src: 'assets/raw/ui-bar-gold.png', grid: { cols: 1, rows: 1 }, mode: 'cell',
    fit: 'stretch', items: [
      { name: 'ui.bar-gold', cell: 0, out: `${U}/bar-gold.png`, x: 0, y: 0, w: 96, h: 16, frames: 1, fps: 1, anchor: [0, 0] },
    ],
  },
  {
    id: 'golden', src: 'assets/raw/golden.png', grid: { cols: 1, rows: 1 }, out: `${A}/golden.png`,
    items: [
      { name: 'golden.flagon', cell: 0, mode: 'cell', x: 0, y: 0, w: 16, h: 16, frames: 1, fps: 1, anchor: [0.5, 0.5], fit: 'fit-center' },
      { name: 'golden.shimmer', cell: 0, mode: 'shimmer-derive', x: 0, y: 16, w: 16, h: 64, frameW: 16, frameH: 16, frames: 4, fps: 6, anchor: [0.5, 0.5], fit: 'fit-center' },
    ],
  },
];

// ---------------- BUILD ---------------------------------------------------
const atlases = new Map(); // out -> {w,h,ops:[]}
const manifest = { format: 1, px: 16, assets: [] };
const warnings = [];
const seenTiles = new Map(); // hash -> first asset name (duplicate detector)
function tileHash(png) {
  let h = 2166136261;
  for (let i = 0; i < png.data.length; i++) { h ^= png.data[i]; h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function checkDup(name, tile) {
  const h = tileHash(tile);
  const first = seenTiles.get(h);
  if (first) warnings.push(`DUPLICATE tile: ${name} identical to ${first} (grid cell repetition - regenerate sheet)`);
  else seenTiles.set(h, name);
}

for (const sheet of SHEETS) {
  if (sheet.perItemSrc) {
    for (const item of sheet.items) {
      const src = path.join(ROOT, item.src);
      if (!fs.existsSync(src)) { warnings.push(`skip ${item.name} (no ${item.src})`); continue; }
      const png = readPng(src);
      const tile = resize(png, item.w, item.h, 'stretch');
      writePng(tile, path.join(ROOT, item.out));
      manifest.assets.push({
        name: item.name, file: path.relative(path.join(ROOT, 'assets'), path.join(ROOT, item.out)).split(path.sep).join('/'),
        x: 0, y: 0, w: item.w, h: item.h, frames: 1, frameW: item.w, frameH: item.h, fps: 1, anchor: item.anchor,
      });
    }
    continue;
  }
  const srcPath = path.join(ROOT, sheet.src);
  if (!fs.existsSync(srcPath)) { warnings.push(`skip sheet ${sheet.id} (no ${sheet.src})`); continue; }
  const full = readPng(srcPath);
  for (const item of sheet.items) {
    const mode = item.mode || sheet.mode;
    const fit = item.fit || sheet.fit || 'fit-center';
    const out = item.out || sheet.out;
    let tile;
    if (mode === 'cell') {
      const trimmed = keyedTrim(cellOf(full, sheet.grid, item.cell));
      if (!trimmed) { warnings.push(`empty cell ${item.cell} in ${sheet.id}`); continue; }
      tile = resize(trimmed, item.w, item.h, fit);
      checkDup(item.name, tile);
    } else if (mode === 'frames-h') {
      const trimmed = keyedTrim(cellOf(full, sheet.grid, item.cell));
      if (!trimmed) { warnings.push(`empty cell ${item.cell} in ${sheet.id}`); continue; }
      const strip = new PNG({ width: item.frameW, height: item.frameH * item.frames });
      const fw = Math.floor(trimmed.width / item.frames);
      for (let f = 0; f < item.frames; f++) {
        const frame = new PNG({ width: fw, height: trimmed.height });
        blit(trimmed, f * fw, 0, fw, trimmed.height, frame, 0, 0);
        const t = keyedTrim(frame) || frame;
        const r = resize(t, item.frameW, item.frameH, fit);
        blitOver(r, strip, 0, f * item.frameH);
      }
      tile = strip;
    } else if (mode === 'row-frames') {
      const strip = new PNG({ width: item.frameW, height: item.frameH * item.frames });
      let ok = true;
      for (let f = 0; f < item.frames; f++) {
        const trimmed = keyedTrim(cellOf(full, sheet.grid, item.cell + f));
        if (!trimmed) { ok = false; break; }
        const r = resize(trimmed, item.frameW, item.frameH, fit);
        blitOver(r, strip, 0, f * item.frameH);
      }
      if (!ok) { warnings.push(`missing frame in ${item.name}`); continue; }
      tile = strip;
    } else if (mode === 'frames-bob') {
      // frame 1 = 1px squash-bob of frame 0 (feet stay planted)
      const trimmed = keyedTrim(cellOf(full, sheet.grid, item.cell));
      if (!trimmed) { warnings.push(`empty cell ${item.cell} in ${sheet.id}`); continue; }
      const base = resize(trimmed, item.frameW, item.frameH, fit);
      checkDup(item.name, base);
      const strip = new PNG({ width: item.frameW, height: item.frameH * item.frames });
      blitOver(base, strip, 0, 0);
      const bob = new PNG({ width: item.frameW, height: item.frameH });
      blit(base, 0, 1, base.width, base.height - 1, bob, 0, 2);
      blit(base, 0, base.height - 1, base.width, 1, bob, 0, base.height);
      blitOver(bob, strip, 0, item.frameH);
      tile = strip;
    } else if (mode === 'fx-derive') {
      const trimmed = keyedTrim(cellOf(full, sheet.grid, item.cell));
      if (!trimmed) { warnings.push(`empty cell ${item.cell} in ${sheet.id}`); continue; }
      const base = resize(trimmed, item.frameW, item.frameH, fit);
      const strip = new PNG({ width: item.frameW, height: item.frameH * item.frames });
      const FX = {
        'sparkle':     [{ s: 0.5, dy: 0, a: 120 }, { s: 0.8, dy: 0, a: 190 }, { s: 1, dy: 0, a: 255 }, { s: 0.8, dy: 0, a: 150 }],
        'coin-burst':  [{ s: 0.6, dy: 2, a: 255 }, { s: 0.85, dy: 0, a: 255 }, { s: 1, dy: -3, a: 255 }, { s: 0.9, dy: -6, a: 140 }],
        'heart-float': [{ s: 0.7, dy: 3, a: 255 }, { s: 0.9, dy: 1, a: 255 }, { s: 1, dy: -1, a: 255 }, { s: 1, dy: -3, a: 130 }],
        'zzz':         [{ s: 0.6, dy: 2, a: 140 }, { s: 0.8, dy: 0, a: 200 }, { s: 1, dy: -2, a: 255 }, { s: 1, dy: -4, a: 120 }],
        'smoke':       [{ s: 0.6, dy: 2, a: 200 }, { s: 0.8, dy: 0, a: 160 }, { s: 1, dy: -3, a: 110 }, { s: 1.15, dy: -5, a: 60 }],
      }[sheet.derive] || [{ s: 1, dy: 0, a: 255 }, { s: 1, dy: 0, a: 255 }, { s: 1, dy: 0, a: 255 }, { s: 1, dy: 0, a: 255 }];
      for (let f = 0; f < item.frames; f++) {
        const p = FX[f];
        const sw = Math.max(1, Math.round(item.frameW * p.s));
        const sh = Math.max(1, Math.round(item.frameH * p.s));
        const scaled = resize(base, sw, sh, 'fit-center');
        const frame = new PNG({ width: item.frameW, height: item.frameH });
        const ox = Math.floor((item.frameW - sw) / 2);
        const oy = Math.floor((item.frameH - sh) / 2) + p.dy;
        for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
          const si = (y * sw + x) * 4;
          if (scaled.data[si + 3] < 40) continue;
          const dx = ox + x, dyy = oy + y;
          if (dx < 0 || dyy < 0 || dx >= item.frameW || dyy >= item.frameH) continue;
          const di = (dyy * item.frameW + dx) * 4;
          frame.data[di] = scaled.data[si]; frame.data[di + 1] = scaled.data[si + 1];
          frame.data[di + 2] = scaled.data[si + 2];
          frame.data[di + 3] = Math.round(scaled.data[si + 3] * p.a / 255);
        }
        blitOver(frame, strip, 0, f * item.frameH);
      }
      tile = strip;
    } else if (mode === 'shimmer-derive') {
      const trimmed = keyedTrim(cellOf(full, sheet.grid, item.cell));
      if (!trimmed) { warnings.push(`empty cell ${item.cell} in ${sheet.id}`); continue; }
      const base = resize(trimmed, item.frameW, item.frameH, fit);
      const strip = new PNG({ width: item.frameW, height: item.frameH * item.frames });
      const SPARKS = [[3, 3], [11, 2], [12, 11], [4, 12]];
      for (let f = 0; f < item.frames; f++) {
        const frame = new PNG({ width: item.frameW, height: item.frameH });
        blitOver(base, frame, 0, 0);
        // cross sparkle at rotating position, candle-gold
        const [sx, sy] = SPARKS[f];
        const gold = [255, 216, 107];
        const pts = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]];
        for (const [px, py] of pts) {
          const x = sx + px, y = sy + py;
          if (x < 0 || y < 0 || x >= item.frameW || y >= item.frameH) continue;
          const di = (y * item.frameW + x) * 4;
          frame.data[di] = gold[0]; frame.data[di + 1] = gold[1]; frame.data[di + 2] = gold[2]; frame.data[di + 3] = 255;
        }
        blitOver(frame, strip, 0, f * item.frameH);
      }
      tile = strip;
    } else {
      throw new Error(`unknown mode ${mode}`);
    }
    const key = out;
    if (!atlases.has(key)) atlases.set(key, { ops: [] });
    atlases.get(key).ops.push({ tile, item });
    manifest.assets.push({
      name: item.name, file: path.relative(path.join(ROOT, 'assets'), path.join(ROOT, out)).split(path.sep).join('/'),
      x: item.x, y: item.y, w: item.w, h: item.h,
      frames: item.frames, frameW: item.frameW ?? item.w, frameH: item.frameH ?? item.h,
      fps: item.fps ?? 1, anchor: item.anchor,
    });
  }
}

for (const [out, { ops }] of atlases) {
  const abs = path.join(ROOT, out);
  const base = fs.existsSync(abs) ? readPng(abs) : null;
  let w = base ? base.width : 0, h = base ? base.height : 0;
  for (const { tile, item } of ops) { w = Math.max(w, item.x + tile.width); h = Math.max(h, item.y + tile.height); }
  const canvas = new PNG({ width: w, height: h });
  if (base) blit(base, 0, 0, base.width, base.height, canvas, 0, 0);
  for (const { tile, item } of ops) blitOver(tile, canvas, item.x, item.y);
  writePng(canvas, abs);
}

manifest.assets.sort((a, b) => a.name.localeCompare(b.name));
fs.writeFileSync(path.join(ROOT, 'assets/asset-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`manifest: ${manifest.assets.length} assets`);

// ---------------- CONTACT SHEET -------------------------------------------
const FONT = {
  ' ': ['...', '...', '...', '...', '...'], '.': ['...', '...', '...', '...', '.#.'],
  '-': ['...', '...', '###', '...', '...'], ':': ['...', '.#.', '...', '.#.', '...'],
  ',': ['...', '...', '...', '.#.', '#..'], '!': ['#..', '#..', '#..', '...', '#..'],
  '/': ['..#', '..#', '.#.', '#..', '#..'], '?': ['###', '..#', '.#.', '...', '.#.'],
  '0': ['###', '#.#', '#.#', '#.#', '###'], '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###', '..#', '###', '#..', '###'], '3': ['###', '..#', '.##', '..#', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'], '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'], '7': ['###', '..#', '.#.', '.#.', '.#.'],
  '8': ['###', '#.#', '###', '#.#', '###'], '9': ['###', '#.#', '###', '..#', '###'],
  'a': ['...', '.##', '##.', '#.#', '.##'], 'b': ['#..', '###', '#.#', '#.#', '###'],
  'c': ['...', '###', '#..', '#..', '###'], 'd': ['..#', '.##', '#.#', '#.#', '.##'],
  'e': ['.##', '#.#', '###', '#..', '###'], 'f': ['.##', '#..', '##.', '#..', '#..'],
  'g': ['.##', '#.#', '#.#', '.##', '..#'], 'h': ['#..', '###', '#.#', '#.#', '#.#'],
  'i': ['.#.', '...', '.#.', '.#.', '.#.'], 'j': ['..#', '...', '..#', '..#', '##.'],
  'k': ['#..', '#.#', '##.', '##.', '#.#'], 'l': ['##.', '.#.', '.#.', '.#.', '###'],
  'm': ['##.', '#.#', '#.#', '#.#', '#.#'], 'n': ['...', '###', '#.#', '#.#', '#.#'],
  'o': ['.#.', '#.#', '#.#', '#.#', '.#.'], 'p': ['###', '#.#', '###', '#..', '#..'],
  'q': ['###', '#.#', '###', '..#', '..#'], 'r': ['##.', '#..', '#..', '#..', '#..'],
  's': ['.##', '#..', '.#.', '..#', '##.'], 't': ['#..', '##.', '#..', '#..', '.##'],
  'u': ['#.#', '#.#', '#.#', '#.#', '.##'], 'v': ['#.#', '#.#', '#.#', '.#.', '.#.'],
  'w': ['#.#', '#.#', '#.#', '#.#', '.#.'], 'x': ['#.#', '#.#', '.#.', '#.#', '#.#'],
  'y': ['#.#', '#.#', '.##', '..#', '##.'], 'z': ['###', '..#', '.#.', '#..', '###'],
};
function drawText(png, text, x, y, scale, rgb) {
  let cx = x;
  for (const ch of text.toLowerCase()) {
    const g = FONT[ch] || FONT['?'];
    for (let gy = 0; gy < 5; gy++) for (let gx = 0; gx < 3; gx++) {
      if (g[gy][gx] !== '#') continue;
      for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) {
        const px = cx + gx * scale + sx, py = y + gy * scale + sy;
        if (px < 0 || py < 0 || px >= png.width || py >= png.height) continue;
        const i = (py * png.width + px) * 4;
        png.data[i] = rgb[0]; png.data[i + 1] = rgb[1]; png.data[i + 2] = rgb[2]; png.data[i + 3] = 255;
      }
    }
    cx += 4 * scale;
  }
  return cx;
}

const sheetW = 1240;
const tiles = [];
for (const a of manifest.assets) {
  const png = readPng(path.join(ROOT, 'assets', a.file));
  const scale = a.w > 128 ? 1 : a.w > 32 ? 2 : 4;
  tiles.push({ a, png, scale, tw: a.w * scale, th: a.h * scale });
}
// flow layout
let cx = 16, cy = 16, rowH = 0; const sheetH = 4000;
const sheet = new PNG({ width: sheetW, height: sheetH });
for (let i = 0; i < sheet.width * sheet.height * 4; i += 4) {
  sheet.data[i] = 0x1b; sheet.data[i + 1] = 0x17; sheet.data[i + 2] = 0x12; sheet.data[i + 3] = 255;
}
const groups = new Map();
for (const t of tiles) {
  const g = t.a.name.split('.')[0];
  if (!groups.has(g)) {
    if (cy > 16) cy += 26;
    groups.set(g, cy);
    drawText(sheet, ' ' + g, cx, cy, 3, [232, 163, 61]);
    cx = 16; cy += 20; rowH = 0;
  }
  const boxW = t.tw + 12, boxH = t.th + 18;
  if (cx + boxW > sheetW - 16) { cx = 16; cy += rowH + 10; rowH = 0; }
  // outline box
  for (let x = cx; x < cx + boxW; x++) {
    for (const y of [cy, cy + boxH - 1]) {
      const i = (y * sheetW + x) * 4;
      sheet.data[i] = 0x4a; sheet.data[i + 1] = 0x3c; sheet.data[i + 2] = 0x2e; sheet.data[i + 3] = 255;
    }
  }
  for (let y = cy; y < cy + boxH; y++) {
    for (const x of [cx, cx + boxW - 1]) {
      const i = (y * sheetW + x) * 4;
      sheet.data[i] = 0x4a; sheet.data[i + 1] = 0x3c; sheet.data[i + 2] = 0x2e; sheet.data[i + 3] = 255;
    }
  }
  // checker under tile for transparency
  for (let y = 0; y < t.th; y++) for (let x = 0; x < t.tw; x++) {
    const dx = cx + 6 + x, dy = cy + 5 + y;
    const si = ((Math.floor(y / 4) + Math.floor(x / 4)) % 2) * 1;
    const i = (dy * sheetW + dx) * 4;
    if (sheet.data[i + 3] === 255 && ((Math.floor(y / 4) + Math.floor(x / 4)) % 2 === 0)) {
      sheet.data[i] = 0x26; sheet.data[i + 1] = 0x21; sheet.data[i + 2] = 0x1b;
    }
  }
  // nearest scale blit
  for (let y = 0; y < t.th; y++) for (let x = 0; x < t.tw; x++) {
    const sx = Math.floor(x / t.scale), sy = Math.floor(y / t.scale);
    const si = ((t.a.y + sy) * t.png.width + (t.a.x + sx)) * 4;
    if (t.png.data[si + 3] < 128) continue;
    const di = ((cy + 5 + y) * sheetW + (cx + 6 + x)) * 4;
    sheet.data[di] = t.png.data[si]; sheet.data[di + 1] = t.png.data[si + 1];
    sheet.data[di + 2] = t.png.data[si + 2]; sheet.data[di + 3] = 255;
  }
  drawText(sheet, t.a.name, cx + 6, cy + boxH - 12, 1, [200, 185, 160]);
  cx += boxW + 8;
  rowH = Math.max(rowH, boxH);
}
let finalH = cy + rowH + 24;
const trimmedSheet = new PNG({ width: sheetW, height: finalH });
blit(sheet, 0, 0, sheetW, finalH, trimmedSheet, 0, 0);
writePng(trimmedSheet, path.join(ROOT, 'assets/contact-sheet.png'));
console.log(`contact sheet: ${sheetW}x${finalH}`);
if (warnings.length) console.log('warnings:\n  ' + warnings.join('\n  '));
