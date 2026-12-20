// PDF -> Word, the built-in fallback converter (Microsoft Word itself gives the closest match).
//
// How it works, per page:
//  1. pdf.js gives the text (getTextContent) and the drawing commands (getOperatorList).
//     The drawing commands tell us text colours, where images are, and every line and shape.
//  2. Ruled lines that form a grid become Word tables. Images, and groups of shapes
//     (diagrams, charts), become pictures cropped from a rendering of the page.
//  3. Pages without real text (scans, or text turned into outlines) are read with OCR.
//  4. The remaining text is grouped into lines and paragraphs, keeping fonts, sizes,
//     bold, italic, underline and colour, and detecting headings and lists.
//
// Page renderings come from the UI (it has a canvas): startPdfToWord() says which pages
// need one, addPageImage() takes each, finishPdfToWord() builds the .docx.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import {
  Document, Packer, Paragraph, TextRun, HeadingLevel, ImageRun, Table, TableRow, TableCell,
  WidthType, BorderStyle, Tab, HeightRule, AlignmentType, LevelFormat, VerticalMergeType, ShadingType, TableLayoutType, VerticalAlign,
} from 'docx';
import { stem, writeUnique } from './util.mjs';
import { createOcr } from './ocr.mjs';

const require = createRequire(import.meta.url);
const PDFJS_DIR = path.dirname(require.resolve('pdfjs-dist/package.json'));

let pdfjsPromise;
function pdfjs() {
  pdfjsPromise ??= import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjsPromise;
}

export const RENDER_DPI = 200; // pages with pictures
export const OCR_DPI = 300; // scanned pages
const MAX_RENDER_PX = 4200; // longest side of a page rendering

// ---------- small helpers ----------

const IDENT = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const median = (nums) => {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const percentile = (nums, p) => {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const bboxOf = (pts) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1 };
};
const area = (b) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
const near = (a, b, gap) => a.x0 - gap <= b.x1 && b.x0 - gap <= a.x1 && a.y0 - gap <= b.y1 && b.y0 - gap <= a.y1;
const union = (a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
const inside = (x, y, b, pad = 0) => x >= b.x0 - pad && x <= b.x1 + pad && y >= b.y0 - pad && y <= b.y1 + pad;

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const luminance = (hex) => {
  const c = hexToRgb(hex);
  return c ? (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255 : 0;
};
const isWhite = (hex) => luminance(hex) > 0.94;

// Characters that mean the PDF's text can't be decoded (private-use glyph codes, replacement marks).
const GARBAGE = /[\uE000-\uF8FF\uFFFD\u0000-\u0008\u000E-\u001F]/g;

// ---------- fonts ----------

const KNOWN_FONTS = {
  helvetica: 'Arial', helveticaneue: 'Arial', arial: 'Arial', arialnarrow: 'Arial Narrow', arialblack: 'Arial Black',
  times: 'Times New Roman', timesroman: 'Times New Roman', timesnewroman: 'Times New Roman',
  courier: 'Courier New', couriernew: 'Courier New', calibri: 'Calibri', calibrilight: 'Calibri Light',
  cambria: 'Cambria', cambriamath: 'Cambria Math', georgia: 'Georgia', verdana: 'Verdana', tahoma: 'Tahoma',
  segoeui: 'Segoe UI', trebuchetms: 'Trebuchet MS', trebuchet: 'Trebuchet MS', garamond: 'Garamond',
  bookantiqua: 'Book Antiqua', palatinolinotype: 'Palatino Linotype', palatino: 'Palatino Linotype',
  centurygothic: 'Century Gothic', consolas: 'Consolas', lucidaconsole: 'Lucida Console', symbol: 'Symbol',
  wingdings: 'Wingdings', aptos: 'Aptos', liberationsans: 'Arial', liberationserif: 'Times New Roman',
  liberationmono: 'Courier New', dejavusans: 'DejaVu Sans', dejavuserif: 'DejaVu Serif', roboto: 'Roboto',
  opensans: 'Open Sans', lato: 'Lato', notosans: 'Noto Sans', notoserif: 'Noto Serif', sourcesanspro: 'Source Sans Pro',
  franklingothic: 'Franklin Gothic', gillsans: 'Gill Sans MT', gillsansmt: 'Gill Sans MT', candara: 'Candara',
  constantia: 'Constantia', corbel: 'Corbel', comicsansms: 'Comic Sans MS', impact: 'Impact', inter: 'Inter',
};
const STYLE_WORDS = /(Bold|Italic|Oblique|Regular|Roman|Medium|Light|Semibold|SemiBold|Demi|Black|Heavy|Condensed|Narrow|Book|Normal|Thin)+$/;

/** Turn a PDF font name like "ABCDEF+TimesNewRomanPS-BoldMT" into a Word font name ("Times New Roman"). */
export function wordFontName(raw, { serif = false, mono = false } = {}) {
  if (!raw || /^g_d\d|^Type3/i.test(raw)) return mono ? 'Courier New' : serif ? 'Times New Roman' : null;
  let n = raw.replace(/^[A-Z]{6}\+/, '').split(/[,-]/)[0].replace(/(PSMT|PS|MT)$/, '').replace(/\s+/g, '');
  const look = (s) => KNOWN_FONTS[s.toLowerCase()];
  if (look(n)) return look(n);
  const bare = n.replace(STYLE_WORDS, '');
  if (bare && look(bare)) return look(bare);
  n = (bare || n).replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return n || (mono ? 'Courier New' : serif ? 'Times New Roman' : null);
}

function fontInfo(page, fontName, cache) {
  if (cache.has(fontName)) return cache.get(fontName);
  let f = null;
  try { f = page.commonObjs.get(fontName); } catch { /* not loaded */ }
  const name = f?.name ?? '';
  const info = {
    family: wordFontName(name, { serif: Boolean(f?.isSerifFont), mono: Boolean(f?.isMonospace) }),
    bold: Boolean(f?.bold || f?.black) || /bold|black|heavy|semibold|demi/i.test(name),
    italic: Boolean(f?.italic) || /italic|oblique/i.test(name),
    fontMatrix: f?.fontMatrix,
  };
  cache.set(fontName, info);
  return info;
}

// ---------- reading the drawing commands ----------

/**
 * Walk a page's operator list. All coordinates come out in "up" space: the page as it is
 * shown (rotation applied), in points, with y growing upwards from the bottom edge.
 */
function walkOperators(ol, OPS, upM, fontLookup) {
  const runs = []; // text as drawn: { x, y, color, chars, invisible }
  const images = []; // bounding boxes
  const paths = []; // { subs: [{ pts, curved, closed }], fill, stroke, fillColor, strokeColor }
  const FILL = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const STROKE = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  let st = { ctm: upM, fill: '#000000', stroke: '#000000', mode: 0, font: null, fs: 0, cs: 0, ws: 0, hs: 1, lead: 0, rise: 0 };
  const stack = [];
  let tm = IDENT, lm = IDENT;

  const moveText = (x, y) => { lm = mul(lm, [1, 0, 0, 1, x, y]); tm = lm; };
  const show = (glyphs) => {
    if (!Array.isArray(glyphs)) return;
    const fm = fontLookup(st.font)?.fontMatrix?.[0] || 0.001;
    const [x, y] = apply(mul(st.ctm, tm), 0, st.rise);
    let chars = '';
    let adv = 0;
    for (const g of glyphs) {
      if (typeof g === 'number') { adv -= (g * st.fs) / 1000; continue; }
      if (!g) continue;
      if (g.unicode && !g.isSpace) chars += g.unicode.replace(/\s+/g, '');
      adv += (g.width ?? 0) * fm * st.fs + st.cs + (g.isSpace ? st.ws : 0);
    }
    tm = mul(tm, [1, 0, 0, 1, adv * st.hs, 0]);
    if (chars) runs.push({ x, y, color: st.fill, chars, invisible: st.mode === 3 || st.mode === 7 });
  };
  const unitBox = () => bboxOf([apply(st.ctm, 0, 0), apply(st.ctm, 1, 0), apply(st.ctm, 0, 1), apply(st.ctm, 1, 1)]);

  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i];
    const a = ol.argsArray[i];
    switch (fn) {
      case OPS.save: stack.push({ ...st }); break;
      case OPS.restore: st = stack.pop() ?? st; break;
      case OPS.transform: st.ctm = mul(st.ctm, Array.from(a)); break;
      case OPS.paintFormXObjectBegin:
        stack.push({ ...st });
        if (a?.[0]?.length === 6) st.ctm = mul(st.ctm, Array.from(a[0]));
        break;
      case OPS.paintFormXObjectEnd: st = stack.pop() ?? st; break;
      case OPS.setFillRGBColor: st.fill = typeof a[0] === 'string' ? a[0] : st.fill; break;
      case OPS.setStrokeRGBColor: st.stroke = typeof a[0] === 'string' ? a[0] : st.stroke; break;
      case OPS.setTextRenderingMode: st.mode = a[0]; break;
      case OPS.beginText: tm = lm = IDENT; break;
      case OPS.setFont: st.font = a[0]; st.fs = Math.abs(a[1] ?? 0); break;
      case OPS.setTextMatrix: tm = lm = Array.from(a[0]?.length === 6 ? a[0] : a); break;
      case OPS.moveText: moveText(a[0], a[1]); break;
      case OPS.setLeadingMoveText: st.lead = -a[1]; moveText(a[0], a[1]); break;
      case OPS.nextLine: moveText(0, -st.lead); break;
      case OPS.setLeading: st.lead = a[0]; break;
      case OPS.setCharSpacing: st.cs = a[0]; break;
      case OPS.setWordSpacing: st.ws = a[0]; break;
      case OPS.setHScale: st.hs = a[0] / 100; break;
      case OPS.setTextRise: st.rise = a[0]; break;
      case OPS.showText:
      case OPS.showSpacedText: show(a[0]); break;
      case OPS.nextLineShowText: moveText(0, -st.lead); show(a[0]); break;
      case OPS.nextLineSetSpacingShowText: st.ws = a[0]; st.cs = a[1]; moveText(0, -st.lead); show(a[2]); break;
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject:
      case OPS.paintImageMaskXObject:
      case OPS.paintImageXObjectRepeat:
        images.push(unitBox());
        break;
      case OPS.constructPath: {
        const paint = a[0];
        if (paint === OPS.endPath) break; // a clip path, nothing is drawn
        const fill = FILL.has(paint);
        const stroke = STROKE.has(paint);
        if (!fill && !stroke) break;
        const data = a[1]?.[0];
        if (!data?.length) break;
        const subs = [];
        let cur = null;
        const start = () => { cur = { pts: [], curved: false, closed: false }; subs.push(cur); };
        for (let k = 0; k < data.length;) {
          const op = data[k++];
          if (op === 0) { start(); cur.pts.push(apply(st.ctm, data[k], data[k + 1])); k += 2; }
          else if (op === 1) { if (!cur) start(); cur.pts.push(apply(st.ctm, data[k], data[k + 1])); k += 2; }
          else if (op === 2) {
            if (!cur) start();
            cur.curved = true;
            for (let j = 0; j < 6; j += 2) cur.pts.push(apply(st.ctm, data[k + j], data[k + j + 1]));
            k += 6;
          } else if (op === 3) {
            if (!cur) start();
            cur.curved = true;
            for (let j = 0; j < 4; j += 2) cur.pts.push(apply(st.ctm, data[k + j], data[k + j + 1]));
            k += 4;
          } else if (op === 4) { if (cur) cur.closed = true; }
          else break; // unknown, stop reading this path
        }
        paths.push({ subs: subs.filter((s) => s.pts.length), fill, stroke, fillColor: st.fill, strokeColor: st.stroke });
        break;
      }
      default: break;
    }
  }
  return { runs, images, paths };
}

