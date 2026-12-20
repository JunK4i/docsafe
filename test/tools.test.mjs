import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { PDFDocument, StandardFonts, rgb, degrees as degreesOf } from 'pdf-lib';
import JSZip from 'jszip';
import { Document, Packer, Paragraph, HeadingLevel, TextRun } from 'docx';
import mammoth from 'mammoth';
import { mergePdfs, mergePages, splitPdf, compressPdf, imagesToPdf } from '../src/main/tools/pdf.mjs';
import { compressImages } from '../src/main/tools/image.mjs';
import { wordToPdf } from '../src/main/tools/convert.mjs';
import { pdfToWord, pdfToDocxBytes, startPdfToWord, textItemsToParagraphs, wordFontName } from '../src/main/tools/pdf-to-word.mjs';
import { parseRanges, readImage } from '../src/main/tools/util.mjs';
import { protectPdf, unlockPdf, protectPdfBytes, unlockPdfBytes, isEncrypted } from '../src/main/tools/protect.mjs';
import { signPdf, signPdfBytes } from '../src/main/tools/sign.mjs';
import { segmentPerson } from '../src/main/tools/segment.mjs';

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

// An HEVC-compressed HEIC, as iPhones save photos: 120x80, red on the left, green at the bottom.
const HEIC = path.join(import.meta.dirname, 'fixtures', 'iphone.heic');

test('iPhone HEIC photos are decoded on every platform', async () => {
  const img = sharp(await readImage(HEIC));
  const meta = await img.metadata();
  assert.deepEqual([meta.format, meta.width, meta.height, meta.hasAlpha], ['png', 120, 80, false]);
  const { data } = await img.raw().toBuffer({ resolveWithObject: true });
  const px = (x, y) => [...data.subarray((y * 120 + x) * 3, (y * 120 + x) * 3 + 3)];
  assert.ok(px(10, 10)[0] > 180 && px(110, 10)[0] < 80, 'left half is red');
  assert.ok(px(10, 70)[1] > 160 && px(10, 10)[1] < 90, 'bottom half is green');
});

