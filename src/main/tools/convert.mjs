import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import mammoth from 'mammoth';
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from 'docx';
import { stem, writeUnique } from './util.mjs';

// ---------- LibreOffice (optional, used when installed for best fidelity) ----------

export function findLibreOffice() {
  const candidates = [];
  if (process.platform === 'win32') {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], 'C:\\Program Files', 'C:\\Program Files (x86)']) {
      if (base) candidates.push(path.join(base, 'LibreOffice', 'program', 'soffice.exe'));
    }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/LibreOffice.app/Contents/MacOS/soffice');
  } else {
    candidates.push('/usr/bin/soffice', '/usr/local/bin/soffice', '/usr/bin/libreoffice', '/snap/bin/libreoffice');
  }
  return candidates.find((c) => existsSync(c)) ?? null;
}

function run(cmd, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${err.message}\n${stderr}`));
      else resolve(stdout);
    });
  });
}

/** Convert with a headless LibreOffice using a throwaway profile, so an open LibreOffice window doesn't interfere. */
async function libreOfficeConvert(soffice, file, targetExt, filter) {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'docsafe-'));
  try {
    const profile = pathToFileURL(path.join(work, 'profile')).href;
    await run(
      soffice,
      [`-env:UserInstallation=${profile}`, '--headless', '--norestore', '--nolockcheck', '--convert-to', filter ? `${targetExt}:${filter}` : targetExt, '--outdir', work, file],
      180000,
    );
    const produced = path.join(work, `${stem(file)}.${targetExt}`);
    return await fs.readFile(produced);
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}

// ---------- Word (and other office files) -> PDF ----------

const HTML_STYLE = `
  @page { size: A4; margin: 22mm 20mm; }
  body { font-family: Calibri, "Segoe UI", Arial, sans-serif; font-size: 11pt; line-height: 1.4; color: #000; }
  h1 { font-size: 20pt; } h2 { font-size: 16pt; } h3 { font-size: 13pt; }
  table { border-collapse: collapse; margin: 8pt 0; } td, th { border: 1px solid #999; padding: 3pt 6pt; vertical-align: top; }
  img { max-width: 100%; height: auto; }
  p { margin: 0 0 8pt; }
`;

/**
 * htmlToPdf(html) is injected by the Electron main process (it prints in a hidden,
 * offline window). Keeping it injectable lets the converter be tested without Electron.
 */
export async function wordToPdf({ files, outDir, engine = 'auto', htmlToPdf }) {
  const soffice = engine === 'builtin' ? null : findLibreOffice();
  const results = [];
  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    let bytes;
    if (soffice) {
      bytes = await libreOfficeConvert(soffice, file, 'pdf');
    } else {
      if (ext !== '.docx') {
        throw new Error(`${path.basename(file)}: only .docx can be converted without LibreOffice. Install LibreOffice (free) to convert ${ext} files.`);
      }
      const { value: body } = await mammoth.convertToHtml({ path: file });
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${HTML_STYLE}</style></head><body>${body}</body></html>`;
      bytes = await htmlToPdf(html);
    }
    results.push(await writeUnique(outDir, stem(file), '.pdf', bytes));
  }
  return results;
}

// ---------- PDF -> Word ----------

let pdfjsPromise;
function pdfjs() {
  pdfjsPromise ??= import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjsPromise;
}