// ---------- shapes: table rules, boxes, drawings ----------

const AX = 0.6; // tolerance for "axis aligned", in points

function dedupe(pts) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > 0.05 || Math.abs(q[1] - p[1]) > 0.05) out.push(p);
  }
  if (out.length > 2) {
    const f = out[0], l = out[out.length - 1];
    if (Math.abs(f[0] - l[0]) <= 0.05 && Math.abs(f[1] - l[1]) <= 0.05) out.pop();
  }
  return out;
}

function classifyPaths(paths, pageArea) {
  const segs = []; // { h: true, y, a, b } horizontal (a..b along x) or { h: false, x, a, b } vertical
  const boxes = []; // filled rectangles { x0, y0, x1, y1, color }
  const shapes = []; // curved or diagonal drawing pieces { x0, y0, x1, y1, filled }
  const edgeSeg = (p, q) => {
    if (Math.abs(p[1] - q[1]) <= AX && Math.abs(p[0] - q[0]) > 0.5) segs.push({ h: true, y: (p[1] + q[1]) / 2, a: Math.min(p[0], q[0]), b: Math.max(p[0], q[0]) });
    else if (Math.abs(p[0] - q[0]) <= AX && Math.abs(p[1] - q[1]) > 0.5) segs.push({ h: false, x: (p[0] + q[0]) / 2, a: Math.min(p[1], q[1]), b: Math.max(p[1], q[1]) });
  };
  for (const p of paths) {
    for (const s of p.subs) {
      const pts = s.curved ? s.pts : dedupe(s.pts);
      if (!pts.length) continue;
      const bb = bboxOf(pts);
      const w = bb.x1 - bb.x0, h = bb.y1 - bb.y0;
      const edges = [];
      for (let k = 1; k < pts.length; k++) edges.push([pts[k - 1], pts[k]]);
      if ((s.closed || p.fill) && pts.length > 2) edges.push([pts[pts.length - 1], pts[0]]);
      const axisAligned = !s.curved && edges.length > 0 && edges.every(([u, v]) => Math.abs(u[0] - v[0]) <= AX || Math.abs(u[1] - v[1]) <= AX);
      const rect = axisAligned && pts.length === 4;
      if (axisAligned) {
        if (p.fill && rect && (w <= 2.5 || h <= 2.5)) {
          // A thin filled rectangle is how many PDF makers draw a line.
          if (w >= h) segs.push({ h: true, y: (bb.y0 + bb.y1) / 2, a: bb.x0, b: bb.x1 });
          else segs.push({ h: false, x: (bb.x0 + bb.x1) / 2, a: bb.y0, b: bb.y1 });
          continue;
        }
        if (p.stroke) for (const [u, v] of edges) edgeSeg(u, v);
        if (p.fill && !isWhite(p.fillColor) && w * h < pageArea * 0.5 && w > 2.5 && h > 2.5) boxes.push({ ...bb, color: p.fillColor });
        continue;
      }
      if (p.fill && !p.stroke && isWhite(p.fillColor)) continue;
      if (w < 1 && h < 1) continue;
      shapes.push({ ...bb, filled: p.fill });
    }
  }
  return { segs: mergeSegments(segs), boxes, shapes };
}

