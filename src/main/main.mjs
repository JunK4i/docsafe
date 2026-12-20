import { app, BrowserWindow, ipcMain, dialog, shell, session, Menu } from 'electron';
import fs from 'node:fs/promises';
import sharp from 'sharp';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergePdfs, mergePages, buildMergePages, buildSplit, splitPdf, compressPdf, imagesToPdf } from './tools/pdf.mjs';
import { compressImages } from './tools/image.mjs';
import { wordToPdf, findLibreOffice } from './tools/convert.mjs';
import { pdfToWord, startPdfToWord, addPageImage, finishPdfToWord, cancelPdfToWord } from './tools/pdf-to-word.mjs';
import { protectPdf, unlockPdf } from './tools/protect.mjs';
import { signPdf } from './tools/sign.mjs';
import { readImage, stem, writeUnique } from './tools/util.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO_URL = 'https://github.com/JunK4i/docsafe';

// ---------- Privacy lock-down ----------
// The app never needs the network. Every request that is not a local file, data: or blob:
// URL is cancelled, for every window, so no document content can leave the machine.
// Chromium background services that could phone home are switched off before startup.
for (const sw of ['disable-background-networking', 'disable-component-update', 'disable-domain-reliability', 'no-pings', 'disable-sync', 'metrics-recording-only']) {
  app.commandLine.appendSwitch(sw);
}
app.commandLine.appendSwitch('disable-features', 'SpellcheckService,AutofillServerCommunication,OptimizationHints,MediaRouter');

function blockNetwork(ses) {
  // No spell-check dictionary downloads.
  ses.setSpellCheckerEnabled(false);
  ses.setSpellCheckerDictionaryDownloadURL('file:///nonexistent/');
  ses.webRequest.onBeforeRequest((details, callback) => {
    const ok = /^(file|data|blob|devtools|chrome-extension):/i.test(details.url);
    if (!ok) console.warn(`[blocked network request] ${details.url}`);
    callback({ cancel: !ok });
  });
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
}

