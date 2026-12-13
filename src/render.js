// The ASCII renderer. Draws the current background plate as a grid of characters on a 2D canvas.
//
// How it works, once per new frame of the plate:
//   1. Sample: draw the current sprite sheet frame, cover fitted around the scene's focal point, into a tiny canvas
//      with one pixel per character cell, and read the pixels back. That is the brightness of every cell.
//   2. Level: stretch the brightness between its 6th and 97th percentile, bend it with a gamma so shadows stay empty (auto levels, smoothed over time so the
//      picture does not pump), add a small ordered dither, and pick a step on the current ramp for each cell.
//   3. Draw: coarse grids use four or five shade blocks drawn from a tiny tile atlas; finer grids write each row
//      as one string of characters with fillText, which is fast because the font is monospaced.
//
// The look follows one number, the visual signal (0 to 100), which eases toward the game's signal over 600 ms:
// cell size (26 px down to 7 px on desktop), ramp length (4 glyphs up to 60), font weight and ink colour.
// Ramps are measured, not guessed: each candidate glyph is drawn once and sorted by how many pixels it fills.
import { lerp, clamp, smoothstep } from "./util.js";

const CANDIDATES = "!\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_abcdefghijklmnopqrstuvwxyz{|}~";
const BLOCK_STEPS = { 4: [0, 0.25, 0.5, 1], 5: [0, 0.25, 0.5, 0.75, 1] };
const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16 - 0.5);
const COLD = [146, 170, 156], NEUTRAL = [216, 212, 203], WARM = [92, 58, 28]; // warm ink is brown, on paper
const BG_COLD = [8, 12, 10], BG_NEUTRAL = [13, 13, 12], BG_WARM = [238, 224, 196];
const EASE_MS = 900; // long enough to see the grid change, short enough not to wait for
const GAMMA = 1.55; // keeps shadows empty so the picture has somewhere to rest
const PAPER_GAMMA = 2.2; // on paper, only real shadows get dense ink
const BLACK_POINT = 20; // 0..255: anything darker is empty space
const MIN_SPAN = 110; // the levels window is never narrower than this
const DITHER = 0.6; // ordered dither, in ramp steps: smooths banding on short ramps
const BUDGET_MS = 11; // average draw cost above which the grid coarsens by a pixel

const mix3 = (a, b, t) => a.map((v, i) => Math.round(lerp(v, b[i], t)));
const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;

/** Map the visual signal to the grid and ramp. Exported so the tests and the README can show the numbers. */
export function lookFor(signal, { small = false, bias = 0 } = {}) {
  const s = clamp(signal, 0, 100) / 100;
  const [coarse, fine] = small ? [20, 8] : [26, 7];
  return {
    cellH: lerp(coarse, fine, s) + bias,
    rampLength: Math.round(4 + 56 * Math.pow(s, 1.5)),
    weight: Math.round(lerp(780, small ? 200 : 360, s)), // small glyphs carry more ink, so phones go lighter
  };
}

