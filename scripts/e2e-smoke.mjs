// Drives a running app over the Chrome DevTools Protocol and exercises every tool end to end.
// Start the app first:  electron . --remote-debugging-port=9333
// Then:                 node scripts/e2e-smoke.mjs <workdir>
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { Document, Packer, Paragraph, HeadingLevel, TextRun, Table, TableRow, TableCell } from 'docx';

const work = path.resolve(process.argv[2] ?? 'e2e-out');
await fs.mkdir(work, { recursive: true });

// ---- fixtures ----
async function textPdf(name, pages) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(`Page ${i + 1}`, { x: 50, y: 780, size: 24, font });
    p.drawText('Confidential document text that should never be uploaded.', { x: 50, y: 740, size: 11, font });
  }
  const f = path.join(work, name);
  await fs.writeFile(f, await doc.save());
  return f;
}
const raw = Buffer.alloc(2400 * 1600 * 3);
for (let i = 0; i < raw.length; i++) raw[i] = ((i * 7) % 256) ^ ((Math.random() * 40) | 0);
const photo = path.join(work, 'photo.jpg');
await sharp(raw, { raw: { width: 2400, height: 1600, channels: 3 } }).jpeg({ quality: 97 }).toFile(photo);
const a = await textPdf('a.pdf', 2);
const b = await textPdf('b.pdf', 3);
const photoPdfDoc = await PDFDocument.create();
const jpg = await photoPdfDoc.embedJpg(await fs.readFile(photo));
photoPdfDoc.addPage([600, 400]).drawImage(jpg, { x: 0, y: 0, width: 600, height: 400 });
const photoPdf = path.join(work, 'photo.pdf');
await fs.writeFile(photoPdf, await photoPdfDoc.save());
const docx = path.join(work, 'letter.docx');
await fs.writeFile(docx, await Packer.toBuffer(new Document({ sections: [{ children: [
  new Paragraph({ text: 'Rental Agreement', heading: HeadingLevel.HEADING_1 }),
  new Paragraph({ children: [new TextRun({ text: 'Bold intro. ', bold: true }), new TextRun('Normal body text.')] }),
  new Table({ rows: [new TableRow({ children: [new TableCell({ children: [new Paragraph('Rent')] }), new TableCell({ children: [new Paragraph('$1,000')] })] })] }),
] }] })));