test('iPhone HEIC photos: compress to JPEG, and into a PDF', async () => {
  const heic = path.join(dir, 'IMG_0001.HEIC');
  await fs.copyFile(HEIC, heic);
  const [kept] = await compressImages({ files: [heic], outDir: dir });
  assert.match(kept.path, /\.jpg$/);
  assert.equal((await sharp(kept.path).metadata()).width, 120);
  const [target] = await compressImages({ files: [heic], outDir: dir, targetMB: 0.5 });
  assert.match(target.path, /\.jpg$/);
  const [pdf] = await imagesToPdf({ files: [heic], outDir: dir });
  assert.equal(await pageCount(pdf), 1);
  const [merged] = await mergePdfs({ files: [heic, await textPdf('afterheic.pdf', 1)], outDir: dir });
  assert.equal(await pageCount(merged), 2);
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
  assert.match(value, /<h\d>(<strong>)?Heading on page 1(<\/strong>)?<\/h\d>/);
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

// ---------- PDF to Word: styles, lists, tables, pictures, OCR ----------

async function docxXml(bytes) {
  return (await JSZip.loadAsync(bytes)).file('word/document.xml').async('string');
}
async function docxHtml(bytes) {
  return (await mammoth.convertToHtml({ buffer: Buffer.from(bytes) })).value;
}

test('wordFontName maps PDF font names to Word fonts', () => {
  assert.equal(wordFontName('ABCDEF+TimesNewRomanPS-BoldMT'), 'Times New Roman');
  assert.equal(wordFontName('Helvetica-Oblique'), 'Arial');
  assert.equal(wordFontName('BAAAAA+ArialMT'), 'Arial');
  assert.equal(wordFontName('Calibri,Bold'), 'Calibri');
  assert.equal(wordFontName('XYZABC+BookAntiqua-Italic'), 'Book Antiqua');
  assert.equal(wordFontName('SomeNewFont-Regular'), 'Some New Font');
});

test('PDF to Word keeps fonts, colours, bold, italic and lists', async () => {
  const doc = await PDFDocument.create();
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const times = await doc.embedFont(StandardFonts.TimesRomanItalic);
  const page = doc.addPage([595, 842]);
  page.drawText('Styled Title', { x: 50, y: 780, size: 24, font: bold, color: rgb(0.1, 0.2, 0.6) });
  page.drawText('Plain start,', { x: 50, y: 740, size: 11, font: helv });
  page.drawText('red words', { x: 112, y: 740, size: 11, font: helv, color: rgb(0.8, 0, 0) });
  page.drawText('and italic.', { x: 165, y: 740, size: 11, font: times });
  page.drawText('\u2022 First bullet', { x: 60, y: 710, size: 11, font: helv });
  page.drawText('\u2022 Second bullet', { x: 60, y: 696, size: 11, font: helv });
  page.drawText('1. First step', { x: 60, y: 670, size: 11, font: helv });
  page.drawText('2. Second step', { x: 60, y: 656, size: 11, font: helv });
  const bytes = await pdfToDocxBytes(await doc.save());
  const xml = await docxXml(bytes);
  const html = await docxHtml(bytes);
  assert.match(xml, /w:color w:val="1A3399"\/>/i, 'title colour');
  assert.match(xml, /w:color w:val="CC0000"\/>(?:(?!<\/w:r>).)*red words/, 'red run');
  assert.match(xml, /Times New Roman(?:(?!<\/w:r>).)*<w:i\/>(?:(?!<\/w:r>).)*and italic/, 'italic Times run');
  assert.match(xml, /w:ascii="Arial"/);
  assert.match(html, /<h1><strong>Styled Title<\/strong><\/h1>/);
  assert.match(html, /<ul><li>First bullet<\/li><li>Second bullet<\/li><\/ul>/);
  assert.match(html, /<ol><li>First step<\/li><li>Second step<\/li><\/ol>/);
});

test('PDF to Word turns a ruled grid into a table', async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText('Before the table.', { x: 50, y: 780, size: 11, font });
  const xs = [50, 200, 350], ys = [760, 735, 710];
  for (const y of ys) page.drawLine({ start: { x: xs[0], y }, end: { x: xs[2], y }, thickness: 0.75 });
  for (const x of xs) page.drawLine({ start: { x, y: ys[0] }, end: { x, y: ys[2] }, thickness: 0.75 });
  [['Name', 'Amount'], ['Rent', '1,000']].forEach((row, r) => row.forEach((t, c) => page.drawText(t, { x: xs[c] + 5, y: ys[r] - 17, size: 11, font })));
  page.drawText('After the table.', { x: 50, y: 680, size: 11, font });
  const html = await docxHtml(await pdfToDocxBytes(await doc.save()));
  assert.match(html, /<p>Before the table\.<\/p><table><tr><td><p>Name<\/p><\/td><td><p>Amount<\/p><\/td><\/tr><tr><td><p>Rent<\/p><\/td><td><p>1,000<\/p><\/td><\/tr><\/table>(<p><\/p>)?<p>After the table\.<\/p>/);
});

test('PDF to Word puts photos and diagrams in as pictures', async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText('A photo:', { x: 50, y: 780, size: 11, font });
  const jpg = await doc.embedJpg(await fs.readFile(await photo('wpic.jpg', 300, 200)));
  page.drawImage(jpg, { x: 50, y: 620, width: 150, height: 100 });
  page.drawText('A diagram:', { x: 50, y: 590, size: 11, font });
  page.drawCircle({ x: 100, y: 520, size: 30, borderWidth: 1, borderColor: rgb(0, 0, 0), color: rgb(0.8, 0.8, 1) });
  page.drawLine({ start: { x: 130, y: 520 }, end: { x: 200, y: 520 }, thickness: 1 });
  page.drawEllipse({ x: 240, y: 520, xScale: 40, yScale: 20, borderWidth: 1, borderColor: rgb(0, 0, 0) });
  page.drawText('Label', { x: 225, y: 516, size: 10, font });
  page.drawText('The end.', { x: 50, y: 450, size: 11, font });
  const bytes = await doc.save();
  const job = await startPdfToWord(bytes);
  assert.deepEqual(job.needs.map((n) => n.index), [0]);
  assert.equal(job.pages[0].regions.length, 2);
  // Stand-in for the page rendering the app makes with pdf.js.
  const raster = await sharp({ create: { width: 1653, height: 2339, channels: 3, background: '#ddeeff' } }).png().toBuffer();
  const out = await pdfToDocxBytes(bytes, { rasters: new Map([[0, raster]]) });
  const html = await docxHtml(out);
  assert.equal((html.match(/<img /g) ?? []).length, 2);
  assert.doesNotMatch(html, /Label/, 'diagram labels go into the picture');
  assert.match(html, /<p>A photo:<\/p><p><img[^>]+><\/p><p>A diagram:<\/p><p><img[^>]+><\/p><p>The end\.<\/p>/);
});

