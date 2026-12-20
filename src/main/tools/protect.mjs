// Add or remove PDF passwords with qpdf, compiled to WebAssembly and run locally.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { stem, writeUnique } from './util.mjs';

const require = createRequire(import.meta.url);
// In a packaged build the wasm sits in app.asar.unpacked (see build.asarUnpack in package.json).
const QPDF_DIR = path.dirname(require.resolve('@neslinesli93/qpdf-wasm')).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
let wasmBinary;

/** Run qpdf once with the given in-memory files; returns { code, files, messages }. */
async function qpdf(args, inputs, outputs = []) {
  wasmBinary ??= await fs.readFile(path.join(QPDF_DIR, 'qpdf.wasm'));
  const createModule = require(path.join(QPDF_DIR, 'qpdf.js'));
  let code;
  const savedExit = process.exitCode;
  const messages = [];
  // qpdf's output goes to console.log/error, bound when the module is created: capture it there
  // instead of printing (it can mention file names).
  const { log, error } = console;
  console.log = console.error = (...a) => messages.push(a.join(' '));
  let m;
  try {
    // A fresh module per call: qpdf's main() can only run once per instance.
    m = await createModule({ wasmBinary, noInitialRun: true, quit: (c, e) => { code = c; throw e; } });
  } finally {
    Object.assign(console, { log, error });
  }
  for (const [name, bytes] of Object.entries(inputs)) m.FS.writeFile(name, bytes);
  try {
    code = m.callMain(args);
  } catch (err) {
    if (code === undefined) throw err;
  } finally {
    process.exitCode = savedExit; // emscripten sets this on exit; never let it leak into the app
  }
  const files = {};
  for (const name of outputs) {
    try { files[name] = m.FS.readFile(name); } catch { /* not written */ }
  }
  return { code, files, messages };
}

/** True when the PDF is encrypted (with or without an open password). */
export async function isEncrypted(bytes) {
  // qpdf --is-encrypted: exit 0 = encrypted, 2 = not encrypted. A file that needs an open
  // password fails with "invalid password" instead, which also means encrypted.
  const { code, messages } = await qpdf(['--is-encrypted', '/in.pdf'], { '/in.pdf': bytes });
  if (code === 0 || messages.some((t) => /invalid password/i.test(t))) return true;
  if (code === 2 && !messages.length) return false;
  throw new Error('This file could not be read as a PDF.');
}

/**
 * Encrypt a PDF with AES-256. `password` is needed to open it; `ownerPassword` (optional) unlocks the
 * restrictions. With allowPrint/allowCopy/allowEdit false, viewers that honour the flags block those actions.
 */
export async function protectPdfBytes(bytes, { password = '', ownerPassword = '', allowPrint = true, allowCopy = true, allowEdit = true } = {}) {
  if (!password) throw new Error('Enter a password to open the PDF with');
  if (await isEncrypted(bytes)) throw new Error('This PDF already has a password. Remove it first, then add a new one.');
  const restrict = [
    allowPrint ? null : '--print=none',
    allowCopy ? null : '--extract=n',
    allowEdit ? null : '--modify=none',
    allowEdit ? null : '--annotate=n',
  ].filter(Boolean);
  // The owner password lifts the restrictions. Without one, use the open password, or a random
  // one when there are restrictions, so the open password alone cannot lift them.
  const owner = ownerPassword || (restrict.length ? randomBytes(18).toString('base64') : password);
  // --x=value form, so passwords starting with "-" or "@" are never read as options or arg files.
  const { code, files } = await qpdf(
    ['/in.pdf', '--encrypt', `--user-password=${password}`, `--owner-password=${owner}`, '--bits=256', ...restrict, '--', '/out.pdf'],
    { '/in.pdf': bytes }, ['/out.pdf'],
  );
  // 0 = ok, 3 = finished with warnings (the file is still written).
  if ((code !== 0 && code !== 3) || !files['/out.pdf']) throw new Error('Could not add a password to this PDF. It may be damaged.');
  return files['/out.pdf'];
}

/** Remove the password from a PDF. Needs the open password (or the owner password). */
export async function unlockPdfBytes(bytes, { password = '' } = {}) {
  if (!(await isEncrypted(bytes))) throw new Error('This PDF has no password to remove.');
  const { code, files } = await qpdf(['/in.pdf', `--password=${password}`, '--decrypt', '/out.pdf'], { '/in.pdf': bytes }, ['/out.pdf']);
  if ((code !== 0 && code !== 3) || !files['/out.pdf']) {
    throw new Error(password ? 'That password is not right. Check it and try again.' : 'This PDF needs a password to open. Enter it to remove it.');
  }
  return files['/out.pdf'];
}

export async function protectPdf({ files, outDir, ...opts }) {
  if (!files?.length) throw new Error('Add at least one PDF');
  const out = [];
  for (const f of files) {
    const bytes = await protectPdfBytes(await fs.readFile(f), opts).catch((e) => { throw new Error(`${path.basename(f)}: ${e.message}`); });
    out.push(await writeUnique(outDir, `${stem(f)}-protected`, '.pdf', bytes));
  }
  return out;
}

export async function unlockPdf({ files, outDir, password }) {
  if (!files?.length) throw new Error('Add at least one PDF');
  const out = [];
  for (const f of files) {
    const bytes = await unlockPdfBytes(await fs.readFile(f), { password }).catch((e) => { throw new Error(`${path.basename(f)}: ${e.message}`); });
    out.push(await writeUnique(outDir, `${stem(f)}-unlocked`, '.pdf', bytes));
  }
  return out;
}
