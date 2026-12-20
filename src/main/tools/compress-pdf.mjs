// PDF compression, all local:
//  1. Recompress and downscale embedded images (JPEG, Flate incl. PNG predictors, indexed, CMYK JPEG).
//  2. Drop objects nothing refers to any more (left behind by earlier edits and incremental saves).
//  3. Optionally "flatten": render each page to a JPEG, which is the strongest option and works on scans.
//  4. Optionally aim for a target size by trying stronger settings until the file fits.
import fs from 'node:fs/promises';
import zlib from 'node:zlib';
import sharp from 'sharp';
import { PDFDocument, PDFName, PDFRawStream, PDFNumber, PDFArray, PDFDict, PDFRef, PDFString, PDFHexString } from 'pdf-lib';
import { loadPdf } from './pdf.mjs';
import { stem, writeUnique } from './util.mjs';

export const COMPRESS_LEVELS = {
  light: { quality: 80, maxDim: 2600 },
  balanced: { quality: 62, maxDim: 1700 },
  strong: { quality: 45, maxDim: 1200 },
  extreme: { quality: 30, maxDim: 850 },
};

// Steps tried, in order, when a target size is set.
const TARGET_STEPS = [
  { level: 'balanced' },
  { level: 'strong' },
  { level: 'extreme' },
  { flatten: { dpi: 150, quality: 70 } },
  { flatten: { dpi: 120, quality: 55 } },
  { flatten: { dpi: 96, quality: 45 } },
  { flatten: { dpi: 72, quality: 35 } },
];

const N = (k) => PDFName.of(k);
const resolve = (ctx, o) => (o instanceof PDFRef ? ctx.lookup(o) : o);
const num = (ctx, o) => { const v = resolve(ctx, o); return v instanceof PDFNumber ? v.asNumber() : undefined; };

function filterNames(dict, ctx) {
  const f = resolve(ctx, dict.get(N('Filter')));
  if (!f) return [];
  if (f instanceof PDFName) return [f.asString()];
  if (f instanceof PDFArray) return f.asArray().map((x) => resolve(ctx, x)?.asString?.() ?? '?');
  return ['?'];
}

/** Describe a colour space: { n: components, palette?: Buffer (RGB or gray entries), paletteN } or null if unsupported. */
function colorSpace(ctx, cs) {
  cs = resolve(ctx, cs);
  if (cs instanceof PDFName) {
    return { '/DeviceRGB': { n: 3 }, '/DeviceGray': { n: 1 }, '/DeviceCMYK': { n: 4 } }[cs.asString()] ?? null;
  }
  if (!(cs instanceof PDFArray)) return null;
  const kind = resolve(ctx, cs.get(0))?.asString?.();
  if (kind === '/ICCBased') {
    const n = num(ctx, resolve(ctx, cs.get(1))?.dict?.get(N('N')));
    return n === 1 || n === 3 || n === 4 ? { n } : null;
  }
  if (kind === '/CalRGB') return { n: 3 };
  if (kind === '/CalGray') return { n: 1 };
  if (kind === '/Indexed') {
    const base = colorSpace(ctx, cs.get(1));
    if (!base || base.palette || base.n === 4) return null;
    const hival = num(ctx, cs.get(2));
    const lookup = resolve(ctx, cs.get(3));
    let table;
    if (lookup instanceof PDFString || lookup instanceof PDFHexString) table = Buffer.from(lookup.asBytes());
    else if (lookup instanceof PDFRawStream) table = decodeStreamBytes(lookup, ctx);
    if (!table || hival === undefined) return null;
    return { n: 1, palette: table, paletteN: base.n, hival };
  }
  return null;
}

function decodeStreamBytes(stream, ctx) {
  const filters = filterNames(stream.dict, ctx);
  if (filters.length === 0) return Buffer.from(stream.contents);
  if (filters.length === 1 && filters[0] === '/FlateDecode') {
    try { return zlib.inflateSync(stream.contents); } catch { return null; }
  }
  return null;
}

