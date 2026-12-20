// Offline text recognition for scanned pages, with tesseract.js (WebAssembly Tesseract).
// The English language data ships with the app and is read from disk: nothing is downloaded.
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// In a packaged app these files are unpacked next to app.asar, because the worker thread
// and the WebAssembly loader read them with plain Node file access.
const unpacked = (p) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');

export function ocrPaths() {
  const tess = path.dirname(require.resolve('tesseract.js/package.json'));
  const data = path.dirname(require.resolve('@tesseract.js-data/eng/package.json'));
  return {
    workerPath: unpacked(path.join(tess, 'src', 'worker-script', 'node', 'index.js')),
    langPath: unpacked(path.join(data, '4.0.0_best_int')),
  };
}

/** Start one OCR worker. Call terminate() when done. */
export async function createOcr() {
  const { createWorker, OEM } = require('tesseract.js');
  const { workerPath, langPath } = ocrPaths();
  // cacheMethod 'none': never write a copy of the language data to the working folder.
  const worker = await createWorker('eng', OEM.LSTM_ONLY, { workerPath, langPath, gzip: true, cacheMethod: 'none' });
  return {
    async recognize(image) {
      const { data } = await worker.recognize(image, {}, { blocks: true, text: false });
      return data;
    },
    terminate: () => worker.terminate(),
  };
}
