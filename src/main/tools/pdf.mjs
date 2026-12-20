import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import sharp from 'sharp';
import { PDFDocument, PDFName, PDFRawStream, PDFNumber, PDFArray, PDFRef, degrees } from 'pdf-lib';
import { parseRanges, stem, writeUnique } from './util.mjs';

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.heic', '.avif']);

async function loadPdf(bytes, filePath) {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    if (/encrypted/i.test(err.message)) {
      throw new Error(`${path.basename(filePath)} is password protected. Remove the password first.`);
    }
    throw new Error(`${path.basename(filePath)} could not be read as a PDF (${err.message})`);
  }
}

/** Add an image file to `doc` as a page sized to the image (or fitted to A4). */
async function addImagePage(doc, filePath, { fitA4 = false } = {}) {
  const input = await fs.readFile(filePath);
  const img = sharp(input, { failOn: 'none' }).rotate(); // honour EXIF orientation
  const meta = await img.metadata();
  let embedded;
  if (meta.format === 'jpeg' && !meta.orientation) {
    embedded = await doc.embedJpg(input);
  } else if (meta.hasAlpha) {
    embedded = await doc.embedPng(await img.png().toBuffer());
  } else {
    embedded = await doc.embedJpg(await img.jpeg({ quality: 92 }).toBuffer());
  }
  const { width, height } = embedded;
  if (!fitA4) {
    // 1 px = 0.75 pt keeps a 96-dpi feel; clamp so huge photos still make sane pages.
    const scale = Math.min(0.75, 1440 / Math.max(width, height));
    const page = doc.addPage([width * scale, height * scale]);
    page.drawImage(embedded, { x: 0, y: 0, width: width * scale, height: height * scale });
    return;
  }
  const landscape = width > height;
  const [pw, ph] = landscape ? [841.89, 595.28] : [595.28, 841.89];
  const margin = 28;
  const s = Math.min((pw - 2 * margin) / width, (ph - 2 * margin) / height);
  const page = doc.addPage([pw, ph]);
  page.drawImage(embedded, { x: (pw - width * s) / 2, y: (ph - height * s) / 2, width: width * s, height: height * s });
}

/** Combine PDFs (and images) in the given order into one PDF. */
export async function mergePdfs({ files, outDir, outName }) {
  if (!files?.length) throw new Error('Add at least one file');
  const out = await PDFDocument.create();
  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (IMAGE_EXT.has(ext)) {
      await addImagePage(out, file, { fitA4: true });
      continue;
    }
    const src = await loadPdf(await fs.readFile(file), file);
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p) => out.addPage(p));
  }
  const bytes = await out.save({ useObjectStreams: true });
  const base = outName?.trim() || `${stem(files[0])}-combined`;
  return [await writeUnique(outDir, base.replace(/\.pdf$/i, ''), '.pdf', bytes)];
}

/**
 * Combine individual pages in a custom order.
 * pages: [{ file, page (0-based, ignored for images), rotate (0/90/180/270, added to the page's own rotation) }]
 */
export async function mergePages({ pages, outDir, outName }) {
  const [{ name, bytes }] = await buildMergePages({ pages, outName });
  return [await writeUnique(outDir, name, '.pdf', bytes)];
}

/** Build the combined PDF in memory (used for both preview and save). */
export async function buildMergePages({ pages, outName }) {
  if (!pages?.length) throw new Error('There are no pages to combine');
  const out = await PDFDocument.create();
  const loaded = new Map();
  for (const { file, page, rotate = 0 } of pages) {
    const ext = path.extname(file).toLowerCase();
    let added;
    if (IMAGE_EXT.has(ext)) {
      await addImagePage(out, file, { fitA4: true });
      added = out.getPage(out.getPageCount() - 1);
    } else {
      if (!loaded.has(file)) loaded.set(file, await loadPdf(await fs.readFile(file), file));
      const src = loaded.get(file);
      if (page < 0 || page >= src.getPageCount()) throw new Error(`${path.basename(file)} has no page ${page + 1}`);
      [added] = await out.copyPages(src, [page]);
      out.addPage(added);
    }
    if (rotate % 360) added.setRotation(degrees((((added.getRotation().angle + rotate) % 360) + 360) % 360));
  }
  const bytes = await out.save({ useObjectStreams: true });
  const base = outName?.trim() || `${stem(pages[0].file)}-combined`;
  return [{ name: base.replace(/\.pdf$/i, ''), bytes }];
}