/** Join collinear touching pieces (many PDFs draw each cell edge separately). */
function mergeSegments(segs) {
  const out = [];
  for (const horizontal of [true, false]) {
    const list = segs.filter((s) => s.h === horizontal).map((s) => ({ ...s, c: horizontal ? s.y : s.x }));
    list.sort((p, q) => p.c - q.c || p.a - q.a);
    const used = new Array(list.length).fill(false);
    for (let i = 0; i < list.length; i++) {
      if (used[i]) continue;
      const lane = [list[i]];
      used[i] = true;
      for (let j = i + 1; j < list.length && list[j].c - list[i].c <= 1.5; j++) {
        if (!used[j]) { lane.push(list[j]); used[j] = true; }
      }
      lane.sort((p, q) => p.a - q.a);
      const c = lane.reduce((t, s) => t + s.c, 0) / lane.length;
      let cur = null;
      for (const s of lane) {
        if (cur && s.a <= cur.b + 2) cur.b = Math.max(cur.b, s.b);
        else { cur = { h: horizontal, a: s.a, b: s.b, [horizontal ? 'y' : 'x']: c }; out.push(cur); }
      }
    }
  }
  return out;
}

function touches(s, t, tol = 2.5) {
  if (s.h === t.h) {
    const c1 = s.h ? s.y : s.x, c2 = t.h ? t.y : t.x;
    return Math.abs(c1 - c2) <= tol && s.a <= t.b + tol && t.a <= s.b + tol;
  }
  const [h, v] = s.h ? [s, t] : [t, s];
  return v.x >= h.a - tol && v.x <= h.b + tol && h.y >= v.a - tol && h.y <= v.b + tol;
}

/** Union-find grouping of items by a pairwise test. */
function groupBy(items, linked) {
  const parent = items.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (find(i) !== find(j) && linked(items[i], items[j])) parent[find(i)] = find(j);
    }
  }
  const groups = new Map();
  items.forEach((it, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(it);
  });
  return [...groups.values()];
}

function clusterValues(values, tol = 2.5) {
  const s = [...values].sort((a, b) => a - b);
  const out = [];
  let group = [];
  for (const v of s) {
    if (group.length && v - group[group.length - 1] > tol) { out.push(group.reduce((a, b) => a + b, 0) / group.length); group = []; }
    group.push(v);
  }
  if (group.length) out.push(group.reduce((a, b) => a + b, 0) / group.length);
  return out;
}

function coverage(segs, horizontal, c, from, to, tol = 2.5) {
  if (to - from <= 0) return 0;
  const parts = segs
    .filter((s) => s.h === horizontal && Math.abs((horizontal ? s.y : s.x) - c) <= tol)
    .map((s) => [Math.max(s.a, from), Math.min(s.b, to)])
    .filter(([a, b]) => b > a)
    .sort((p, q) => p[0] - q[0]);
  let total = 0, end = from;
  for (const [a, b] of parts) {
    if (b <= end) continue;
    total += b - Math.max(a, end);
    end = b;
  }
  return total / (to - from);
}

/** A group of ruled lines that forms a closed grid of at least two cells becomes a table. */
function tableFromGroup(group) {
  const hs = group.filter((s) => s.h), vs = group.filter((s) => !s.h);
  if (hs.length < 2 || vs.length < 2) return null;
  const xs = clusterValues(vs.map((v) => v.x));
  const ys = clusterValues(hs.map((h) => h.y)).sort((a, b) => b - a); // top first
  if (xs.length < 2 || ys.length < 2) return null;
  const L = xs[0], R = xs[xs.length - 1], T = ys[0], B = ys[ys.length - 1];
  if (R - L < 30 || T - B < 10) return null;
  if (coverage(group, true, T, L, R) < 0.9 || coverage(group, true, B, L, R) < 0.9) return null;
  if (coverage(group, false, L, B, T) < 0.9 || coverage(group, false, R, B, T) < 0.9) return null;
  // Lines poking out of the frame (arrows, connectors) mean this is a drawing, not a table.
  if (group.some((s) => (s.h ? s.a < L - 4 || s.b > R + 4 || s.y < B - 4 || s.y > T + 4 : s.b > T + 4 || s.a < B - 4 || s.x < L - 4 || s.x > R + 4))) return null;
  const rows = ys.length - 1, cols = xs.length - 1;
  if (rows * cols < 2) return null;
  const hasV = (x, top, bottom) => coverage(group, false, x, bottom, top) >= 0.5;
  const hasH = (y, left, right) => coverage(group, true, y, left, right) >= 0.5;
  // Work out merged cells: a missing inner line joins neighbouring cells.
  const grid = [];
  for (let r = 0; r < rows; r++) {
    const cells = [];
    for (let c = 0; c < cols;) {
      let c1 = c;
      while (c1 + 1 < cols && !hasV(xs[c1 + 1], ys[r], ys[r + 1])) c1++;
      const above = r > 0 ? grid[r - 1].find((k) => k.c0 === c && k.c1 === c1) : null;
      const cont = Boolean(above) && !hasH(ys[r], xs[c], xs[c1 + 1]);
      cells.push({ c0: c, c1, cont });
      c = c1 + 1;
    }
    grid.push(cells);
  }
  return { bbox: { x0: L, y0: B, x1: R, y1: T }, xs, ys, grid };
}

// ---------- text ----------

/** pdf.js text items -> pieces in up space, with style. */
function itemsToPieces(items, upM, styleOf) {
  const out = [];
  for (const it of items) {
    if (typeof it.str !== 'string' || !it.str.length) continue;
    const m = mul(upM, it.transform);
    const size = Math.hypot(m[2], m[3]) || it.height || 10;
    const scaleX = Math.hypot(m[0], m[1]) / (Math.hypot(it.transform[0], it.transform[1]) || 1);
    const st = styleOf(it.fontName);
    out.push({
      str: it.str, x: m[4], y: m[5], size, width: (it.width ?? 0) * scaleX,
      font: st.family, bold: st.bold, italic: st.italic, underline: false, color: '#000000',
    });
  }
  return out;
}