const face = path.join(work, 'selfie.png');
await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600">
  <rect width="1200" height="1600" fill="#dfe6ee"/><ellipse cx="600" cy="640" rx="230" ry="300" fill="#e0b48f"/>
  <ellipse cx="600" cy="400" rx="250" ry="140" fill="#3b2a20"/><circle cx="520" cy="610" r="22" fill="#222"/><circle cx="680" cy="610" r="22" fill="#222"/>
  <path d="M530 790 Q600 830 670 790" stroke="#933" stroke-width="12" fill="none"/><rect x="330" y="980" width="540" height="620" rx="120" fill="#335"/></svg>`)).png().toFile(face);

// ---- CDP ----
const targets = await (await fetch('http://127.0.0.1:9333/json')).json();
const page = targets.find((t) => t.type === 'page' && t.url.endsWith('index.html'));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? JSON.stringify(r.result.exceptionDetails));
  return r.result.result.value;
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  await fs.writeFile(path.join(work, `${name}.png`), Buffer.from(r.result.data, 'base64'));
}
const J = JSON.stringify;
const out = path.join(work, 'out');
const report = [];
async function check(name, fn) {
  try { const v = await fn(); report.push(`PASS ${name}: ${J(v)}`); } catch (e) { report.push(`FAIL ${name}: ${e.message}`); }
}

await check('merge', () => evaluate(`api.run('merge', { files: ${J([a, photo, b])}, outDir: ${J(out)} })`));
await check('split', () => evaluate(`api.run('split', { file: ${J(b)}, outDir: ${J(out)}, mode: 'ranges', ranges: '1, 2-3' })`));
await check('compressPdf', () => evaluate(`api.run('compressPdf', { files: ${J([photoPdf])}, outDir: ${J(out)}, level: 'balanced' })`));
await check('compressImage', () => evaluate(`api.run('compressImage', { files: ${J([photo])}, outDir: ${J(out)}, quality: 70, maxDim: 1600, format: 'keep' })`));
await check('imagesToPdf', () => evaluate(`api.run('imagesToPdf', { files: ${J([photo, photo])}, outDir: ${J(out)}, pageSize: 'a4' })`));
await check('pdfToWord', () => evaluate(`api.run('pdfToWord', { files: ${J([a])}, outDir: ${J(out)} })`));
await check('wordToPdf builtin (printToPDF)', () => evaluate(`api.run('wordToPdf', { files: ${J([docx])}, outDir: ${J(out)}, engine: 'builtin' })`));
await check('wordToPdf auto (LibreOffice if present)', () => evaluate(`api.run('wordToPdf', { files: ${J([docx])}, outDir: ${J(out)}, engine: 'auto' })`));
await check('pdfToImages (renderer pdf.js)', () => evaluate(`(async () => {
  const { renderPages } = await import('./pdf-render.js');
  const pages = await renderPages(await api.readFile(${J(b)}), { dpi: 100 });
  return api.saveImages({ outDir: ${J(out)}, base: 'b', images: pages.map((p, i) => ({ name: 'page-' + (i + 1), ext: '.png', data: p.bytes })) });
})()`));
await check('flatten compression', () => evaluate(`(async () => {
  const { renderPages } = await import('./pdf-render.js');
  const pages = await renderPages(await api.readFile(${J(photoPdf)}), { dpi: 110, type: 'image/jpeg', quality: 0.6 });
  return api.saveFlattenedPdf({ outDir: ${J(out)}, source: ${J(photoPdf)}, pages: pages.map((p) => ({ jpeg: p.bytes, widthPt: p.widthPt, heightPt: p.heightPt })) });
})()`));
await check('network is blocked', () => evaluate(`fetch('https://example.com').then(() => 'NOT BLOCKED', (e) => 'blocked: ' + e.message)`));

// Screenshots of a few screens, with files loaded through the same function the picker uses.
for (const [tool, files] of [['merge', [a, photo, b]], ['compressImage', [photo]], ['wordToPdf', [docx]], ['split', [b]]]) {
  await evaluate(`(async () => { __lfh.selectTool(${J(tool)}); await __lfh.addPaths(${J(files)}); })()`);
  await new Promise((r) => setTimeout(r, 300));
  await shot(`screen-${tool}`);
}
await evaluate(`document.getElementById('run').click()`);
await new Promise((r) => setTimeout(r, 2500));
await shot('screen-split-done');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await check('combine: arrange pages, preview, save', async () => {
  await evaluate(`(async () => { __lfh.selectTool('merge'); await __lfh.addPaths(${J([a, photo, b])}); })()`);
  for (let i = 0; i < 50 && (await evaluate('__lfh.arranger?.pages.length ?? 0')) < 6; i++) await sleep(100);
  await sleep(800);
  await evaluate('__lfh.arranger.move(5, 0)'); // last page of b to the front
  await evaluate(`document.querySelectorAll('.page-card')[2].querySelector('[title="Rotate right"]').click()`);
  await shot('screen-arrange');
  await evaluate('__lfh.preview()');
  await sleep(2500);
  await shot('screen-arrange-preview');
  const order = await evaluate('__lfh.arranger.pages.map((p) => p.file.split("/").pop() + ":" + (p.page + 1) + (p.rotate ? "r" + p.rotate : ""))');
  await evaluate(`[...document.querySelectorAll('.preview-head button')].find((b) => b.textContent.startsWith('Save')).click()`);
  await sleep(2000);
  const saved = await evaluate(`[...document.querySelectorAll('#results .name')].map((n) => n.textContent)`);
  return { order, saved };
});
await check('split: preview parts', async () => {
  await evaluate(`(async () => { __lfh.selectTool('split'); await __lfh.addPaths(${J([b])}); })()`);
  await evaluate('__lfh.preview()');
  await sleep(2000);
  const st = await evaluate(`[document.getElementById('status').textContent, document.querySelectorAll('.preview-item').length, document.querySelectorAll('.preview-overlay').length, document.getElementById('tool-title').textContent]`);
  if (st[1] < 2) throw new Error(`preview did not open: ${J(st)}`);
  await evaluate(`document.querySelectorAll('.preview-item')[1].click()`);
  await sleep(1200);
  await shot('screen-split-preview');
  const items = await evaluate(`[...document.querySelectorAll('.preview-item .n')].map((n) => n.textContent)`);
  const canvases = await evaluate(`document.querySelectorAll('.preview-page canvas').length`);
  await evaluate(`[...document.querySelectorAll('.preview-head button')].find((b) => b.textContent.startsWith('Back')).click()`);
  return { items, canvasesShown: canvases };
});
await check('passport photo + 4x6 sheet', async () => {
  await evaluate(`(async () => { __lfh.selectTool('passport'); await __lfh.addPaths(${J([face])}); })()`);
  for (let i = 0; i < 40 && !(await evaluate('Boolean(document.querySelector(".passport-canvas"))')); i++) await new Promise((r) => setTimeout(r, 100));
  await shot('screen-passport');
  await evaluate(`document.getElementById('run').click()`);
  await new Promise((r) => setTimeout(r, 3000));
  await shot('screen-passport-done');
  const files = (await fs.readdir(work)).filter((f) => f.startsWith('selfie-'));
  const metas = await Promise.all(files.map(async (f) => { const m = await sharp(path.join(work, f)).metadata(); const st = await fs.stat(path.join(work, f)); return `${f} ${m.width}x${m.height} ${m.density ?? '-'}dpi ${Math.round(st.size / 1024)}KB`; }));
  if (!files.some((f) => f.includes('sg-online-400x514'))) throw new Error(`no Singapore online file: ${J(metas)}`);
  // United States: square 1200 px, must be 240 KB or less.
  await evaluate(`(() => { const s = document.getElementById('opt-preset'); s.value = 'us'; s.dispatchEvent(new Event('change')); })()`);
  await sleep(300);
  await shot('screen-passport-us');
  await evaluate(`document.getElementById('run').click()`);
  await sleep(3000);
  const us = (await fs.readdir(work)).find((f) => f.includes('us-online-1200x1200'));
  const usSize = (await fs.stat(path.join(work, us))).size;
  if (usSize > 240 * 1024) throw new Error(`US file too big: ${usSize}`);
  metas.push(`${us} ${Math.round(usSize / 1024)}KB`);
  return metas;
});
console.log(report.join('\n'));
ws.close();