/**
 * Split a PDF.
 * mode: 'each' (one file per page) | 'every' (chunks of `every` pages) | 'ranges' (one file per range)
 * | 'extract' (all listed pages into one file)
 */
export async function splitPdf({ outDir, ...args }) {
  const results = [];
  for (const { name, bytes } of await buildSplit(args)) results.push(await writeUnique(outDir, name, '.pdf', bytes));
  return results;
}

/** Build every split part in memory: [{ name, bytes, pages }] (used for both preview and save). */
export async function buildSplit({ file, mode = 'each', every = 1, ranges = '' }) {
  const src = await loadPdf(await fs.readFile(file), file);
  const count = src.getPageCount();
  let groups;
  if (mode === 'each') {
    groups = src.getPageIndices().map((i) => ({ label: `p${i + 1}`, pages: [i] }));
  } else if (mode === 'every') {
    const n = Math.max(1, Math.floor(Number(every) || 1));
    groups = [];
    for (let i = 0; i < count; i += n) {
      const pages = src.getPageIndices().slice(i, i + n);
      groups.push({ label: `p${i + 1}-${pages[pages.length - 1] + 1}`, pages });
    }
  } else if (mode === 'ranges') {
    groups = parseRanges(ranges, count);
  } else if (mode === 'extract') {
    const parsed = parseRanges(ranges, count);
    groups = [{ label: 'extract', pages: parsed.flatMap((r) => r.pages) }];
  } else {
    throw new Error(`Unknown split mode ${mode}`);
  }
  const results = [];
  const base = stem(file);
  for (const g of groups) {
    const doc = await PDFDocument.create();
    const pages = await doc.copyPages(src, g.pages);
    pages.forEach((p) => doc.addPage(p));
    const bytes = await doc.save({ useObjectStreams: true });
    results.push({ name: `${base}-${g.label}`, bytes, pages: g.pages.length });
  }
  return results;
}

export const COMPRESS_LEVELS = {
  light: { quality: 80, maxDim: 2600 },
  balanced: { quality: 65, maxDim: 1800 },
  strong: { quality: 45, maxDim: 1200 },
};

function resolve(context, obj) {
  return obj instanceof PDFRef ? context.lookup(obj) : obj;
}

function filterNames(dict, context) {
  const f = resolve(context, dict.get(PDFName.of('Filter')));
  if (!f) return [];
  if (f instanceof PDFName) return [f.asString()];
  if (f instanceof PDFArray) return f.asArray().map((x) => resolve(context, x)?.asString?.() ?? '?');
  return ['?'];
}

/** Number of colour components for simple colour spaces we know how to rewrite, else 0. */
function componentCount(dict, context) {
  const cs = resolve(context, dict.get(PDFName.of('ColorSpace')));
  if (cs instanceof PDFName) {
    if (cs.asString() === '/DeviceRGB') return 3;
    if (cs.asString() === '/DeviceGray') return 1;
    return 0;
  }
  if (cs instanceof PDFArray && resolve(context, cs.get(0))?.asString?.() === '/ICCBased') {
    const icc = resolve(context, cs.get(1));
    const n = resolve(context, icc?.dict?.get(PDFName.of('N')));
    const num = n instanceof PDFNumber ? n.asNumber() : 0;
    return num === 3 || num === 1 ? num : 0;
  }
  return 0;
}

function numberOf(dict, key, context) {
  const v = resolve(context, dict.get(PDFName.of(key)));
  return v instanceof PDFNumber ? v.asNumber() : undefined;
}