/** Give text pieces the colours they were drawn in, splitting a piece where the colour changes. */
function colourPieces(pieces, runs) {
  const out = [];
  for (const p of pieces) {
    const cands = runs
      .filter((r) => Math.abs(r.y - p.y) <= p.size * 0.35 && r.x >= p.x - p.size * 0.3 && r.x <= p.x + p.width + 0.5)
      .sort((a, b) => a.x - b.x);
    if (!cands.length) { out.push(p); continue; }
    const colourOf = (r) => (r.invisible ? '#000000' : r.color);
    const chars = [...p.str];
    const colours = [];
    let ri = 0, left = cands[0].chars.length;
    let last = colourOf(cands[0]);
    for (const ch of chars) {
      if (/\s/.test(ch)) { colours.push(last); continue; }
      while (left <= 0 && ri < cands.length - 1) { ri++; left = cands[ri].chars.length; }
      last = colourOf(cands[ri]);
      colours.push(last);
      left--;
    }
    p.invisible = cands.every((r) => r.invisible);
    let startIdx = 0;
    for (let k = 1; k <= chars.length; k++) {
      if (k === chars.length || colours[k] !== colours[startIdx]) {
        const str = chars.slice(startIdx, k).join('');
        out.push({ ...p, str, x: p.x + (p.width * startIdx) / chars.length, width: (p.width * (k - startIdx)) / chars.length, color: colours[startIdx] });
        startIdx = k;
      }
    }
  }
  // Very light text was usually printed on a dark box, which Word won't have: make it readable.
  for (const p of out) if (luminance(p.color) > 0.85) p.color = '#000000';
  return out;
}

const BULLET_RE = /^\s*([•●▪■◦○◆♦➢➤►✓✔·∙*]|[-–—](?=\s)|[\uF0A7\uF0B7\uF076\uF0D8\uF0FC\uF0A8\uF06E\uF0E0])\s*/;
const NUMBER_RE = /^\s*(\(?)(\d{1,3}|[a-zA-Z]|[ivxlcdm]{1,6}|[IVXLCDM]{1,6})([.)])\s+(?=\S)/;

function romanValue(s) {
  const v = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
  let total = 0;
  const t = s.toLowerCase();
  for (let i = 0; i < t.length; i++) {
    const cur = v[t[i]], next = v[t[i + 1]] ?? 0;
    total += cur < next ? -cur : cur;
  }
  return total;
}

function listMarker(text) {
  const b = BULLET_RE.exec(text);
  if (b) return { kind: 'bullet', strip: b[0].length };
  const n = NUMBER_RE.exec(text);
  if (!n) return null;
  const [, open, val, close] = n;
  let format, value;
  if (/^\d+$/.test(val)) { format = 'decimal'; value = Number(val); }
  else if (/^[ivxlcdm]+$/.test(val) && (val.length > 1 || val === 'i')) { format = 'lowerRoman'; value = romanValue(val); }
  else if (/^[IVXLCDM]+$/.test(val) && (val.length > 1 || val === 'I')) { format = 'upperRoman'; value = romanValue(val); }
  else if (/^[a-z]$/.test(val)) { format = 'lowerLetter'; value = val.charCodeAt(0) - 96; }
  else if (/^[A-Z]$/.test(val)) { format = 'upperLetter'; value = val.charCodeAt(0) - 64; }
  else return null;
  return { kind: 'number', format, value, text: `${open}%1${close}`, strip: n[0].length };
}

function stripChars(runs, n) {
  let left = n;
  while (left > 0 && runs.length) {
    const r = runs[0];
    if (r.text.length <= left) { left -= r.text.length; runs.shift(); }
    else { r.text = r.text.slice(left); left = 0; }
  }
  if (runs[0]) runs[0].text = runs[0].text.replace(/^\s+/, '');
}

const styleKey = (p) => `${p.font}|${Math.round(p.size * 2)}|${p.bold}|${p.italic}|${p.underline}|${p.color}`;

/**
 * Group text pieces into lines and paragraphs, keeping styled runs.
 * ctx: { bodySize, breaks (y values paragraphs must not cross), left, right (alignment frame) }
 */
