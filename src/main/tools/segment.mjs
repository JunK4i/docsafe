// Person segmentation for passport photos: finds the person so the background can be replaced.
// Runs the bundled MODNet portrait-matting model (Apache-2.0) with onnxruntime-web's WebAssembly
// backend in the main process. Fully offline: the model and the wasm ship with the app.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
// Files that must be read from disk live in app.asar.unpacked in a packaged build.
const unpacked = (p) => p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
export const MODEL_PATH = unpacked(path.join(here, '../models/modnet.onnx'));
const ORT_DIST = unpacked(path.dirname(require.resolve('onnxruntime-web')));

const REF = 512; // MODNet's reference size; sides are rounded to multiples of 32
let sessionPromise;

async function getSession() {
  sessionPromise ??= (async () => {
    const ort = await import('onnxruntime-web');
    ort.env.wasm.numThreads = 1; // no worker threads needed in the main process
    // Load the runtime's glue code and wasm from the (unpacked) package, never from a URL.
    ort.env.wasm.wasmPaths = { mjs: pathToFileURL(path.join(ORT_DIST, 'ort-wasm-simd-threaded.mjs')).href };
    ort.env.wasm.wasmBinary = await fs.readFile(path.join(ORT_DIST, 'ort-wasm-simd-threaded.wasm'));
    const model = await fs.readFile(MODEL_PATH);
    const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    return { ort, session };
  })();
  try {
    return await sessionPromise;
  } catch (err) {
    sessionPromise = undefined;
    throw err;
  }
}

function inputSize(w, h) {
  const s = REF / Math.max(w, h);
  const r32 = (v) => Math.max(32, Math.round((v * s) / 32) * 32);
  return { w: r32(w), h: r32(h) };
}

/**
 * Find the person in a photo. Returns { width, height, alpha } where alpha is a single-channel
 * PNG (Uint8Array) the same size as the input image: 255 = person, 0 = background, soft edges at hair.
 */
export async function segmentPerson(imageBytes) {
  const { ort, session } = await getSession();
  const src = sharp(Buffer.from(imageBytes), { failOn: 'none' }).rotate();
  const meta = await src.metadata();
  const upright = meta.orientation >= 5 ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height };
  const { w, h } = inputSize(upright.width, upright.height);
  const { data } = await src.clone().removeAlpha().toColourspace('srgb').resize(w, h, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  const plane = w * h;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    input[i] = (data[i * 3] - 127.5) / 127.5;
    input[plane + i] = (data[i * 3 + 1] - 127.5) / 127.5;
    input[2 * plane + i] = (data[i * 3 + 2] - 127.5) / 127.5;
  }
  const feeds = { [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, h, w]) };
  const result = await session.run(feeds);
  const matte = result[session.outputNames[0]].data;
  const small = Buffer.alloc(plane);
  for (let i = 0; i < plane; i++) small[i] = Math.max(0, Math.min(255, Math.round(matte[i] * 255)));
  const alpha = await sharp(small, { raw: { width: w, height: h, channels: 1 } })
    .resize(upright.width, upright.height, { fit: 'fill', kernel: 'cubic' })
    .toColourspace('b-w')
    .png({ compressionLevel: 3 })
    .toBuffer();
  return { width: upright.width, height: upright.height, alpha: new Uint8Array(alpha) };
}