/** Undo PNG row filters (PDF Predictor >= 10). */
function unpredictPng(data, rowBytes, bpp) {
  const rows = Math.floor(data.length / (rowBytes + 1));
  const out = Buffer.alloc(rows * rowBytes);
  let prev = Buffer.alloc(rowBytes);
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowBytes + 1)];
    const src = data.subarray(r * (rowBytes + 1) + 1, (r + 1) * (rowBytes + 1));
    const cur = out.subarray(r * rowBytes, (r + 1) * rowBytes);
    for (let i = 0; i < rowBytes; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = src[i];
      if (type === 1) v += a;
      else if (type === 2) v += b;
      else if (type === 3) v += (a + b) >> 1;
      else if (type === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      else if (type !== 0) return null;
      cur[i] = v & 0xff;
    }
    prev = cur;
  }
  return out;
}

/** Decoded 8-bit pixels for a Flate image, as a sharp input, or null if we can't handle it. */
function flatePixels(stream, ctx, width, height, cs) {
  const dict = stream.dict;
  const bpc = num(ctx, dict.get(N('BitsPerComponent')));
  if (bpc !== 8) return null;
  let raw;
  try { raw = zlib.inflateSync(stream.contents); } catch { return null; }
  const parms = resolve(ctx, dict.get(N('DecodeParms')));
  const comps = cs.palette ? 1 : cs.n;
  const rowBytes = width * comps;
  if (parms instanceof PDFDict) {
    const predictor = num(ctx, parms.get(N('Predictor'))) ?? 1;
    const colors = num(ctx, parms.get(N('Colors'))) ?? 1;
    const columns = num(ctx, parms.get(N('Columns'))) ?? 1;
    if (predictor >= 10) {
      if (colors !== comps || columns !== width) return null;
      raw = unpredictPng(raw, rowBytes, comps);
      if (!raw) return null;
    } else if (predictor !== 1) {
      return null; // TIFF predictor: rare, leave alone
    }
  } else if (parms) {
    return null;
  }
  if (raw.length < rowBytes * height) return null;
  raw = raw.subarray(0, rowBytes * height);
  if (cs.palette) {
    const pn = cs.paletteN;
    const out = Buffer.alloc(width * height * pn);
    for (let i = 0; i < width * height; i++) {
      const idx = Math.min(raw[i], cs.hival) * pn;
      for (let k = 0; k < pn; k++) out[i * pn + k] = cs.palette[idx + k] ?? 0;
    }
    return sharp(out, { raw: { width, height, channels: pn } });
  }
  if (cs.n === 4) return null; // raw CMYK pixels: colour conversion would need the ICC profile
  return sharp(raw, { raw: { width, height, channels: cs.n } });
}

/** 'none' (no Decode or identity), 'invert' ([1 0 ...]) or 'other'. */
function decodeKind(ctx, dict) {
  const d = resolve(ctx, dict.get(N('Decode')));
  if (!d) return 'none';
  if (!(d instanceof PDFArray)) return 'other';
  const v = d.asArray().map((x) => num(ctx, x));
  if (v.length % 2) return 'other';
  let identity = true;
  let inverted = true;
  for (let i = 0; i < v.length; i += 2) {
    if (!(v[i] === 0 && v[i + 1] === 1)) identity = false;
    if (!(v[i] === 1 && v[i + 1] === 0)) inverted = false;
  }
  return identity ? 'none' : inverted ? 'invert' : 'other';
}

/** True if the JPEG has an Adobe APP14 marker (Adobe CMYK JPEGs store inverted values). */
function hasAdobeMarker(bytes) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, 65536));
  for (let i = 2; i + 9 < b.length; ) {
    if (b[i] !== 0xff) return false;
    const marker = b[i + 1];
    if (marker === 0xda) return false; // start of scan: no more headers
    const len = b.readUInt16BE(i + 2);
    if (marker === 0xee && b.toString('latin1', i + 4, i + 9) === 'Adobe') return true;
    i += 2 + len;
  }
  return false;
}