export function buildParagraphs(pieces, ctx = {}) {
  const ps = pieces.filter((p) => p.str.length > 0);
  if (!ps.length) return [];

  // Lines: pieces whose baselines are within ~40% of the font size share a line.
  ps.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const p of ps) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line.y - p.y) <= Math.max(2, Math.min(p.size, line.size) * 0.4)) line.items.push(p);
    else lines.push({ y: p.y, size: p.size, items: [p] });
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    const runs = [];
    let lastEnd = null;
    for (const it of line.items) {
      let text = it.str;
      const prev = runs[runs.length - 1];
      if (lastEnd !== null && (it.x - lastEnd > it.size * 0.2 || it.ocrWord) && prev && !/\s$/.test(prev.text) && !/^\s/.test(text)) {
        // Tabbed-apart text (e.g. "Name ........ Value") gets a tab instead of a space.
        text = (it.x - lastEnd > it.size * 3 ? '\t' : ' ') + text;
      }
      if (prev && prev.key === styleKey(it)) prev.text += text;
      else runs.push({ key: styleKey(it), text, font: it.font, size: it.size, bold: it.bold, italic: it.italic, underline: it.underline, color: it.color });
      lastEnd = it.x + it.width;
    }
    for (const r of runs) r.text = r.text.replace(/[ \u00a0]+/g, ' ');
    if (runs.length) { runs[0].text = runs[0].text.replace(/^\s+/, ''); runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/\s+$/, ''); }
    line.runs = runs.filter((r) => r.text);
    line.text = line.runs.map((r) => r.text).join('');
    line.size = median(line.items.filter((i) => i.str.trim()).map((i) => i.size)) || line.items[0].size;
    line.bold = line.items.every((i) => i.bold || !i.str.trim());
    // Measure the line by its visible text: whitespace-only items can sit far to either side.
    const visible = line.items.filter((i) => i.str.trim());
    const firstVis = visible[0] ?? line.items[0];
    const lastVis = visible[visible.length - 1] ?? line.items[line.items.length - 1];
    line.x = firstVis.x;
    line.right = lastVis.x + lastVis.width;
    line.bulletMark = Boolean(firstVis.bulletMark);
  }
  const textLines = lines.filter((l) => l.text);
  if (!textLines.length) return [];
  const bodySize = ctx.bodySize || median(textLines.map((l) => l.size)) || 11;
  const gaps = [];
  for (let i = 1; i < textLines.length; i++) {
    const a = textLines[i - 1], b = textLines[i];
    if (Math.abs(a.size - b.size) <= bodySize * 0.15 && a.y - b.y > 0) gaps.push(a.y - b.y);
  }
  const normalGap = gaps.length ? percentile(gaps, 0.25) : bodySize * 1.2;
  const bodyLines = textLines.filter((l) => l.size <= bodySize * 1.15);
  const frameLeft = ctx.left ?? percentile(bodyLines.map((l) => l.x), 0.2);
  const measuredRight = median([...bodyLines.map((l) => l.right)].sort((a, b) => b - a).slice(0, Math.max(3, Math.ceil(bodyLines.length / 3))));
  // Pages with mostly short lines don't show the right margin; assume it mirrors the left one.
  const frameRight = ctx.right ?? (ctx.pageW ? Math.max(measuredRight, ctx.pageW - frameLeft) : measuredRight);
  const breaks = ctx.breaks ?? [];

  const paragraphs = [];
  let current = null;
  for (let i = 0; i < textLines.length; i++) {
    const line = textLines[i];
    const prev = textLines[i - 1];
    const heading = line.size >= bodySize * 1.25;
    const gap = prev ? prev.y - line.y : Infinity;
    const marker = line.bulletMark ? { kind: 'bullet', strip: 0 } : listMarker(line.text);
    const startsNew =
      !current ||
      heading !== current.heading ||
      Math.abs(line.size - current.size) > bodySize * 0.15 ||
      gap > normalGap * 1.45 ||
      gap < -1 ||
      breaks.some((b) => b < prev.y && b > line.y) ||
      (prev && /[.!?:;"”)]$/.test(prev.text) && frameRight - prev.right > bodySize * 4) ||
      Boolean(marker) ||
      (current.list && line.x < current.textX - 6);
    if (startsNew) {
      current = { lines: [line], runs: line.runs.map((r) => ({ ...r })), size: line.size, heading, bold: line.bold, textX: line.x, list: null };
      if (marker) {
        stripChars(current.runs, marker.strip);
        current.list = marker;
      }
      paragraphs.push(current);
    } else {
      const lastRun = current.runs[current.runs.length - 1];
      const nextRuns = line.runs.map((r) => ({ ...r }));
      if (lastRun && /[A-Za-z]-$/.test(lastRun.text) && /^[a-z]/.test(line.text)) lastRun.text = lastRun.text.slice(0, -1);
      else if (lastRun && nextRuns[0]) nextRuns[0].text = ` ${nextRuns[0].text}`;
      for (const r of nextRuns) {
        const tail = current.runs[current.runs.length - 1];
        if (tail && tail.key === r.key) tail.text += r.text;
        else current.runs.push(r);
      }
      current.lines.push(line);
      current.bold = current.bold && line.bold;
    }
  }

  const width = Math.max(1, frameRight - frameLeft);
  const mid = (frameLeft + frameRight) / 2;
  let prevPara = null;
  for (const p of paragraphs) {
    const first = p.lines[0], lastLine = p.lines[p.lines.length - 1];
    p.text = p.runs.map((r) => r.text).join('');
    p.level = p.heading ? (p.size >= bodySize * 1.7 ? 1 : p.size >= bodySize * 1.4 ? 2 : 3) : 0;
    p.firstY = first.y;
    p.lastY = lastLine.y;
    p.top = first.y + first.size * 0.85;
    p.bottom = lastLine.y - lastLine.size * 0.25;
    p.x = Math.min(...p.lines.map((l) => l.x));
    p.right = Math.max(...p.lines.map((l) => l.right));
    p.spaceBefore = prevPara ? clamp(prevPara.lastY - p.firstY - p.size * 1.2, 0, 36) : 0;
    const centred = !p.list && p.lines.every((l) => Math.abs((l.x + l.right) / 2 - mid) < Math.max(6, width * 0.03) && l.x - frameLeft > 12);
    const rightAligned = !centred && !p.list && p.lines.every((l) => Math.abs(l.right - frameRight) < 4 && l.x - frameLeft > width * 0.3);
    p.align = centred ? 'center' : rightAligned ? 'right' : null;
    if (!p.align && !p.list) {
      const rest = p.lines.length > 1 ? Math.min(...p.lines.slice(1).map((l) => l.x)) : first.x;
      const indent = rest - frameLeft;
      p.indent = indent > 8 ? indent : 0;
      p.firstLine = p.lines.length > 1 && Math.abs(first.x - rest) > 6 ? first.x - rest : 0;
    }
    if (p.list) p.list.x = first.x;
    prevPara = p;
  }
  return paragraphs;
}

/** Group pdf.js text items into paragraphs (simple form, used by tests). */
export function textItemsToParagraphs(items, styles = {}) {
  const pieces = items
    .filter((it) => typeof it.str === 'string' && it.str.length > 0)
    .map((it) => ({
      str: it.str, x: it.transform[4], y: it.transform[5],
      size: Math.hypot(it.transform[2], it.transform[3]) || it.height || 10, width: it.width,
      font: null, bold: /bold|black|heavy/i.test(`${it.fontName} ${styles[it.fontName]?.fontFamily ?? ''}`), italic: false, underline: false, color: '#000000',
    }));
  return buildParagraphs(pieces);
}

// ---------- page analysis ----------

async function analysePage(page, n, OPS) {
  const vp = page.getViewport({ scale: 1 });
  const W = vp.width, H = vp.height;
  const upM = mul([1, 0, 0, -1, 0, H], vp.transform);
  const ol = await page.getOperatorList();
  const content = await page.getTextContent();
  const cache = new Map();
  const lookup = (name) => fontInfo(page, name, cache);
  const { runs, images, paths } = walkOperators(ol, OPS, upM, lookup);
  let pieces = colourPieces(itemsToPieces(content.items, upM, lookup), runs);
  const pageArea = W * H;

  const allText = pieces.map((p) => p.str).join('').replace(/\s+/g, '');
  const garbage = (allText.match(GARBAGE) ?? []).length;
  const goodChars = allText.length - garbage;
  const visibleImages = images.filter((b) => area(b) > 64);
  // No usable text but something is drawn: a scan, or text turned into outlines. Read it with OCR.
  const ocr = (goodChars < 10 || garbage > allText.length * 0.5) && (visibleImages.length > 0 || paths.length >= 20);
  const base = { index: n - 1, W, H, ocr, pieces: [], tables: [], regions: [], pictures: [] };
  if (ocr) return base;
  pieces = pieces.filter((p) => p.str.replace(GARBAGE, '').length > 0 || /^\s+$/.test(p.str));

  const { segs, boxes, shapes } = classifyPaths(paths, pageArea);

  // Tables.
  const groups = segs.length <= 4000 ? groupBy(segs, touches) : segs.map((s) => [s]);
  const tables = [];
  const leftover = [];
  for (const g of groups) {
    const t = tableFromGroup(g);
    if (t) tables.push(t);
    else leftover.push(g);
  }

  // Bullet markers drawn as small shapes just left of a line of text.
  const bulletShapes = new Set();
  for (const s of shapes) {
    const w = s.x1 - s.x0, h = s.y1 - s.y0;
    if (!s.filled || w > 7 || h > 7) continue;
    const cy = (s.y0 + s.y1) / 2;
    const target = pieces.find((p) => p.str.trim() && s.x1 <= p.x + 1 && p.x - s.x1 < 24 && cy >= p.y - p.size * 0.1 && cy <= p.y + p.size * 0.75 && w <= p.size * 0.8);
    if (target) {
      const leftmost = pieces.filter((p) => Math.abs(p.y - target.y) <= target.size * 0.4 && p.str.trim()).sort((a, b) => a.x - b.x)[0];
      if (leftmost === target) { target.bulletMark = true; bulletShapes.add(s); }
    }
  }

  // Underlines: a lone horizontal line just under text.
  const drawingGroups = [];
  const rules = []; // lone lines: rules, or connectors between shapes of a diagram
  for (const g of leftover) {
    if (g.length === 1 && g[0].h) {
      const s = g[0];
      const under = pieces.filter((p) => p.str.trim() && p.y - s.y >= -0.5 && p.y - s.y <= p.size * 0.35 &&
        Math.min(p.x + p.width, s.b) - Math.max(p.x, s.a) >= p.width * 0.6);
      for (const p of under) p.underline = true;
      if (!under.length) rules.push(g[0]);
      continue;
    }
    if (g.length === 1) { rules.push(g[0]); continue; }
    drawingGroups.push(g);
  }

  // Drawings and images -> picture regions.
  const textChars = pieces.reduce((t, p) => t + p.str.trim().length, 0);
  const els = [];
  for (const b of images) {
    if (area(b) < 64) continue;
    if (area(b) > pageArea * 0.7 && textChars > 0) continue; // a background behind the text
    els.push({ ...b, kind: 'image' });
  }
  for (const s of shapes) if (!bulletShapes.has(s)) els.push({ x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1, kind: 'shape' });
  for (const g of drawingGroups) {
    const bb = g.reduce((acc, s) => union(acc, s.h ? { x0: s.a, x1: s.b, y0: s.y, y1: s.y } : { x0: s.x, x1: s.x, y0: s.a, y1: s.b }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
    els.push({ ...bb, kind: 'lines' });
  }
  for (const s of rules) els.push(s.h ? { x0: s.a, x1: s.b, y0: s.y, y1: s.y, kind: 'rule' } : { x0: s.x, x1: s.x, y0: s.a, y1: s.b, kind: 'rule' });
  for (const b of boxes) {
    if (tables.some((t) => inside((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, t.bbox, 2))) continue;
    els.push({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, kind: 'box' });
  }
  // A fill and an outline of the same shape count once.
  const uniq = [];
  for (const e of els) {
    if (!uniq.some((u) => u.kind !== 'image' && e.kind !== 'image' && Math.abs(u.x0 - e.x0) < 1.5 && Math.abs(u.x1 - e.x1) < 1.5 && Math.abs(u.y0 - e.y0) < 1.5 && Math.abs(u.y1 - e.y1) < 1.5)) uniq.push(e);
  }
  const regions = [];
  for (const g of uniq.length <= 3000 ? groupBy(uniq, (a, b) => near(a, b, 8)) : []) {
    const kinds = g.map((e) => e.kind);
    const hasImage = kinds.includes('image');
    const drawn = kinds.filter((k) => k === 'shape' || k === 'lines').length;
    const strong = kinds.includes('shape');
    // Lone lines only count when they join shapes (connectors); on their own they are rules.
    const linked = drawn + kinds.filter((k) => k === 'rule').length;
    if (!hasImage && !(strong && linked >= 2) && drawn < 3) continue;
    let bb = g.reduce(union, { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
    const w = bb.x1 - bb.x0, h = bb.y1 - bb.y0;
    if (hasImage ? w < 8 || h < 8 : w < 20 || h < 12) continue;
    // Text labels inside the drawing become part of the picture.
    const absorbed = pieces.filter((p) => inside(p.x + p.width / 2, p.y + p.size * 0.3, bb, 3));
    const absorbedChars = absorbed.reduce((t, p) => t + p.str.trim().length, 0);
    if (textChars > 200 && absorbedChars > textChars * 0.6) continue; // a frame around the page, not a drawing
    for (const p of absorbed) bb = union(bb, { x0: p.x, x1: p.x + p.width, y0: p.y - p.size * 0.25, y1: p.y + p.size * 0.9 });
    // Drawings fully inside a table cell stay out (the table keeps its text).
    if (tables.some((t) => bb.x0 >= t.bbox.x0 - 1 && bb.x1 <= t.bbox.x1 + 1 && bb.y0 >= t.bbox.y0 - 1 && bb.y1 <= t.bbox.y1 + 1)) continue;
    regions.push({ bbox: bb, photo: hasImage && g.filter((e) => e.kind === 'image').reduce((t, e) => t + area(e), 0) > area(bb) * 0.5 });
  }
  // Merge regions that now overlap.
  const merged = groupBy(regions, (a, b) => near(a.bbox, b.bbox, 2)).map((g) => ({ bbox: g.map((r) => r.bbox).reduce(union), photo: g.every((r) => r.photo) }));

  // Hand text to tables and pictures; the rest stays as flowing text.
  const free = [];
  for (const p of pieces) {
    const cx = p.x + p.width / 2, cy = p.y + p.size * 0.3;
    if (merged.some((r) => inside(cx, cy, r.bbox, 1))) continue;
    const t = tables.find((tb) => inside(cx, cy, tb.bbox));
    if (t) { (t.pieces ??= []).push(p); continue; }
    free.push(p);
  }
  for (const t of tables) {
    t.pieces ??= [];
    t.shading = boxes.filter((b) => inside((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, t.bbox, 1));
  }
  return { ...base, pieces: free, tables, regions: merged };
}

// ---------- jobs ----------

export async function startPdfToWord(bytes) {
  const { getDocument, OPS } = await pdfjs();
  const task = getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    disableFontFace: true,
    fontExtraProperties: true,
    useSystemFonts: false,
    cMapUrl: `${PDFJS_DIR}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${PDFJS_DIR}/standard_fonts/`,
    verbosity: 0,
  });
  const pdf = await task.promise;
  const pages = [];
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      pages.push(await analysePage(page, n, OPS));
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  const needs = pages
    .filter((p) => p.ocr || p.regions.length)
    // Cap the rendering size: large pages (posters, scans saved at one point per pixel)
    // would otherwise make huge, slow images. 4200 px is about 300 dpi on A4.
    .map((p) => ({ index: p.index, dpi: Math.min(p.ocr ? OCR_DPI : RENDER_DPI, (MAX_RENDER_PX * 72) / Math.max(p.W, p.H)), ocr: p.ocr }));
  return { pages, needs, numPages: pages.length, ocrEngine: null };
}

/** Use a rendering of one page (PNG or JPEG bytes, whole page, white background). */
export async function addPageImage(job, index, image) {
  const page = job.pages[index];
  if (!page) throw new Error(`No page ${index + 1}`);
  const meta = await sharp(image).metadata();
  const s = meta.width / page.W; // pixels per point
  const crop = async (bb, photo) => {
    const pad = 2;
    const left = clamp(Math.floor(bb.x0 * s) - pad, 0, meta.width - 1);
    const top = clamp(Math.floor((page.H - bb.y1) * s) - pad, 0, meta.height - 1);
    const width = clamp(Math.ceil((bb.x1 - bb.x0) * s) + pad * 2, 1, meta.width - left);
    const height = clamp(Math.ceil((bb.y1 - bb.y0) * s) + pad * 2, 1, meta.height - top);
    const img = sharp(image).extract({ left, top, width, height });
    const data = photo ? await img.jpeg({ quality: 90 }).toBuffer() : await img.png({ compressionLevel: 9 }).toBuffer();
    return { bbox: bb, data, type: photo ? 'jpg' : 'png' };
  };
  if (page.ocr) {
    job.ocrEngine ??= createOcr();
    const data = await (await job.ocrEngine).recognize(image);
    page.pieces = ocrToPieces(data, s, page.H);
    page.ocrDone = true;
    page.pictures = page.pieces.length ? [] : [await crop({ x0: 0, y0: 0, x1: page.W, y1: page.H }, true)];
    return { words: page.pieces.length };
  }
  page.pictures = [];
  for (const r of page.regions) page.pictures.push(await crop(r.bbox, r.photo));
  return { pictures: page.pictures.length };
}

/** OCR words -> text pieces in up space. */
function ocrToPieces(data, s, H) {
  const out = [];
  for (const block of data.blocks ?? []) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        const rowH = line.rowAttributes?.rowHeight || (line.bbox.y1 - line.bbox.y0) * 0.8;
        const size = clamp(Math.round((rowH / s) * 2) / 2, 5, 96);
        const bl = line.baseline ?? { x0: line.bbox.x0, y0: line.bbox.y1, x1: line.bbox.x1, y1: line.bbox.y1 };
        for (const w of line.words ?? []) {
          const text = (w.text ?? '').trim();
          if (!text || (w.confidence ?? 100) < 35) continue;
          const cx = (w.bbox.x0 + w.bbox.x1) / 2;
          const t = bl.x1 !== bl.x0 ? (cx - bl.x0) / (bl.x1 - bl.x0) : 0;
          const by = bl.y0 + (bl.y1 - bl.y0) * t;
          out.push({
            str: text, x: w.bbox.x0 / s, y: H - by / s, size, width: (w.bbox.x1 - w.bbox.x0) / s,
            font: null, bold: false, italic: false, underline: false, color: '#000000', ocrWord: true,
          });
        }
      }
    }
  }
  return out;
}

export async function cancelPdfToWord(job) {
  if (job.ocrEngine) {
    const engine = job.ocrEngine;
    job.ocrEngine = null;
    await (await engine).terminate().catch(() => {});
  }
}

// ---------- building the Word file ----------

const twip = (pt) => Math.round(pt * 20);
const toPx = (pt) => Math.round((pt * 96) / 72);
const hex6 = (c) => (c ?? '#000000').replace('#', '').toUpperCase();
const HEADINGS = { 1: HeadingLevel.HEADING_1, 2: HeadingLevel.HEADING_2, 3: HeadingLevel.HEADING_3 };
const ALIGN = { center: AlignmentType.CENTER, right: AlignmentType.RIGHT };
const FORMATS = {
  bullet: LevelFormat.BULLET, decimal: LevelFormat.DECIMAL, lowerLetter: LevelFormat.LOWER_LETTER,
  upperLetter: LevelFormat.UPPER_LETTER, lowerRoman: LevelFormat.LOWER_ROMAN, upperRoman: LevelFormat.UPPER_ROMAN,
};
const BULLET_CHARS = ['•', '◦', '▪', '•'];

function textRuns(runs) {
  return runs.filter((r) => r.text).map((r) => {
    const children = [];
    r.text.split('\t').forEach((t, i) => { if (i) children.push(new Tab()); if (t) children.push(t); });
    return new TextRun({
      children,
      font: r.font ?? undefined,
      size: Math.max(2, Math.round(r.size * 2)),
      bold: r.bold || undefined,
      italics: r.italic || undefined,
      underline: r.underline ? {} : undefined,
      color: hex6(r.color),
    });
  });
}

function makeParagraph(p, { pageBreakBefore = false, numbering = null } = {}) {
  return new Paragraph({
    children: textRuns(p.runs),
    heading: HEADINGS[p.level],
    alignment: ALIGN[p.align],
    pageBreakBefore,
    numbering: numbering ?? undefined,
    indent: !numbering && (p.indent || p.firstLine)
      ? { left: twip(p.indent ?? 0), ...(p.firstLine > 0 ? { firstLine: twip(p.firstLine) } : p.firstLine < 0 ? { hanging: twip(-p.firstLine) } : {}) }
      : undefined,
    spacing: { before: twip(p.spaceBefore ?? 0), after: 0 },
  });
}

/** Turn consecutive list paragraphs into Word lists; returns a numbering config per list. */
function assignLists(paragraphs, configs) {
  // Split into lists: consecutive list paragraphs, with a new list whenever the kind of
  // marker changes at the outermost indent (a bullet list followed by a numbered one).
  const lists = [];
  let cur = null;
  const kindOf = (m) => (m.kind === 'bullet' ? 'bullet' : `${m.format}${m.text}`);
  for (const p of paragraphs) {
    if (!p.list) { cur = null; continue; }
    if (cur && p.list.x <= cur.minX + 4 && kindOf(p.list) !== kindOf(cur.outer)) cur = null;
    if (!cur) { cur = { items: [], minX: p.list.x, outer: p.list }; lists.push(cur); }
    if (p.list.x < cur.minX - 4) { cur.minX = p.list.x; cur.outer = p.list; }
    cur.items.push(p);
  }
  for (const list of lists) {
    const run = { ref: `list-${configs.length + 1}`, levels: [] };
    configs.push(run);
    const xs = clusterValues(list.items.map((p) => p.list.x), 4);
    for (const p of list.items) {
      let lvl = 0;
      xs.forEach((x, i) => { if (Math.abs(x - p.list.x) <= 4) lvl = i; });
      lvl = Math.min(lvl, 8);
      run.levels[lvl] ??= p.list;
      p.numbering = { reference: run.ref, level: lvl };
    }
  }
}

function numberingConfig(run) {
  const levels = [];
  for (let i = 0; i < 9; i++) {
    const m = run.levels[i] ?? { kind: 'bullet' };
    const left = 720 + i * 360;
    levels.push(m.kind === 'bullet'
      ? { level: i, format: LevelFormat.BULLET, text: BULLET_CHARS[i % 4], alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left, hanging: 360 } } } }
      : { level: i, format: FORMATS[m.format], text: m.text.replace('%1', `%${i + 1}`), start: m.value, alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left, hanging: 360 } } } });
  }
  return { reference: run.ref, levels };
}

