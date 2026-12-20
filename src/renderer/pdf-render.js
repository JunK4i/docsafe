// Renders PDF pages to images locally with pdf.js (bundled with the app, no network).
import * as pdfjs from '../../node_modules/pdfjs-dist/build/pdf.mjs';

const base = new URL('../../node_modules/pdfjs-dist/', import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = `${base}build/pdf.worker.mjs`;

const MAX_SIDE = 10000; // keep canvases within what Chromium can allocate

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
      await page.render({ canvasContext: ctx, canvas, viewport }).promise;
      out.push({ bytes: await canvasToBytes(canvas, type, quality), widthPt: unit.width, heightPt: unit.height });
      canvas.width = canvas.height = 0;
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return out;
}