export function createRenderer(canvas, { fontFamily = '"Martian Mono", ui-monospace, monospace', onColours = () => {} } = {}) {
  const ctx = canvas.getContext("2d");
  const sampler = document.createElement("canvas");
  const sctx = sampler.getContext("2d", { willReadFrequently: true });
  const titleMask = document.createElement("canvas");
  const tctx = titleMask.getContext("2d", { willReadFrequently: true });

  // ---------- state ----------
  const images = new Map(); // plate id -> { img, ready }
  let plate = null, focal = [0.5, 0.5];
  let look = { signal: 35, warm: 0, title: false }; // where the look is heading
  let vis = { signal: 35, warm: 0 }; // where it is now (eased)
  let tween = null;
  let moving = true; // false freezes the plate on one frame and makes look changes instant
  let raf = 0, running = false, visible = true, onScreen = true;
  let t0 = performance.now(), lastFrameIndex = -1, dirty = true;
  let W = 0, H = 0, dpr = 1, small = false;
  let bias = 0; // extra pixels of cell height added by the frame budget guard
  let levels = { lo: 0, hi: 255, fresh: true };
  let prevLum = null, blend = 1, blendStart = 0; // crossfade between plates
  const stats = { atBias0: [], draws: 0, avgMs: 0, lastMs: 0, cellH: 0, cols: 0, rows: 0, bias: 0, ramp: 0, mode: "" };
  let budget = { n: 0, sum: 0 };
  let stageTarget = null, stageNow = { x: 0, y: 0, w: 1, h: 1 }; // eases toward the target so the subject slides

  // ---------- glyph ramps, measured ----------
  const coverageByWeight = new Map();
  function coverage(weight) {
    const key = Math.round(weight / 40) * 40;
    if (coverageByWeight.has(key)) return coverageByWeight.get(key);
    const c = document.createElement("canvas");
    const S = 40;
    c.width = S; c.height = Math.round(S * 1.4);
    const g = c.getContext("2d", { willReadFrequently: true });
    g.font = `${key} ${S}px ${fontFamily}`;
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = "#fff";
    const list = [];
    for (const ch of CANDIDATES) {
      g.clearRect(0, 0, c.width, c.height);
      g.fillText(ch, S / 2, c.height / 2);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 3; i < d.length; i += 4) sum += d[i];
      list.push({ ch, ink: sum / (255 * c.width * c.height) });
    }
    list.sort((a, b) => a.ink - b.ink);
    coverageByWeight.set(key, list);
    return list;
  }

  // Pick n characters whose ink coverage is spread evenly from blank to the darkest glyph.
  const rampCache = new Map();
  function glyphRamp(n, weight) {
    const key = `${n}:${Math.round(weight / 40) * 40}`;
    if (rampCache.has(key)) return rampCache.get(key);
    const list = coverage(weight);
    const max = list[list.length - 1].ink;
    const used = new Set();
    const out = [" "];
    for (let i = 1; i < n; i++) {
      const target = (i / (n - 1)) * max;
      let best = null, bestD = Infinity;
      for (const g of list) {
        if (used.has(g.ch)) continue;
        const d = Math.abs(g.ink - target);
        if (d < bestD) { bestD = d; best = g; }
      }
      used.add(best.ch);
      out.push(best.ch);
    }
    // keep the order by coverage (picking nearest can swap neighbours)
    const order = new Map(list.map((g, i) => [g.ch, i]));
    const sorted = [" ", ...out.slice(1).sort((a, b) => order.get(a) - order.get(b))];
    const codes = Uint16Array.from(sorted, (ch) => ch.charCodeAt(0));
    rampCache.set(key, codes);
    if (rampCache.size > 64) rampCache.delete(rampCache.keys().next().value);
    return codes;
  }

  // ---------- block tiles for the coarsest grids ----------
  const tileCache = new Map();
  function blockTiles(cw, ch, steps) {
    const key = `${cw}x${ch}:${steps.length}`;
    if (tileCache.has(key)) return tileCache.get(key);
    const c = document.createElement("canvas");
    c.width = cw * steps.length; c.height = ch;
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    const gap = Math.max(1, Math.round(cw * 0.12));
    const dot = Math.max(1, Math.round(cw / 6));
    steps.forEach((cov, k) => {
      const x0 = k * cw;
      if (cov >= 1) { g.fillRect(x0, 0, cw - gap, ch - gap); return; }
      if (cov <= 0) return;
      for (let y = 0; y < ch - gap; y += dot) for (let x = 0; x < cw - gap; x += dot) {
        const a = ((x / dot) & 1) + 2 * ((y / dot) & 1); // 2x2 screen: 0,1,2,3
        const on = cov <= 0.25 ? a === 0 : cov <= 0.5 ? a === 0 || a === 3 : a !== 3;
        if (on) g.fillRect(x0 + x, y, dot, dot);
      }
    });
    tileCache.set(key, c);
    if (tileCache.size > 6) { const k = tileCache.keys().next().value; const old = tileCache.get(k); old.width = old.height = 0; tileCache.delete(k); }
    return c;
  }

  // One repeating pattern per shade tile, so a run of equal cells is a single fillRect.
  let patKey = "", pats = [];
  function patternsFor(tiles, tw, th, n) {
    const key = `${tw}x${th}:${n}`;
    if (key === patKey) return pats;
    patKey = key;
    pats = [];
    for (let k = 0; k < n; k++) {
      const one = document.createElement("canvas");
      one.width = tw; one.height = th;
      one.getContext("2d").drawImage(tiles, k * tw, 0, tw, th, 0, 0, tw, th);
      pats.push(ctx.createPattern(one, "repeat"));
    }
    return pats;
  }

  // ---------- plates ----------
  function load(p) {
    if (!p) return Promise.resolve(null);
    let e = images.get(p.id);
    if (e && e.file === p.file) return e.promise;
    const img = new Image();
    img.decoding = "async";
    e = { file: p.file, img, ready: false };
    e.promise = new Promise((resolve) => {
      img.onload = () => { e.ready = true; dirty = true; resolve(e); };
      img.onerror = () => resolve(null); // a missing plate leaves the scene dark; the game still plays
    });
    img.src = p.file;
    images.set(p.id, e);
    return e.promise;
  }

  function setPlate(p, f = [0.5, 0.5]) {
    if (p && plate && p.id === plate.id) { focal = f; return; }
    if (lum && plate) { prevLum = { data: lum.slice(), cols, rows }; blend = 0; blendStart = performance.now(); }
    plate = p; focal = f;
    levels.fresh = true;
    lastFrameIndex = -1;
    dirty = true;
    load(p);
  }

  // ---------- stage: the free part of the screen, in CSS px ----------
  function setStage(rect) {
    const r = rect || { x: 0, y: 0, w: W, h: H };
    const same = stageTarget && ["x", "y", "w", "h"].every((k) => Math.abs(stageTarget[k] - r[k]) < 12);
    if (same) return;
    stageTarget = { ...r };
    if (!moving || stageNow.w <= 1) stageNow = { ...r };
    maskFor = "";
    dirty = true;
  }
  function easeStage() {
    if (!stageTarget) return false;
    let moved = false;
    for (const k of ["x", "y", "w", "h"]) {
      const d = stageTarget[k] - stageNow[k];
      if (Math.abs(d) > 0.5) { stageNow[k] += d * 0.14; moved = true; } else stageNow[k] = stageTarget[k];
    }
    if (moved) maskFor = "";
    return moved;
  }

  // ---------- look ----------
  function setLook(next) {
    const target = { signal: next.signal ?? look.signal, warm: next.warm ?? look.warm };
    look = { ...look, ...next };
    if (!moving) { vis = { ...target }; tween = null; }
    else tween = { from: { ...vis }, to: target, start: performance.now() };
    dirty = true;
  }

  function setMoving(on) {
    moving = on;
    if (!on && tween) { vis = { ...tween.to }; tween = null; }
    dirty = true;
  }

  // ---------- grid ----------
  let cols = 0, rows = 0, cw = 0, ch = 0, fontPx = 0, advance = 0.62, ox = 0, oy = 0;
  let lum = null, codes = null, rowBuf = null, gridKey = "";

  function measureAdvance(weight) {
    ctx.font = `${weight} 100px ${fontFamily}`;
    return ctx.measureText("M").width / 100;
  }

  function ensureGrid(lk) {
    const key = `${W}x${H}:${lk.cellH.toFixed(2)}:${lk.weight}`;
    if (key === gridKey) return;
    gridKey = key;
    ch = lk.cellH;
    advance = measureAdvance(lk.weight);
    cw = ch * 0.6;
    if (lk.rampLength <= 5) { ch = Math.round(ch * dpr) / dpr; cw = Math.round(cw * dpr) / dpr; } // whole pixels for tiles
    fontPx = cw / advance;
    cols = Math.max(8, Math.ceil(W / cw));
    rows = Math.max(6, Math.ceil(H / ch));
    ox = (W - cols * cw) / 2; oy = (H - rows * ch) / 2;
    if (!lum || lum.length !== cols * rows) {
      lum = new Float32Array(cols * rows);
      codes = new Uint16Array(cols * rows);
      rowBuf = new Uint16Array(cols);
    }
    sampler.width = cols; sampler.height = rows;
    titleMask.width = cols; titleMask.height = rows;
    maskFor = "";
  }

  // ---------- title stencil: ACCEPT ALL set in the same cells as the picture ----------
  let maskFor = "", maskData = null;
  function titleStencil() {
    const st = stageNow;
    const key = `${cols}x${rows}:${small}:${Math.round(st.x)},${Math.round(st.y)},${Math.round(st.w)},${Math.round(st.h)}`;
    if (key === maskFor) return maskData;
    maskFor = key;
    tctx.clearRect(0, 0, cols, rows);
    tctx.fillStyle = "#fff";
    tctx.textAlign = "center"; tctx.textBaseline = "middle";
    const lines = small ? ["ACCEPT", "ALL"] : ["ACCEPT ALL"];
    // cells are 0.6 as wide as tall, so stretch the type vertically to keep its proportions in the grid
    const aspect = 1 / 0.6 / 1.7; // and then 1.7 times taller than true, a condensed poster letter reads better in cells
    const stageCols = st.w / cw, stageRows = st.h / ch;
    tctx.font = `800 100px ${fontFamily}`;
    const w100 = Math.max(...lines.map((l) => tctx.measureText(l).width));
    // as wide as the stage allows, and no taller than 60% of it
    let size = (100 * stageCols * (small ? 0.84 : 0.8)) / w100;
    size = Math.min(size, (stageRows * 0.75 * aspect) / (lines.length * 0.95));
    const lineH = (size * 0.95) / aspect;
    const cx = (st.x + st.w / 2 - ox) / cw, cy = (st.y + st.h / 2 - oy) / ch;
    const top = cy - ((lines.length - 1) * lineH) / 2;
    tctx.save();
    tctx.font = `800 ${size}px ${fontFamily}`;
    lines.forEach((l, i) => {
      tctx.setTransform(1, 0, 0, 1 / aspect, cx, top + i * lineH);
      tctx.fillText(l, 0, 0);
    });
    tctx.restore();
    const d = tctx.getImageData(0, 0, cols, rows).data;
    maskData = new Float32Array(cols * rows);
    let minC = cols, maxC = -1;
    for (let i = 0; i < maskData.length; i++) {
      maskData[i] = smoothstep(0.2, 0.6, d[i * 4 + 3] / 255);
      if (maskData[i] > 0.5) { const c = i % cols; if (c < minC) minC = c; if (c > maxC) maxC = c; }
    }
    // test hook: the title's first and last lit columns, against the columns actually on screen
    const firstOn = Math.ceil(-ox / cw), lastOn = Math.floor((W - ox) / cw) - 1;
    stats.title = { minC, maxC, firstOn, lastOn };
    return maskData;
  }

  // ---------- one draw ----------
  function sample(frameIndex) {
    const e = plate && images.get(plate.id);
    if (!e || !e.ready) { lum.fill(0); return false; }
    const img = e.img;
    const fw = img.naturalWidth / plate.cols, fh = img.naturalHeight / plate.rows;
    const fx = (frameIndex % plate.cols) * fw, fy = Math.floor(frameIndex / plate.cols) * fh;
    // Frame the scene in the stage (the part of the screen the story panel leaves free), around the focal point.
    // "contain" (the default): the whole 16:9 frame fits the stage, a little zoomed, so the subject is recognisable;
    // the rest stays empty (black void, or paper in the kitchen). "cover" (the title): fill the whole screen.
    const st = stageNow;
    let scale, dx, dy;
    if (look.fit === "cover") {
      scale = Math.max(W / fw, H / fh, st.w / fw, st.h / fh);
      dx = clamp(st.x + st.w / 2 - focal[0] * fw * scale, W - fw * scale, 0);
      dy = clamp(st.y + st.h / 2 - focal[1] * fh * scale, H - fh * scale, 0);
    } else {
      // the largest 16:9 box that fits the stage with a small margin, centred
      const m = Math.min(24, st.w * 0.03);
      scale = Math.max(0.01, Math.min((st.w - 2 * m) / fw, (st.h - 2 * m) / fh));
      dx = st.x + (st.w - fw * scale) / 2;
      dy = st.y + (st.h - fh * scale) / 2;
    }
    sctx.fillStyle = look.warm > 0.5 ? "#fff" : "#000"; // outside the frame: empty paper, or empty void
    sctx.fillRect(0, 0, cols, rows);
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = "high";
    // one sampler pixel per cell: convert screen pixels to cells
    const c0 = (dx - ox) / cw, r0 = (dy - oy) / ch, cs = (fw * scale) / cw, rs = (fh * scale) / ch;
    sctx.drawImage(img, fx, fy, fw, fh, c0, r0, cs, rs);
    // the cells the frame covers: levels are measured there only, so margins cannot skew them
    frameBox = { c0: Math.max(0, Math.ceil(c0)), r0: Math.max(0, Math.ceil(r0)), c1: Math.min(cols, Math.floor(c0 + cs)), r1: Math.min(rows, Math.floor(r0 + rs)) };
    const d = sctx.getImageData(0, 0, cols, rows).data;
    for (let i = 0; i < lum.length; i++) lum[i] = d[i * 4]; // greyscale plates: red is brightness
    return true;
  }

  let frameBox = null;
  function autoLevels() {
    const hist = new Uint32Array(64);
    const b = frameBox || { c0: 0, r0: 0, c1: cols, r1: rows };
    let n = 0;
    for (let r = b.r0; r < b.r1; r++) for (let c = b.c0; c < b.c1; c++) { hist[lum[r * cols + c] >> 2]++; n++; }
    if (!n) return;
    let acc = 0, lo = 0, hi = 63;
    for (let b = 0; b < 64; b++) { acc += hist[b]; if (acc >= n * 0.06) { lo = b; break; } }
    acc = 0;
    for (let b = 63; b >= 0; b--) { acc += hist[b]; if (acc >= n * 0.03) { hi = b; break; } }
    lo *= 4; hi = hi * 4 + 3;
    // Black point: the plates are mostly void with one lit subject. Never stretch the void up into grey,
    // and never stretch a narrow range so far that sensor noise becomes texture.
    lo = Math.max(lo, look.black ?? BLACK_POINT);
    hi = Math.max(hi, lo + MIN_SPAN);
    const k = levels.fresh ? 1 : 0.2;
    levels.lo += (lo - levels.lo) * k;
    levels.hi += (hi - levels.hi) * k;
    levels.fresh = false;
  }

  function draw(now) {
    const t = performance.now();
    const lk = lookFor(vis.signal, { small, bias });
    ensureGrid(lk);
    const frame = plate ? (moving ? Math.floor(((now - t0) / 1000) * plate.fps) % plate.frames : 0) : 0;
    const hasPlate = sample(frame);
    if (hasPlate) autoLevels();

    // crossfade from the previous plate when the grid did not change size
    if (prevLum && blend < 1) {
      blend = moving ? clamp((now - blendStart) / 500, 0, 1) : 1;
      if (prevLum.cols !== cols || prevLum.rows !== rows) blend = 1;
    }
    const lo = levels.lo, span = Math.max(1, levels.hi - levels.lo);
    const mask = look.title ? titleStencil() : null;
    const n = lk.rampLength;
    const paper = look.warm > 0.5;
    const blocks = n <= 5;
    const steps = n - 1;
    for (let r = 0, i = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++, i++) {
        let v = hasPlate ? clamp((lum[i] - lo) / span, 0, 1) : 0;
        if (prevLum && blend < 1) v = lerp(prevLum.data[i], v, blend);
        lum[i] = v; // keep the levelled value for the next crossfade
        // the kitchen is ink on paper: dark things get the dense characters
        v = paper ? Math.pow(1 - v, small ? PAPER_GAMMA * 1.5 : PAPER_GAMMA) : Math.pow(v, GAMMA);
        if (mask) v = Math.max(v * 0.3, mask[i]); // dim the plate so the letters carry
        const q = v * steps + BAYER4[(r & 3) * 4 + (c & 3)] * DITHER;
        codes[i] = clamp(Math.round(q), 0, steps);
      }
    }
    if (prevLum && blend >= 1) prevLum = null;

    // colours: cold grey green when drifting, neutral when present, warm paper only in the kitchen
    const present = smoothstep(15, 75, vis.signal);
    let ink = mix3(COLD, NEUTRAL, present), bg = mix3(BG_COLD, BG_NEUTRAL, present);
    ink = mix3(ink, WARM, vis.warm); bg = mix3(bg, BG_WARM, vis.warm);
    onColours(rgb(bg), rgb(ink));

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, W, H);
    if (blocks) {
      // Coarse grids: one fillRect per run of equal cells in a row, painted with a repeating shade tile.
      const tw = Math.round(cw * dpr), th = Math.round(ch * dpr);
      const tiles = blockTiles(tw, th, BLOCK_STEPS[n] || BLOCK_STEPS[4]);
      const pats = patternsFor(tiles, tw, th, n);
      const oxd = Math.round(ox * dpr), oyd = Math.round(oy * dpr);
      ctx.setTransform(1, 0, 0, 1, oxd, oyd);
      for (let r = 0; r < rows; r++) {
        const base = r * cols;
        let c = 0;
        while (c < cols) {
          const k = codes[base + c];
          let e = c + 1;
          while (e < cols && codes[base + e] === k) e++;
          if (k) { ctx.fillStyle = pats[k]; ctx.fillRect(c * tw, r * th, (e - c) * tw, th); }
          c = e;
        }
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "source-in";
      ctx.fillStyle = rgb(ink);
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = "source-over";
    } else {
      const ramp = glyphRamp(n, lk.weight);
      ctx.font = `${lk.weight} ${fontPx.toFixed(2)}px ${fontFamily}`;
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillStyle = rgb(ink);
      if ("fontKerning" in ctx) ctx.fontKerning = "none";
      for (let r = 0; r < rows; r++) {
        const base = r * cols;
        for (let c = 0; c < cols; c++) rowBuf[c] = ramp[codes[base + c]];
        ctx.fillText(String.fromCharCode.apply(null, rowBuf), ox, oy + r * ch + ch / 2);
      }
    }

    // stats and the frame budget guard
    const ms = performance.now() - t;
    stats.draws++; stats.lastMs = ms;
    if (!stats.firstDrawAt) stats.firstDrawAt = Math.round(performance.now()); // ms since navigation started
    stats.avgMs = stats.avgMs ? stats.avgMs * 0.9 + ms * 0.1 : ms;
    Object.assign(stats, { cellH: +lk.cellH.toFixed(2), cols, rows, bias, ramp: n, mode: blocks ? "blocks" : "glyphs", lo: Math.round(levels.lo), hi: Math.round(levels.hi), box: frameBox });
    if (!tween) {
      if (bias === 0 && stats.atBias0.length < 120) stats.atBias0.push(+ms.toFixed(2));
      budget.n++; budget.sum += ms;
      if (budget.n >= 24) {
        if (budget.sum / budget.n > BUDGET_MS && bias < 6) { bias++; dirty = true; }
        budget = { n: 0, sum: 0 };
      }
    }
    return frame;
  }

  // ---------- loop ----------
  function tick(now) {
    raf = 0;
    if (!running || !visible || !onScreen) return;
    let changed = dirty;
    if (tween) {
      const k = clamp((now - tween.start) / EASE_MS, 0, 1);
      const e = 1 - Math.pow(1 - k, 3);
      vis = { signal: lerp(tween.from.signal, tween.to.signal, e), warm: lerp(tween.from.warm, tween.to.warm, e) };
      if (k >= 1) tween = null;
      changed = true;
    }
    if (prevLum) changed = true;
    if (moving ? easeStage() : false) changed = true;
    if (plate && moving) {
      const f = Math.floor(((now - t0) / 1000) * plate.fps) % plate.frames;
      if (f !== lastFrameIndex) changed = true;
    }
    if (changed && W > 0) { lastFrameIndex = draw(now); dirty = false; }
    raf = requestAnimationFrame(tick);
  }

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight;
    small = W < 720;
    if (!stageTarget) stageNow = { x: 0, y: 0, w: W, h: H };
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    gridKey = "";
    dirty = true;
    budget = { n: 0, sum: 0 };
  }

  function start() {
    running = true;
    if (!raf) raf = requestAnimationFrame(tick);
  }

  document.addEventListener("visibilitychange", () => {
    visible = !document.hidden;
    if (visible) { dirty = true; start(); }
  });
  if ("IntersectionObserver" in window) {
    new IntersectionObserver((entries) => {
      onScreen = entries[entries.length - 1].isIntersecting;
      if (onScreen) { dirty = true; start(); }
    }).observe(canvas);
  }
  window.addEventListener("resize", resize);
  resize();

  return {
    setPlate, preload: load, setLook, setStage, setMoving, start, resize, stats,
    redraw() { dirty = true; },
    /** Drop the frame budget guard back to zero (used by tests to measure the finest grid). */
    resetBudget() { bias = 0; budget = { n: 0, sum: 0 }; stats.atBias0 = []; dirty = true; },
    fontsChanged() { coverageByWeight.clear(); rampCache.clear(); gridKey = ""; maskFor = ""; dirty = true; },
  };
}