test('PDF to Word reads scanned pages with OCR', async () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1240" height="1754"><rect width="100%" height="100%" fill="#fff"/>
    <text x="150" y="200" font-family="Arial" font-size="64" font-weight="bold">Tenancy Notice</text>
    <text x="150" y="320" font-family="Arial" font-size="34">Please return all keys to the agent.</text></svg>`;
  const scan = path.join(dir, 'ocr-scan.png');
  await sharp(Buffer.from(svg)).png().toFile(scan);
  const [pdf] = await imagesToPdf({ files: [scan], outDir: dir, outName: 'ocr-scan', pageSize: 'image' });
  const bytes = await fs.readFile(pdf);
  const out = await pdfToDocxBytes(bytes, { rasters: new Map([[0, await fs.readFile(scan)]]) });
  const html = await docxHtml(out);
  assert.match(html, /<h1>Tenancy Notice<\/h1>/);
  assert.match(html, /<p>Please return all keys to the agent\.<\/p>/);
});

test('add a password, then remove it', async () => {
  const f = await textPdf('secret.pdf', 2);
  const [locked] = await protectPdf({ files: [f], outDir: dir, password: 'p@ss -word' });
  const bytes = await fs.readFile(locked);
  assert.ok(await isEncrypted(bytes));
  await assert.rejects(PDFDocument.load(bytes), /encrypted/i);
  await assert.rejects(unlockPdf({ files: [locked], outDir: dir, password: 'wrong' }), /not right/);
  await assert.rejects(unlockPdf({ files: [locked], outDir: dir, password: '' }), /needs a password/);
  await assert.rejects(protectPdfBytes(bytes, { password: 'again' }), /already has a password/);
  const [open] = await unlockPdf({ files: [locked], outDir: dir, password: 'p@ss -word' });
  assert.equal(await pageCount(open), 2);
  assert.ok(!(await isEncrypted(await fs.readFile(open))));
  await assert.rejects(unlockPdfBytes(await fs.readFile(f), { password: 'x' }), /no password/);
  await assert.rejects(protectPdfBytes(await fs.readFile(f), { password: '' }), /Enter a password/);
  assert.equal(process.exitCode, undefined, 'qpdf must not change the exit code');
});

test('password with restrictions; the permissions password also unlocks it', async () => {
  const src = await fs.readFile(await textPdf('restrict.pdf', 1));
  const locked = await protectPdfBytes(src, { password: 'open', ownerPassword: 'boss', allowPrint: false, allowCopy: false, allowEdit: true });
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(locked), password: 'open', isEvalSupported: false, verbosity: 0 });
  const perms = await (await task.promise).getPermissions();
  await task.destroy();
  const allowed = new Set(perms);
  assert.ok(!allowed.has(pdfjs.PermissionFlag.PRINT) && !allowed.has(pdfjs.PermissionFlag.COPY), `permissions ${[...allowed]}`);
  assert.ok(allowed.has(pdfjs.PermissionFlag.MODIFY_CONTENTS));
  const open = await unlockPdfBytes(locked, { password: 'boss' });
  assert.equal((await PDFDocument.load(open)).getPageCount(), 1);
});

/** Render page 1 with pdf.js and return the bounding box of dark pixels as fractions of the page. */
async function inkBox(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0 });
  const pdf = await task.promise;
  try {
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 0.5 });
    const { canvas, context } = pdf.canvasFactory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, canvas, viewport }).promise;
    const { data, info } = await sharp(canvas.toBuffer('image/png')).greyscale().raw().toBuffer({ resolveWithObject: true });
    let x0 = Infinity; let y0 = Infinity; let x1 = -1; let y1 = -1;
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
      if (data[y * info.width + x] < 100) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    }
    return { x: x0 / info.width, y: y0 / info.height, w: (x1 - x0 + 1) / info.width, h: (y1 - y0 + 1) / info.height, aspect: (x1 - x0 + 1) / (y1 - y0 + 1) };
  } finally {
    await task.destroy();
  }
}

test('sign PDF places the signature where it was put on screen, on rotated pages too', async () => {
  // A solid 4:1 "signature" so its position and shape are easy to find.
  const image = await sharp({ create: { width: 400, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } } }).png().toBuffer();
  for (const rotation of [0, 90, 180, 270]) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    page.setRotation(degreesOf(rotation));
    const bytes = await doc.save();
    const signed = await signPdfBytes(bytes, { image, placements: [{ page: 0, x: 0.1, y: 0.2, w: 0.4 }] });
    const box = await inkBox(signed);
    const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.02, `rotation ${rotation}: ${what} ${a.toFixed(3)} vs ${b}`);
    near(box.x, 0.1, 'left');
    near(box.y, 0.2, 'top');
    near(box.w, 0.4, 'width');
    assert.ok(Math.abs(box.aspect - 4) < 0.15, `rotation ${rotation}: shape ${box.aspect}`);
  }
  const f = await textPdf('tosign.pdf', 3);
  const [out] = await signPdf({ file: f, outDir: dir, image, placements: [{ page: 0, x: 0.5, y: 0.8, w: 0.3 }, { page: 2, x: 0.5, y: 0.8, w: 0.3 }] });
  assert.match(out, /tosign-signed\.pdf$/);
  assert.equal(await pageCount(out), 3);
  await assert.rejects(signPdf({ file: f, outDir: dir, image, placements: [{ page: 5, x: 0, y: 0, w: 0.2 }] }), /no page 6/);
  await assert.rejects(signPdf({ file: f, outDir: dir, image, placements: [] }), /at least one page/);
});

test('passport background: the bundled model separates a person from the background', async () => {
  // A simple synthetic portrait: skin-toned head and dark shoulders on a green backdrop.
  const W = 400; const H = 500;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <rect width="100%" height="100%" fill="#3d8a3d"/>
    <ellipse cx="200" cy="420" rx="170" ry="140" fill="#1f2a44"/>
    <rect x="170" y="250" width="60" height="70" fill="#d9a77f"/>
    <ellipse cx="200" cy="190" rx="85" ry="110" fill="#e0b08a"/>
    <ellipse cx="200" cy="110" rx="90" ry="50" fill="#2b1d14"/>
    <circle cx="170" cy="190" r="8" fill="#222"/><circle cx="230" cy="190" r="8" fill="#222"/>
    <rect x="175" y="245" width="50" height="8" rx="4" fill="#a0524a"/>
  </svg>`;
  const jpeg = await sharp(Buffer.from(svg)).jpeg().toBuffer();
  const { width, height, alpha } = await segmentPerson(jpeg);
  assert.equal(width, W);
  assert.equal(height, H);
  const a = await sharp(Buffer.from(alpha)).extractChannel(0).raw().toBuffer();
  assert.equal(a.length, W * H);
  const at = (x, y) => a[y * W + x];
  assert.ok(at(200, 200) > 128, `face should be kept (${at(200, 200)})`);
  assert.ok(at(15, 15) < 128 && at(385, 15) < 128, `corners should be background (${at(15, 15)}, ${at(385, 15)})`);
});