async function recompressImage(stream, ctx, { quality, maxDim, grayscale }) {
  const dict = stream.dict;
  if (resolve(ctx, dict.get(N('ImageMask')))?.toString() === 'true') return null;
  const decode = decodeKind(ctx, dict);
  if (decode === 'other') return null;
  const width = num(ctx, dict.get(N('Width')));
  const height = num(ctx, dict.get(N('Height')));
  if (!width || !height || width * height < 10000) return null;
  const cs = colorSpace(ctx, dict.get(N('ColorSpace')));
  if (!cs) return null;
  const filters = filterNames(dict, ctx);

  let pipeline;
  if (filters.length === 1 && filters[0] === '/DCTDecode' && !cs.palette) {
    if (cs.n === 4) {
      // sharp undoes Adobe inversion itself, which matches a viewer only when the PDF's Decode agrees.
      if (hasAdobeMarker(stream.contents) !== (decode === 'invert')) return null;
    } else if (decode === 'invert') {
      pipeline = sharp(Buffer.from(stream.contents), { failOn: 'none' }).negate({ alpha: false });
    }
    pipeline ??= sharp(Buffer.from(stream.contents), { failOn: 'none' });
  } else if (filters.length === 1 && filters[0] === '/FlateDecode') {
    if (decode === 'invert' && cs.palette) return null;
    pipeline = flatePixels(stream, ctx, width, height, cs);
    if (pipeline && decode === 'invert') pipeline = pipeline.negate({ alpha: false });
  }
  if (!pipeline) return null;

  const scale = Math.min(1, maxDim / Math.max(width, height));
  if (scale < 1) pipeline = pipeline.resize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), { fit: 'fill' });
  const gray = grayscale || (cs.n === 1 && !cs.palette) || (cs.palette && cs.paletteN === 1);
  pipeline = gray ? pipeline.toColourspace('b-w') : pipeline.toColourspace('srgb');
  let out;
  try {
    out = await pipeline.jpeg({ quality, mozjpeg: true, chromaSubsampling: quality >= 80 ? '4:4:4' : '4:2:0' }).toBuffer({ resolveWithObject: true });
  } catch {
    return null;
  }
  if (out.data.length >= stream.contents.length * 0.92) return null;
  return { bytes: out.data, width: out.info.width, height: out.info.height, channels: out.info.channels };
}

/** Delete objects that can't be reached from the trailer (old revisions, orphaned images). */
function removeUnreachable(doc) {
  const ctx = doc.context;
  const seen = new Set();
  const stack = [ctx.trailerInfo.Root, ctx.trailerInfo.Info, ctx.trailerInfo.Encrypt].filter(Boolean);
  const visit = (o) => {
    if (o instanceof PDFRef) {
      if (seen.has(o.tag)) return;
      seen.add(o.tag);
      const target = ctx.lookup(o);
      if (target) stack.push(target);
    } else if (o instanceof PDFDict) {
      for (const [, v] of o.entries()) visit(v);
    } else if (o instanceof PDFArray) {
      for (const v of o.asArray()) visit(v);
    } else if (o?.dict instanceof PDFDict) {
      visit(o.dict);
    }
  };
  while (stack.length) visit(stack.pop());
  let removed = 0;
  for (const [ref] of ctx.enumerateIndirectObjects()) {
    if (!seen.has(ref.tag)) { ctx.delete(ref); removed++; }
  }
  return removed;
}

/** Remove soft masks (transparency) that are fully opaque: they cost bytes and change nothing. */
function dropOpaqueSoftMasks(ctx) {
  let dropped = 0;
  for (const [, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.get(N('Subtype')) !== N('Image')) continue;
    const maskRef = obj.dict.get(N('SMask'));
    const mask = resolve(ctx, maskRef);
    if (!(mask instanceof PDFRawStream)) continue;
    const md = mask.dict;
    if (num(ctx, md.get(N('BitsPerComponent'))) !== 8 || decodeKind(ctx, md) !== 'none' || md.get(N('Matte'))) continue;
    const w = num(ctx, md.get(N('Width')));
    const h = num(ctx, md.get(N('Height')));
    const cs = { n: 1 };
    const filters = filterNames(md, ctx);
    if (!(filters.length === 0 || (filters.length === 1 && filters[0] === '/FlateDecode'))) continue;
    let raw = filters.length ? null : Buffer.from(mask.contents);
    if (!raw) {
      try { raw = zlib.inflateSync(mask.contents); } catch { continue; }
      const parms = resolve(ctx, md.get(N('DecodeParms')));
      if (parms instanceof PDFDict && (num(ctx, parms.get(N('Predictor'))) ?? 1) >= 10) raw = unpredictPng(raw, w * cs.n, 1);
      else if (parms) continue;
    }
    if (!raw || raw.length < w * h) continue;
    let opaque = true;
    for (let i = 0; i < w * h; i++) if (raw[i] !== 255) { opaque = false; break; }
    if (opaque) { obj.dict.delete(N('SMask')); dropped++; }
  }
  return dropped;
}