function median(nums) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** Group pdf.js text items into lines, then lines into paragraphs. */
export function textItemsToParagraphs(items, styles = {}) {
  const pieces = items
    .filter((it) => typeof it.str === 'string' && it.str.length > 0)
    .map((it) => ({
      str: it.str,
      x: it.transform[4],
      y: it.transform[5],
      size: Math.hypot(it.transform[2], it.transform[3]) || it.height || 10,
      width: it.width,
      bold: /bold|black|heavy/i.test(`${it.fontName} ${styles[it.fontName]?.fontFamily ?? ''}`),
    }));
  if (!pieces.length) return [];

  // Lines: items whose baselines are within ~40% of the font size share a line.
  pieces.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const p of pieces) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line.y - p.y) <= Math.max(2, p.size * 0.4)) line.items.push(p);
    else lines.push({ y: p.y, items: [p] });
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    let text = '';
    let lastEnd = null;
    for (const it of line.items) {
      if (lastEnd !== null && it.x - lastEnd > it.size * 0.2 && !text.endsWith(' ') && !it.str.startsWith(' ')) text += ' ';
      text += it.str;
      lastEnd = it.x + it.width;
    }
    line.text = text.replace(/\s+/g, ' ').trim();
    line.size = median(line.items.map((i) => i.size));
    line.bold = line.items.every((i) => i.bold || !i.str.trim());
    line.x = line.items[0].x;
    const last = line.items[line.items.length - 1];
    line.right = last.x + last.width;
  }
  const textLines = lines.filter((l) => l.text);
  const bodySize = median(textLines.map((l) => l.size)) || 11;
  // Normal line spacing = a low percentile of the gaps between consecutive body-size lines,
  // so blank lines between paragraphs don't skew it.
  const gaps = [];
  for (let i = 1; i < textLines.length; i++) {
    const a = textLines[i - 1];
    const b = textLines[i];
    if (Math.abs(a.size - b.size) <= bodySize * 0.15 && a.y - b.y > 0) gaps.push(a.y - b.y);
  }
  gaps.sort((a, b) => a - b);
  const normalGap = gaps.length ? gaps[Math.floor(gaps.length * 0.25)] : bodySize * 1.2;

  // Typical right margin: lines that end well before it usually end a paragraph.
  const rightEdge = median(textLines.filter((l) => l.size <= bodySize * 1.15).map((l) => l.right).sort((a, b) => b - a).slice(0, Math.max(3, Math.ceil(textLines.length / 3))));

  const paragraphs = [];
  let current = null;
  for (let i = 0; i < textLines.length; i++) {
    const line = textLines[i];
    const prev = textLines[i - 1];
    const heading = line.size >= bodySize * 1.25;
    const gap = prev ? prev.y - line.y : Infinity;
    const startsNew =
      !current ||
      heading !== current.heading ||
      Math.abs(line.size - current.size) > bodySize * 0.15 ||
      gap > normalGap * 1.45 ||
      (prev && /[.!?:;"”)]$/.test(prev.text) && rightEdge - prev.right > bodySize * 4) ||
      /^([•\-–▪●]|\d+[.)])\s/.test(line.text);
    if (startsNew) {
      current = { text: line.text, size: line.size, heading, bold: line.bold };
      paragraphs.push(current);
    } else {
      current.text = current.text.endsWith('-') ? current.text.slice(0, -1) + line.text : `${current.text} ${line.text}`;
      current.bold = current.bold && line.bold;
    }
  }
  return paragraphs.map((p) => ({ ...p, level: p.heading ? (p.size >= bodySize * 1.7 ? 1 : p.size >= bodySize * 1.4 ? 2 : 3) : 0 }));
}

export async function pdfToDocxBytes(bytes) {
  const { getDocument } = await pdfjs();
  const task = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  const pdf = await task.promise;
  const children = [];
  let textFound = false;
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const paras = textItemsToParagraphs(content.items, content.styles);
      if (paras.length) textFound = true;
      paras.forEach((p, idx) => {
        const pageBreakBefore = n > 1 && idx === 0;
        const runs = [new TextRun({ text: p.text, bold: p.bold && p.level === 0 })];
        const heading = { 1: HeadingLevel.HEADING_1, 2: HeadingLevel.HEADING_2, 3: HeadingLevel.HEADING_3 }[p.level];
        children.push(new Paragraph({ children: runs, ...(heading ? { heading } : {}), pageBreakBefore, spacing: { after: 120 } }));
      });
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  if (!textFound) {
    throw new Error('This PDF has no selectable text (it is probably a scan), so there is nothing to put in a Word file.');
  }
  const doc = new Document({ styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } }, sections: [{ children }] });
  return Packer.toBuffer(doc);
}

export async function pdfToWord({ files, outDir }) {
  const results = [];
  for (const file of files) {
    const bytes = await pdfToDocxBytes(await fs.readFile(file));
    results.push(await writeUnique(outDir, stem(file), '.docx', bytes));
  }
  return results;
}