function makeTable(t, bodySize, maxWidth) {
  const { xs, ys, grid } = t;
  const scale = Math.min(1, maxWidth / (xs[xs.length - 1] - xs[0]));
  const colW = xs.slice(1).map((x, i) => twip((x - xs[i]) * scale));
  const border = { style: BorderStyle.SINGLE, size: 4, color: '000000' };
  const borders = { top: border, bottom: border, left: border, right: border };
  // Which cell does each piece belong to?
  const byCell = new Map();
  for (const p of t.pieces) {
    const cx = p.x + p.width / 2, cy = p.y + p.size * 0.3;
    let r = ys.findIndex((y, i) => i < ys.length - 1 && cy <= y && cy >= ys[i + 1]);
    let c = xs.findIndex((x, i) => i < xs.length - 1 && cx >= x && cx <= xs[i + 1]);
    if (r < 0 || c < 0) continue;
    let cell = grid[r].find((k) => c >= k.c0 && c <= k.c1);
    while (cell?.cont && r > 0) { r--; const c0 = cell.c0; cell = grid[r].find((k) => k.c0 === c0); }
    if (!cell) continue;
    const key = `${r}:${cell.c0}`;
    if (!byCell.has(key)) byCell.set(key, []);
    byCell.get(key).push(p);
  }
  const rows = grid.map((cells, r) => new TableRow({
    height: { value: twip(ys[r] - ys[r + 1]), rule: HeightRule.ATLEAST },
    children: cells.map((cell) => {
      const x0 = xs[cell.c0], x1 = xs[cell.c1 + 1];
      const width = colW.slice(cell.c0, cell.c1 + 1).reduce((a, b) => a + b, 0);
      const fill = t.shading.find((b) => (b.x0 + b.x1) / 2 >= x0 && (b.x0 + b.x1) / 2 <= x1 && (b.y0 + b.y1) / 2 <= ys[r] && (b.y0 + b.y1) / 2 >= ys[r + 1]);
      let children = [new Paragraph({})];
      if (!cell.cont) {
        const paras = buildParagraphs(byCell.get(`${r}:${cell.c0}`) ?? [], { bodySize, left: x0 + 2, right: x1 - 2 });
        if (paras.length) children = paras.map((p) => makeParagraph({ ...p, level: 0, indent: 0, firstLine: 0, list: null, spaceBefore: Math.min(p.spaceBefore, 6) }));
      }
      return new TableCell({
        children,
        width: { size: width, type: WidthType.DXA },
        columnSpan: cell.c1 > cell.c0 ? cell.c1 - cell.c0 + 1 : undefined,
        verticalMerge: cell.cont ? VerticalMergeType.CONTINUE : grid[r + 1]?.some((k) => k.cont && k.c0 === cell.c0) ? VerticalMergeType.RESTART : undefined,
        shading: fill ? { type: ShadingType.CLEAR, color: 'auto', fill: hex6(fill.color) } : undefined,
        borders,
        verticalAlign: VerticalAlign.CENTER,
      });
    }),
  }));
  return new Table({ rows, columnWidths: colW, layout: TableLayoutType.FIXED, width: { size: colW.reduce((a, b) => a + b, 0), type: WidthType.DXA } });
}