/** Recompress one image XObject. Returns new bytes + dims, or null to leave it alone. */
async function recompressImage(stream, context, { quality, maxDim }) {
  const dict = stream.dict;
  if (dict.get(PDFName.of('ImageMask'))?.toString() === 'true') return null;
  if (dict.get(PDFName.of('Decode'))) return null;
  // Images used as soft masks are referenced from SMask; recompressing them lossy is fine,
  // but they must stay greyscale, which componentCount/metadata below takes care of.
  const filters = filterNames(dict, context);
  const width = numberOf(dict, 'Width', context);
  const height = numberOf(dict, 'Height', context);
  const bpc = numberOf(dict, 'BitsPerComponent', context);
  const comps = componentCount(dict, context);
  if (!width || !height || comps === 0) return null;
  // Tiny images (icons, rules) are not worth touching.
  if (width * height < 40000) return null;

  let pipeline;
  if (filters.length === 1 && filters[0] === '/DCTDecode') {
    pipeline = sharp(Buffer.from(stream.contents), { failOn: 'none' });
  } else if (filters.length === 1 && filters[0] === '/FlateDecode' && bpc === 8 && !dict.get(PDFName.of('DecodeParms'))) {
    let raw;
    try {
      raw = zlib.inflateSync(stream.contents);
    } catch {
      return null;
    }
    if (raw.length < width * height * comps) return null;
    pipeline = sharp(raw.subarray(0, width * height * comps), { raw: { width, height, channels: comps } });
  } else {
    return null;
  }

  const scale = Math.min(1, maxDim / Math.max(width, height));
  const newW = Math.max(1, Math.round(width * scale));
  const newH = Math.max(1, Math.round(height * scale));
  if (scale < 1) pipeline = pipeline.resize(newW, newH, { fit: 'fill' });
  if (comps === 1) pipeline = pipeline.toColourspace('b-w');
  let out;
  try {
    out = await pipeline.jpeg({ quality, mozjpeg: true, chromaSubsampling: quality >= 80 ? '4:4:4' : '4:2:0' }).toBuffer({ resolveWithObject: true });
  } catch {
    return null;
  }
  if (out.data.length >= stream.contents.length * 0.92) return null;
  return { bytes: out.data, width: out.info.width, height: out.info.height, channels: out.info.channels };
}

/** Shrink a PDF by recompressing and downscaling its photos, and packing objects tighter. */
export async function compressPdfBytes(bytes, level = 'balanced', filePath = 'file.pdf') {
  const opts = COMPRESS_LEVELS[level] ?? COMPRESS_LEVELS.balanced;
  const doc = await loadPdf(bytes, filePath);
  const { context } = doc;
  let changed = 0;
  for (const [ref, obj] of context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    if (obj.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
    const result = await recompressImage(obj, context, opts);
    if (!result) continue;
    const dict = obj.dict;
    dict.set(PDFName.of('Width'), PDFNumber.of(result.width));
    dict.set(PDFName.of('Height'), PDFNumber.of(result.height));
    dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
    dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
    dict.set(PDFName.of('ColorSpace'), PDFName.of(result.channels === 1 ? 'DeviceGray' : 'DeviceRGB'));
    dict.delete(PDFName.of('DecodeParms'));
    dict.delete(PDFName.of('Length'));
    context.assign(ref, PDFRawStream.of(dict, result.bytes));
    changed++;
  }
  const out = await doc.save({ useObjectStreams: true });
  return { bytes: out, imagesRecompressed: changed };
}

export async function compressPdf({ files, outDir, level = 'balanced' }) {
  const results = [];
  for (const file of files) {
    const input = await fs.readFile(file);
    const { bytes } = await compressPdfBytes(input, level, file);
    // Never hand back a bigger file than the user gave us.
    const best = bytes.length < input.length ? bytes : input;
    const saved = await writeUnique(outDir, `${stem(file)}-compressed`, '.pdf', best);
    results.push({ path: saved, before: input.length, after: best.length });
  }
  return results;
}

/** Turn images into a single PDF (one image per page). */
export async function imagesToPdf({ files, outDir, pageSize = 'a4', outName }) {
  if (!files?.length) throw new Error('Add at least one image');
  const doc = await PDFDocument.create();
  for (const f of files) await addImagePage(doc, f, { fitA4: pageSize === 'a4' });
  const bytes = await doc.save({ useObjectStreams: true });
  const base = outName?.trim() || `${stem(files[0])}-images`;
  return [await writeUnique(outDir, base.replace(/\.pdf$/i, ''), '.pdf', bytes)];
}

/** Build a PDF from already-rendered JPEG page images (used by "flatten" compression). */
export async function pdfFromJpegPages(pages) {
  const doc = await PDFDocument.create();
  for (const { jpeg, widthPt, heightPt } of pages) {
    const img = await doc.embedJpg(jpeg);
    const page = doc.addPage([widthPt, heightPt]);
    page.drawImage(img, { x: 0, y: 0, width: widthPt, height: heightPt });
  }
  return doc.save({ useObjectStreams: true });
}