app.on('web-contents-created', (_e, contents) => {
  contents.on('will-navigate', (e) => e.preventDefault());
  contents.on('will-attach-webview', (e) => e.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
});

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 860,
    minHeight: 600,
    title: 'Docsafe',
    backgroundColor: '#f6f7f9',
    icon: path.join(here, '../../build/icon.png'),
    webPreferences: {
      preload: path.join(here, '../preload/preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.loadFile(path.join(here, '../renderer/index.html'));
}

// ---------- Word -> PDF printing in a hidden, offline, script-free window ----------
async function htmlToPdf(html) {
  const printer = new BrowserWindow({
    show: false,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true },
  });
  try {
    await printer.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html).toString('base64')}`);
    return await printer.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true });
  } finally {
    printer.destroy();
  }
}

// ---------- IPC ----------
const FILTERS = {
  pdf: [{ name: 'PDF', extensions: ['pdf'] }],
  pdfOrImage: [{ name: 'PDF or image', extensions: ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'avif'] }],
  image: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'avif'] }],
  office: [{ name: 'Documents', extensions: ['docx', 'doc', 'odt', 'rtf', 'pptx', 'ppt', 'xlsx', 'xls', 'odp', 'ods', 'txt'] }],
};

async function describe(paths) {
  return Promise.all(
    paths.map(async (p) => {
      const st = await fs.stat(p).catch(() => null);
      return { path: p, name: path.basename(p), size: st?.size ?? 0 };
    }),
  );
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, value: await fn(...args) };
    } catch (err) {
      console.error(err);
      return { ok: false, error: err?.message ?? String(err) };
    }
  });
}

handle('pick-files', async ({ kind, multiple = true }) => {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile', ...(multiple ? ['multiSelections'] : [])],
    filters: FILTERS[kind] ?? [],
  });
  return r.canceled ? [] : describe(r.filePaths);
});

handle('describe-files', (paths) => describe(paths));

handle('pick-folder', async (defaultPath) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath });
  return r.canceled ? null : r.filePaths[0];
});

handle('show-in-folder', (p) => shell.showItemInFolder(p));
handle('open-repo', () => shell.openExternal(REPO_URL));
// Opens in the user's own browser; Docsafe itself still makes no network requests.
// Official government rule pages linked from the passport tool (opened in the user's browser).
const OFFICIAL_HOSTS = ['gov.sg', 'gov.my', 'gov.uk', 'state.gov', 'gov.in', 'gov.au', 'canada.ca', 'gov.hk', 'gov.cn', 'gov.cz'];
handle('open-official-link', (url) => {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !OFFICIAL_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))) throw new Error('Not an official link');
  return shell.openExternal(u.href);
});
handle('open-libreoffice-download', () => shell.openExternal('https://www.libreoffice.org/download/download-libreoffice/'));
handle('capabilities', () => ({ libreOffice: Boolean(findLibreOffice()), version: app.getVersion() }));

const TOOLS = {
  merge: (a) => mergePdfs(a),
  mergePages: (a) => mergePages(a),
  split: (a) => splitPdf(a),
  compressPdf: (a) => compressPdf(a),
  compressImage: (a) => compressImages(a),
  imagesToPdf: (a) => imagesToPdf(a),
  wordToPdf: (a) => wordToPdf({ ...a, htmlToPdf }),
  pdfToWord: (a) => pdfToWord(a),
  protectPdf: (a) => protectPdf(a),
  unlockPdf: (a) => unlockPdf(a),
  sign: (a) => signPdf(a),
};
handle('run-tool', async (name, args) => {
  const tool = TOOLS[name];
  if (!tool) throw new Error(`Unknown tool ${name}`);
  return tool(args);
});

// PDF -> Word in steps: the main process reads the PDF, the window renders only the pages
// that need a picture (pictures, diagrams, scans), and the main process builds the .docx.
const wordJobs = new Map();
let wordJobSeq = 0;
handle('pdfword-start', async (file) => {
  const job = await startPdfToWord(await fs.readFile(file));
  const id = ++wordJobSeq;
  wordJobs.set(id, { job, file });
  return { id, numPages: job.numPages, needs: job.needs };
});
handle('pdfword-page', ({ id, index, image }) => {
  const entry = wordJobs.get(id);
  if (!entry) throw new Error('This conversion was cancelled');
  return addPageImage(entry.job, index, Buffer.from(image));
});
handle('pdfword-finish', async ({ id, outDir }) => {
  const entry = wordJobs.get(id);
  if (!entry) throw new Error('This conversion was cancelled');
  wordJobs.delete(id);
  const bytes = await finishPdfToWord(entry.job);
  return writeUnique(outDir, stem(entry.file), '.docx', bytes);
});
handle('pdfword-cancel', async (id) => {
  const entry = wordJobs.get(id);
  wordJobs.delete(id);
  if (entry) await cancelPdfToWord(entry.job);
});

// Build results in memory, without saving, so the user can preview them first.
const PREVIEWS = { mergePages: buildMergePages, split: buildSplit };
handle('preview-tool', async (name, args) => {
  const build = PREVIEWS[name];
  if (!build) throw new Error(`No preview for ${name}`);
  const parts = await build(args);
  return parts.map(({ name: n, bytes, pages }) => ({ name: `${n}.pdf`, pages, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }));
});

// Used by the renderer, which rasterises PDF pages with pdf.js (PDF to images).
handle('read-file', async (p) => {
  const buf = await fs.readFile(p);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
});
handle('save-images', async ({ outDir, base, images }) => {
  const saved = [];
  for (const { name, ext, data, dpi } of images) {
    let bytes = Buffer.from(data);
    // Print shops read the DPI tag to get the physical size right (e.g. 35x45 mm at 300 dpi).
    if (dpi) bytes = await sharp(bytes).withMetadata({ density: dpi }).jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer();
    saved.push(await writeUnique(outDir, `${base}-${name}`, ext, bytes));
  }
  return saved;
});
// Decode any supported photo (including HEIC) to an upright JPEG the UI can draw
// (or a PNG, which keeps transparency, e.g. for signature pictures).
handle('image-preview', async (p, { png = false, max = 4000 } = {}) => {
  const img = sharp(await readImage(p), { failOn: 'none' })
    .rotate()
    .resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true });
  const buf = await (png ? img.png() : img.jpeg({ quality: 95 })).toBuffer();
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
});
// Passport photos: find the person so the background can be replaced (bundled model, offline).
// Loaded on first use: the model runtime is large and only the passport tool needs it.
handle('segment-person', async (bytes) => (await import('./tools/segment.mjs')).segmentPerson(new Uint8Array(bytes)));
// ---------- App lifecycle ----------
app.whenReady().then(() => {
  blockNetwork(session.defaultSession);
  if (process.platform === 'darwin') {
    // macOS needs a menu bar for Cmd+Q, copy and paste, and window shortcuts to work.
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      ...(app.isPackaged ? [] : [{ role: 'viewMenu' }]),
      { role: 'windowMenu' },
    ]));
  } else if (app.isPackaged) {
    Menu.setApplicationMenu(null);
  }
  createWindow();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});
app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit());
