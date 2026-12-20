import fs from 'node:fs/promises';
import sharp from 'sharp';
import { stem, writeUnique } from './util.mjs';

/**
 * Compress photos.
 * format: 'keep' | 'jpeg' | 'webp' | 'png'
 * quality: 1-100, maxDim: longest edge in px (0 = keep size)
 * Metadata (GPS location, camera serials) is stripped unless keepMetadata is set.
 */
export async function compressImages({ files, outDir, quality = 75, maxDim = 0, format = 'keep', keepMetadata = false }) {
  const results = [];
  for (const file of files) {
    const input = await fs.readFile(file);
    let img = sharp(input, { failOn: 'none', animated: false }).rotate();
    const meta = await sharp(input, { failOn: 'none' }).metadata();
    if (maxDim > 0) img = img.resize({ width: maxDim, height: maxDim, fit: 'inside', withoutEnlargement: true });
    if (keepMetadata) img = img.keepMetadata();

    let target = format;
    if (target === 'keep') {
      target = { jpeg: 'jpeg', png: 'png', webp: 'webp', avif: 'avif' }[meta.format] ?? (meta.hasAlpha ? 'png' : 'jpeg');
    }
    const q = Math.max(1, Math.min(100, Number(quality) || 75));
    let ext;
    if (target === 'jpeg') {
      img = img.flatten({ background: '#ffffff' }).jpeg({ quality: q, mozjpeg: true });
      ext = '.jpg';
    } else if (target === 'webp') {
      img = img.webp({ quality: q, effort: 5 });
      ext = '.webp';
    } else if (target === 'avif') {
      img = img.avif({ quality: q });
      ext = '.avif';
    } else {
      // PNG is lossless; quality < 100 turns on palette quantisation, which is where the savings are.
      img = img.png({ compressionLevel: 9, palette: q < 100, quality: q, effort: 8 });
      ext = '.png';
    }
    // Always use the re-encoded bytes, even in the rare case they are bigger, so that
    // location and camera metadata are really gone when the user asked for that.
    const bytes = await img.toBuffer();
    const saved = await writeUnique(outDir, `${stem(file)}-compressed`, ext, bytes);
    results.push({ path: saved, before: input.length, after: bytes.length });
  }
  return results;
}
