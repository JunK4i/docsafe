// Renders PDF pages to images locally with pdf.js (bundled with the app, no network).
import * as pdfjs from '../../node_modules/pdfjs-dist/build/pdf.mjs';

const base = new URL('../../node_modules/pdfjs-dist/', import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = `${base}build/pdf.worker.mjs`;

const MAX_SIDE = 10000; // keep canvases within what Chromium can allocate
// Pages rendered to files use the 'print' intent: the default 'display' intent waits for
// animation frames, which stop while the window is minimised or hidden behind others.
const OFFSCREEN = 'print';

function open(bytes) {
  return pdfjs.getDocument({
    data: new Uint8Array(bytes),
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
    isEvalSupported: false,
    enableXfa: false,
  });
}

function canvasToBytes(canvas, type, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => (blob ? resolve(new Uint8Array(await blob.arrayBuffer())) : reject(new Error('Could not encode page image'))), type, quality);
  });
}

/**
 * Render every page. onPage(index, total) reports progress.
 * Returns [{ bytes, widthPt, heightPt }].
 */
export async function renderPages(bytes, { dpi = 150, type = 'image/png', quality = 0.9, onPage } = {}) {
  const task = open(bytes);
  const pdf = await task.promise;
  const out = [];
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      onPage?.(n, pdf.numPages);
      const page = await pdf.getPage(n);
      const unit = page.getViewport({ scale: 1 });
      let scale = dpi / 72;
      scale = Math.min(scale, MAX_SIDE / Math.max(unit.width, unit.height));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, canvas, viewport, intent: OFFSCREEN }).promise;
      out.push({ bytes: await canvasToBytes(canvas, type, quality), widthPt: unit.width, heightPt: unit.height });
      canvas.width = canvas.height = 0;
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return out;
}

/**
 * Render chosen pages one at a time, white background, PNG. list: [{ index, dpi }] (0-based).
 * await onEach(index, bytes, position, total) runs before the next page is rendered,
 * so only one page image is held at a time.
 */
export async function renderSelectedPages(bytes, list, onEach) {
  const task = open(bytes);
  const pdf = await task.promise;
  try {
    for (const [pos, { index, dpi }] of list.entries()) {
      const page = await pdf.getPage(index + 1);
      const unit = page.getViewport({ scale: 1 });
      const scale = Math.min(dpi / 72, MAX_SIDE / Math.max(unit.width, unit.height));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, canvas, viewport, intent: OFFSCREEN }).promise;
      const png = await canvasToBytes(canvas, 'image/png');
      canvas.width = canvas.height = 0;
      page.cleanup();
      await onEach(index, png, pos + 1, list.length);
    }
  } finally {
    await task.destroy();
  }
}

/** Small JPEG thumbnails (as blob URLs) for every page, reported one by one via onThumb(index, url, total). */
export async function renderThumbnails(bytes, { width = 150, onThumb } = {}) {
  const task = open(bytes);
  const pdf = await task.promise;
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const unit = page.getViewport({ scale: 1 });
      // Render at 2x the display width so thumbnails stay crisp on high-DPI screens.
      const viewport = page.getViewport({ scale: (width * 2) / Math.max(unit.width, unit.height) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, canvas, viewport }).promise;
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.8));
      onThumb?.(n - 1, URL.createObjectURL(blob), pdf.numPages);
      page.cleanup();
    }
    return pdf.numPages;
  } finally {
    await task.destroy();
  }
}

/**
 * Render every page of a PDF into `container` as canvases, one after another, at `width` CSS px.
 * Stops early when isCancelled() returns true (e.g. the user switched to another part).
 */
export async function renderInto(container, bytes, { width = 700, isCancelled = () => false } = {}) {
  const task = open(bytes);
  const pdf = await task.promise;
  const dpr = window.devicePixelRatio || 1;
  try {
    for (let n = 1; n <= pdf.numPages && !isCancelled(); n++) {
      const page = await pdf.getPage(n);
      const unit = page.getViewport({ scale: 1 });
      const cssScale = width / Math.max(unit.width, unit.height * 0.75);
      const viewport = page.getViewport({ scale: cssScale * dpr });
      const wrap = document.createElement('figure');
      wrap.className = 'preview-page';
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.style.width = `${Math.round(viewport.width / dpr)}px`;
      canvas.style.height = `${Math.round(viewport.height / dpr)}px`;
      const cap = document.createElement('figcaption');
      cap.textContent = `Page ${n} of ${pdf.numPages}`;
      wrap.append(canvas, cap);
      container.append(wrap);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, canvas, viewport }).promise;
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
}

/**
 * Keep a PDF open to show single pages on demand (e-sign page preview).
 * Returns { numPages, render(index, canvas, cssWidth) -> { width, height } in CSS px, destroy() }.
 */
export async function openPdfViewer(bytes) {
  const task = open(bytes);
  const pdf = await task.promise;
  let job = null;
  return {
    numPages: pdf.numPages,
    async render(index, canvas, cssWidth) {
      job?.cancel();
      const page = await pdf.getPage(index + 1);
      const unit = page.getViewport({ scale: 1 }); // includes the page's own rotation
      const dpr = window.devicePixelRatio || 1;
      const cssScale = cssWidth / unit.width;
      const viewport = page.getViewport({ scale: cssScale * dpr });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.style.width = `${Math.round(viewport.width / dpr)}px`;
      canvas.style.height = `${Math.round(viewport.height / dpr)}px`;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      job = page.render({ canvasContext: ctx, canvas, viewport, intent: OFFSCREEN }); // keeps working while minimised
      try { await job.promise; } catch (err) { if (err?.name !== 'RenderingCancelledException') throw err; }
      return { width: viewport.width / dpr, height: viewport.height / dpr };
    },
    destroy: () => task.destroy(),
  };
}
