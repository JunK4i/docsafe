// Visual e-signature: stamps a signature picture onto PDF pages with pdf-lib.
// This is not a cryptographic (certificate) signature; it looks like a signed paper copy.
import fs from 'node:fs/promises';
import { degrees } from 'pdf-lib';
import { loadPdf } from './pdf.mjs';
import { stem, writeUnique } from './util.mjs';

/**
 * Map a box given in fractions of the page as it is shown on screen (top-left origin, after the
 * page's own rotation) to pdf-lib drawImage options in unrotated PDF user space.
 */
export function placementToPdf(page, { x, y, w, h }) {
  const box = page.getCropBox();
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const [dw, dh] = rot === 90 || rot === 270 ? [box.height, box.width] : [box.width, box.height];
  const u = x * dw; const v = y * dh; const bw = w * dw; const bh = h * dh;
  const vb = v + bh; // the image's bottom-left corner on screen is (u, v + bh)
  const { x: x0, y: y0, width: W, height: H } = box;
  const at = {
    0: { x: x0 + u, y: y0 + H - vb },
    90: { x: x0 + vb, y: y0 + u },
    180: { x: x0 + W - u, y: y0 + vb },
    270: { x: x0 + W - vb, y: y0 + H - u },
  }[rot];
  return { ...at, width: bw, height: bh, rotate: degrees(rot) };
}

/**
 * Build a signed copy in memory.
 * image: PNG bytes of the signature (transparent background).
 * placements: [{ page (0-based), x, y, w }] in fractions of the displayed page (top-left corner and
 * width); the height follows from the picture's shape.
 */
export async function signPdfBytes(bytes, { image, placements }, name = 'This PDF') {
  if (!image?.length) throw new Error('Create a signature first');
  if (!placements?.length) throw new Error('Place the signature on at least one page');
  const doc = await loadPdf(bytes, name);
  const png = await doc.embedPng(image);
  const count = doc.getPageCount();
  for (const p of placements) {
    if (!(p.page >= 0 && p.page < count)) throw new Error(`The PDF has no page ${p.page + 1}`);
    if (![p.x, p.y, p.w].every(Number.isFinite) || p.w <= 0) throw new Error('The signature position is not valid');
    const page = doc.getPage(p.page);
    // Keep the signature's own shape: its height follows from the width on this page.
    const box = page.getCropBox();
    const rot = page.getRotation().angle % 180 !== 0;
    const [dw, dh] = rot ? [box.height, box.width] : [box.width, box.height];
    const h = (p.w * dw * (png.height / png.width)) / dh;
    page.drawImage(png, placementToPdf(page, { ...p, h }));
  }
  return doc.save({ useObjectStreams: true });
}

export async function signPdf({ file, outDir, image, placements }) {
  const bytes = await signPdfBytes(await fs.readFile(file), { image: new Uint8Array(image), placements }, file);
  return [await writeUnique(outDir, `${stem(file)}-signed`, '.pdf', bytes)];
}