export async function finishPdfToWord(job) {
  try {
    const { pages } = job;
    const allPieces = pages.flatMap((p) => [...p.pieces, ...p.tables.flatMap((t) => t.pieces)]);
    if (!allPieces.some((p) => p.str.trim()) && !pages.some((p) => p.pictures.length)) {
      throw new Error(pages.some((p) => p.ocrDone)
        ? 'No text could be read in this PDF, even with text recognition.'
        : 'This PDF has no selectable text (it is probably a scan), so there is nothing to put in a Word file.');
    }
    // Document-wide measurements: body text size, font and margins.
    const sizes = allPieces.filter((p) => p.str.trim()).flatMap((p) => Array(Math.min(50, p.str.length)).fill(Math.round(p.size * 2) / 2));
    const bodySize = median(sizes) || 11;
    const fontCount = new Map();
    for (const p of allPieces) if (p.font) fontCount.set(p.font, (fontCount.get(p.font) ?? 0) + p.str.length);
    const bodyFont = [...fontCount].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'Calibri';
    const first = pages[0];
    const body = allPieces.filter((p) => Math.abs(p.size - bodySize) < 1);
    const lefts = body.map((p) => p.x), rights = body.map((p) => p.x + p.width);
    const marginL = clamp(lefts.length ? percentile(lefts, 0.1) : 72, 36, 108);
    const marginR = clamp(rights.length ? Math.min(marginL, first.W - percentile(rights, 0.9)) : marginL, 36, 108);
    const contentW = first.W - marginL - marginR;

    const children = [];
    const listConfigs = [];
    pages.forEach((page, pi) => {
      const pictures = page.pictures ?? [];
      const breaks = [...page.tables.flatMap((t) => [t.bbox.y1, t.bbox.y0]), ...pictures.flatMap((p) => [p.bbox.y1, p.bbox.y0])];
      const paras = buildParagraphs(page.pieces, { bodySize, breaks, pageW: page.W });
      assignLists(paras, listConfigs);
      const blocks = [
        ...paras.map((p) => ({ top: p.top, kind: 'p', p })),
        ...page.tables.map((t) => ({ top: t.bbox.y1, kind: 't', t })),
        ...pictures.map((pic) => ({ top: pic.bbox.y1, kind: 'i', pic })),
      ].sort((a, b) => b.top - a.top);
      blocks.forEach((b, bi) => {
        const pageBreakBefore = pi > 0 && bi === 0;
        if (b.kind === 'p') {
          // The gap was measured to the previous paragraph; a table or picture in between already fills it.
          const after = blocks[bi - 1];
          const p = after && after.kind !== 'p' ? { ...b.p, spaceBefore: Math.min(b.p.spaceBefore, 6) } : b.p;
          children.push(makeParagraph(p, { pageBreakBefore, numbering: p.numbering }));
        } else if (b.kind === 't') {
          if (pageBreakBefore) children.push(new Paragraph({ pageBreakBefore: true, spacing: { after: 0 } }));
          children.push(makeTable(b.t, bodySize, contentW));
          children.push(new Paragraph({ spacing: { after: 0 } }));
        } else {
          const { bbox, data, type } = b.pic;
          const ptW = bbox.x1 - bbox.x0, ptH = bbox.y1 - bbox.y0;
          const k = Math.min(1, contentW / ptW);
          const centred = Math.abs((bbox.x0 + bbox.x1) / 2 - page.W / 2) < page.W * 0.05 && ptW < contentW * 0.9;
          children.push(new Paragraph({
            pageBreakBefore,
            alignment: centred ? AlignmentType.CENTER : undefined,
            indent: !centred && bbox.x0 - marginL > 8 ? { left: twip(Math.min(bbox.x0 - marginL, contentW - ptW * k)) } : undefined,
            spacing: { before: 60, after: 60 },
            children: [new ImageRun({ type, data, transformation: { width: toPx(ptW * k), height: toPx(ptH * k) } })],
          }));
        }
      });
    });

    const doc = new Document({
      styles: { default: { document: { run: { font: bodyFont, size: Math.round(bodySize * 2) } } } },
      numbering: { config: listConfigs.map(numberingConfig) },
      sections: [{
        properties: {
          page: {
            size: { width: twip(first.W), height: twip(first.H) },
            margin: { left: twip(marginL), right: twip(marginR), top: twip(54), bottom: twip(54) },
          },
        },
        children: children.length ? children : [new Paragraph({})],
      }],
    });
    return await Packer.toBuffer(doc);
  } finally {
    await cancelPdfToWord(job);
  }
}

/**
 * Convert in one go. rasters: optional Map(pageIndex -> page image bytes) for pages
 * that need one (see startPdfToWord().needs); without them pictures and OCR are skipped.
 */
export async function pdfToDocxBytes(bytes, { rasters } = {}) {
  const job = await startPdfToWord(bytes);
  try {
    for (const need of job.needs) {
      const img = rasters?.get(need.index);
      if (img) await addPageImage(job, need.index, img);
    }
  } catch (err) {
    await cancelPdfToWord(job);
    throw err;
  }
  return finishPdfToWord(job);
}

export async function pdfToWord({ files, outDir }) {
  const results = [];
  for (const file of files) {
    const bytes = await pdfToDocxBytes(await fs.readFile(file));
    results.push(await writeUnique(outDir, stem(file), '.docx', bytes));
  }
  return results;
}
