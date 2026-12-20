import fs from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import mammoth from 'mammoth';
import { stem, writeUnique } from './util.mjs';

// ---------- LibreOffice (optional, used when installed for best fidelity) ----------

export function findLibreOffice() {
  const candidates = [];
  if (process.platform === 'win32') {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], 'C:\\Program Files', 'C:\\Program Files (x86)']) {
      if (base) candidates.push(path.join(base, 'LibreOffice', 'program', 'soffice.exe'));
    }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/LibreOffice.app/Contents/MacOS/soffice', path.join(os.homedir(), 'Applications/LibreOffice.app/Contents/MacOS/soffice'));
  } else {
    candidates.push(
      '/usr/bin/soffice', '/usr/local/bin/soffice', '/usr/bin/libreoffice', '/usr/lib/libreoffice/program/soffice',
      '/snap/bin/libreoffice', '/var/lib/flatpak/exports/bin/org.libreoffice.LibreOffice',
      path.join(os.homedir(), '.local/share/flatpak/exports/bin/org.libreoffice.LibreOffice'),
    );
    // The official .deb/.rpm packages from libreoffice.org install to /opt/libreoffice<version>.
    try {
      for (const d of readdirSync('/opt').filter((n) => n.startsWith('libreoffice')).sort().reverse()) {
        candidates.push(path.join('/opt', d, 'program', 'soffice'));
      }
    } catch { /* no /opt */ }
  }
  // Apps started from a Linux desktop or the macOS Dock don't see the shell's PATH, so check it last.
  if (process.platform !== 'win32') {
    for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
      candidates.push(path.join(dir, 'soffice'), path.join(dir, 'libreoffice'));
    }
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