/** Recompress images and clean up. Returns the new bytes. */
export async function compressPdfBytes(bytes, level = 'balanced', filePath = 'file.pdf', { grayscale = false } = {}) {
  const opts = { ...(COMPRESS_LEVELS[level] ?? COMPRESS_LEVELS.balanced), grayscale };
  const doc = await loadPdf(bytes, filePath);
  const ctx = doc.context;
  dropOpaqueSoftMasks(ctx);
  removeUnreachable(doc);
  let changed = 0;
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    if (obj.dict.get(N('Subtype')) !== N('Image')) continue;
    const r = await recompressImage(obj, ctx, opts);
    if (!r) continue;
    const dict = obj.dict;
    dict.set(N('Width'), PDFNumber.of(r.width));
    dict.set(N('Height'), PDFNumber.of(r.height));
    dict.set(N('BitsPerComponent'), PDFNumber.of(8));
    dict.set(N('Filter'), N('DCTDecode'));
    dict.set(N('ColorSpace'), N(r.channels === 1 ? 'DeviceGray' : 'DeviceRGB'));
    dict.delete(N('DecodeParms'));
    dict.delete(N('Decode'));
    dict.delete(N('Length'));
    ctx.assign(ref, PDFRawStream.of(dict, r.bytes));
    changed++;
  }
  const out = await doc.save({ useObjectStreams: true });
  return { bytes: out, imagesRecompressed: changed };
}

/** Render every page to a JPEG and rebuild the PDF from those (text is no longer selectable). */
export async function flattenPdfBytes(bytes, { dpi = 110, quality = 55, grayscale = false } = {}) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0 });
  const pdf = await task.promise;
  const out = await PDFDocument.create();
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const unit = page.getViewport({ scale: 1 });
      const scale = Math.min(dpi / 72, 8000 / Math.max(unit.width, unit.height));
      const viewport = page.getViewport({ scale });
      const { canvas, context } = pdf.canvasFactory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: context, canvas, viewport }).promise;
      let img = sharp(canvas.toBuffer('image/png'));
      if (grayscale) img = img.toColourspace('b-w');
      const jpeg = await img.jpeg({ quality, mozjpeg: true }).toBuffer();
      const embedded = await out.embedJpg(jpeg);
      out.addPage([unit.width, unit.height]).drawImage(embedded, { x: 0, y: 0, width: unit.width, height: unit.height });
      pdf.canvasFactory.destroy({ canvas, context });
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return out.save({ useObjectStreams: true });
}

async function runStep(input, file, step, grayscale) {
  if (step.flatten) return { bytes: await flattenPdfBytes(input, { ...step.flatten, grayscale }), flattened: true };
  return { bytes: (await compressPdfBytes(input, step.level, file, { grayscale })).bytes, flattened: false };
}

/**
 * level: light | balanced | strong | extreme | flatten
 * targetMB: if set, try stronger settings until the file is at most this size.
 */
export async function compressPdf({ files, outDir, level = 'balanced', grayscale = false, targetMB = 0 }) {
  const results = [];
  const target = Number(targetMB) > 0 ? Number(targetMB) * 1024 * 1024 : 0;
  for (const file of files) {
    const input = await fs.readFile(file);
    let best = { bytes: input, flattened: false };
    let missedTarget = false;
    if (target) {
      if (input.length > target) {
        for (const step of TARGET_STEPS) {
          const r = await runStep(input, file, step, grayscale);
          if (r.bytes.length < best.bytes.length) best = r;
          if (best.bytes.length <= target) break;
        }
        missedTarget = best.bytes.length > target;
      } else if (grayscale) {
        best = await runStep(input, file, { level: 'light' }, grayscale);
      }
    } else {
      const step = level === 'flatten' ? { flatten: { dpi: 110, quality: 55 } } : { level };
      const r = await runStep(input, file, step, grayscale);
      if (r.bytes.length < input.length) best = r;
    }
    const saved = await writeUnique(outDir, `${stem(file)}-compressed`, '.pdf', best.bytes);
    results.push({ path: saved, before: input.length, after: best.bytes.length, flattened: best.flattened, missedTarget });
  }
  return results;
}
