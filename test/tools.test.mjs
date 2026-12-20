import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { Document, Packer, Paragraph, HeadingLevel, TextRun } from 'docx';
import mammoth from 'mammoth';
import { mergePdfs, mergePages, splitPdf, compressPdf, imagesToPdf } from '../src/main/tools/pdf.mjs';
import { compressImages } from '../src/main/tools/image.mjs';
import { pdfToWord, wordToPdf, textItemsToParagraphs } from '../src/main/tools/convert.mjs';
import { parseRanges } from '../src/main/tools/util.mjs';

let dir;
const pageCount = async (f) => (await PDFDocument.load(await fs.readFile(f))).getPageCount();

async function textPdf(name, pages, lines = ['Hello']) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Heading on page ${i + 1}`, { x: 50, y: 780, size: 22, font: bold });
    lines.forEach((l, j) => page.drawText(l, { x: 50, y: 740 - j * 14, size: 11, font }));
  }
  const f = path.join(dir, name);
  await fs.writeFile(f, await doc.save());
  return f;
}

async function photo(name, w = 3000, h = 2000) {
  // Noisy gradient so JPEG has something to chew on, like a real photo.
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = ((i * 7) % 256) ^ ((Math.random() * 40) | 0);
  const f = path.join(dir, name);
  await sharp(raw, { raw: { width: w, height: h, channels: 3 } })
    .withExif({ IFD0: { Make: 'TestCam', Model: 'Secret-Serial-123' } })
    .jpeg({ quality: 98 })
    .toFile(f);
  return f;
}

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'docsafe-test-'));
});

test('parseRanges', () => {
  assert.deepEqual(parseRanges('1-3, 5, 8-', 9).map((r) => r.pages), [[0, 1, 2], [4], [7, 8]]);
  assert.throws(() => parseRanges('4-2', 9), /backwards/);
  assert.throws(() => parseRanges('12', 9), /outside/);
  assert.throws(() => parseRanges('abc', 9), /not a valid/);
});

test('merge PDFs and an image, in order', async () => {
  const a = await textPdf('a.pdf', 2);
  const b = await textPdf('b.pdf', 3);
  const img = await photo('pic.jpg', 800, 600);
  const [out] = await mergePdfs({ files: [a, img, b], outDir: dir });
  assert.equal(await pageCount(out), 6);
  // never overwrites
  const [out2] = await mergePdfs({ files: [a, b], outDir: dir });
  assert.notEqual(out, out2);
});

test('merge pages in a custom order with rotation', async () => {
  const a = await textPdf('pa.pdf', 2);
  const b = await textPdf('pb.pdf', 2);
  const img = await photo('pimg.jpg', 400, 300);
  const [out] = await mergePages({ outDir: dir, pages: [
    { file: b, page: 1 }, { file: a, page: 0, rotate: 90 }, { file: img, page: 0, rotate: 270 }, { file: b, page: 0 },
  ] });
  const doc = await PDFDocument.load(await fs.readFile(out));
  assert.equal(doc.getPageCount(), 4);
  assert.deepEqual(doc.getPages().map((p) => p.getRotation().angle), [0, 90, 270, 0]);
  await assert.rejects(mergePages({ outDir: dir, pages: [{ file: a, page: 5 }] }), /no page 6/);
});

test('split PDF every way', async () => {
  const f = await textPdf('ten.pdf', 10);
  const outDir = path.join(dir, 'split');
  assert.equal((await splitPdf({ file: f, outDir, mode: 'each' })).length, 10);
  const chunks = await splitPdf({ file: f, outDir, mode: 'every', every: 4 });
  assert.deepEqual(await Promise.all(chunks.map(pageCount)), [4, 4, 2]);
  const ranges = await splitPdf({ file: f, outDir, mode: 'ranges', ranges: '1-2, 9-' });
  assert.deepEqual(await Promise.all(ranges.map(pageCount)), [2, 2]);
  const [ex] = await splitPdf({ file: f, outDir, mode: 'extract', ranges: '1, 3, 5-6' });
  assert.equal(await pageCount(ex), 4);
});

test('compress a photo-heavy PDF', async () => {
  const big = await photo('big.jpg', 3000, 2000);
  const [pdf] = await imagesToPdf({ files: [big, big], outDir: dir, outName: 'photos' });
  const [res] = await compressPdf({ files: [pdf], outDir: dir, level: 'balanced' });
  assert.ok(res.after < res.before * 0.5, `expected big saving, got ${res.before} -> ${res.after}`);
  assert.equal(await pageCount(res.path), 2);
});

test('compress PDF to a target size, and black and white', async () => {
  const big = await photo('tgt.jpg', 3000, 2000);
  const [pdf] = await imagesToPdf({ files: [big, big, big], outDir: dir, outName: 'tgt' });
  const [res] = await compressPdf({ files: [pdf], outDir: dir, targetMB: 0.3 });
  assert.ok(res.after <= 0.3 * 1024 * 1024, `got ${res.after}`);
  assert.equal(await pageCount(res.path), 3);
  const [bw] = await compressPdf({ files: [pdf], outDir: dir, level: 'balanced', grayscale: true });
  const [color] = await compressPdf({ files: [pdf], outDir: dir, level: 'balanced' });
  assert.ok(bw.after < color.after);
});

test('compress PDF handles PNG images, opaque transparency and CMYK', async () => {
  const doc = await PDFDocument.create();
  const raw = Buffer.alloc(1500 * 1000 * 4);
  for (let i = 0; i < raw.length; i++) raw[i] = i % 4 === 3 ? 255 : ((i * 13) % 256) ^ ((Math.random() * 30) | 0);
  const png = await sharp(raw, { raw: { width: 1500, height: 1000, channels: 4 } }).png().toBuffer();
  const cmyk = await sharp(raw, { raw: { width: 1500, height: 1000, channels: 4 } }).removeAlpha().toColourspace('cmyk').jpeg({ quality: 95 }).toBuffer();
  for (const img of [await doc.embedPng(png), await doc.embedJpg(cmyk)]) doc.addPage([600, 400]).drawImage(img, { x: 0, y: 0, width: 600, height: 400 });
  const f = path.join(dir, 'mixed.pdf');
  await fs.writeFile(f, await doc.save());
  const [res] = await compressPdf({ files: [f], outDir: dir, level: 'balanced' });
  assert.ok(res.after < res.before * 0.3, `${res.before} -> ${res.after}`);
});

test('compress PDF scan style (flatten)', async () => {
  const f = await textPdf('flat.pdf', 2);
  const [res] = await compressPdf({ files: [f], outDir: dir, level: 'flatten' });
  assert.equal(await pageCount(res.path), 2);
});

test('compress photo to a target size', async () => {
  const f = await photo('tgtphoto.jpg', 4000, 3000);
  const [res] = await compressImages({ files: [f], outDir: dir, targetMB: 0.2 });
  assert.ok(res.after <= 0.2 * 1024 * 1024 && !res.missedTarget, `got ${res.after}`);
});

test('compress a text-only PDF never grows it', async () => {
  const f = await textPdf('text.pdf', 3);
  const [res] = await compressPdf({ files: [f], outDir: dir, level: 'strong' });
  assert.ok(res.after <= res.before);
});

test('compress photo: smaller, resized, metadata stripped', async () => {
  const f = await photo('cam.jpg');
  const [res] = await compressImages({ files: [f], outDir: dir, quality: 70, maxDim: 1600 });
  assert.ok(res.after < res.before / 3);
  const meta = await sharp(res.path).metadata();
  assert.equal(Math.max(meta.width, meta.height), 1600);
  assert.equal(meta.exif, undefined);
  const [webp] = await compressImages({ files: [f], outDir: dir, format: 'webp' });
  assert.match(webp.path, /\.webp$/);
});

test('PDF to Word keeps headings and text', async () => {
  const f = await textPdf('letter.pdf', 2, ['First line of a paragraph that wraps', 'onto a second line.', '', '', 'A new paragraph.']);
  const [docx] = await pdfToWord({ files: [f], outDir: dir });
  const { value } = await mammoth.convertToHtml({ path: docx });
  assert.match(value, /<h\d>Heading on page 1<\/h\d>/);
  assert.match(value, /First line of a paragraph that wraps onto a second line\./);
  assert.match(value, /<p>A new paragraph\.<\/p>/);
});

test('PDF to Word refuses scanned PDFs clearly', async () => {
  const img = await photo('scan.jpg', 600, 800);
  const [pdf] = await imagesToPdf({ files: [img], outDir: dir, outName: 'scan' });
  await assert.rejects(pdfToWord({ files: [pdf], outDir: dir }), /no selectable text/);
});

test('Word to PDF (built-in engine, HTML printer injected)', async () => {
  const d = new Document({ sections: [{ children: [new Paragraph({ text: 'Title', heading: HeadingLevel.HEADING_1 }), new Paragraph({ children: [new TextRun('Body text')] })] }] });
  const f = path.join(dir, 'doc.docx');
  await fs.writeFile(f, await Packer.toBuffer(d));
  let seen = '';
  const [out] = await wordToPdf({
    files: [f], outDir: dir, engine: 'builtin',
    htmlToPdf: async (html) => { seen = html; const p = await PDFDocument.create(); p.addPage(); return p.save(); },
  });
  assert.match(seen, /<h1>Title<\/h1>/);
  assert.match(out, /doc\.pdf$/);
});

test('textItemsToParagraphs joins hyphenated lines', () => {
  const it = (str, y) => ({ str, transform: [11, 0, 0, 11, 50, y], width: str.length * 5, fontName: 'f' });
  const paras = textItemsToParagraphs([it('An exam-', 700), it('ple line.', 686)]);
  assert.deepEqual(paras.map((p) => p.text), ['An example line.']);
});
