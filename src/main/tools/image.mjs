import fs from 'node:fs/promises';
import sharp from 'sharp';
import { decodeHeic, stem, writeUnique } from './util.mjs';

/**
 * Compress photos.
 * format: 'keep' | 'jpeg' | 'webp' | 'png'
 * quality: 1-100, maxDim: longest edge in px (0 = keep size)
 * Metadata (GPS location, camera serials) is stripped unless keepMetadata is set.
 */
/**
 * Encode with the highest quality (and, if needed, the largest size) that fits in targetBytes.
 * PNG has no quality dial, so a target turns PNG into JPEG unless the image has transparency (then WebP).
 */
async function encodeToTarget(input, { target, maxDim, keepMetadata, format, meta }) {
  let fmt = format === 'keep' ? meta.format : format;
  if (!['jpeg', 'webp', 'avif'].includes(fmt)) fmt = meta.hasAlpha ? 'webp' : 'jpeg';
  const longest = Math.max(meta.width ?? 0, meta.height ?? 0) || 4000;
  let dim = maxDim > 0 ? Math.min(maxDim, longest) : longest;
  const encode = (q, d) => {
    let img = sharp(input, { failOn: 'none' }).rotate().resize({ width: d, height: d, fit: 'inside', withoutEnlargement: true });
    if (keepMetadata) img = img.keepMetadata();
    if (fmt === 'jpeg') return img.flatten({ background: '#ffffff' }).jpeg({ quality: q, mozjpeg: true }).toBuffer();
    if (fmt === 'webp') return img.webp({ quality: q, effort: 5 }).toBuffer();
    return img.avif({ quality: q }).toBuffer();
  };
  for (let round = 0; round < 12; round++) {
    // Binary-search quality 40-92 at this size; shrink the image only if even 40 is too big.
    let lo = 40, hi = 92, best = null;
    const atLow = await encode(lo, dim);
    if (atLow.length <= target) {
      best = atLow;
      while (hi - lo > 3) {
        const mid = Math.round((lo + hi) / 2);
        const b = await encode(mid, dim);
        if (b.length <= target) { best = b; lo = mid; } else hi = mid;
      }
      return { bytes: best, ext: { jpeg: '.jpg', webp: '.webp', avif: '.avif' }[fmt], missedTarget: false };
    }
    if (dim <= 320) return { bytes: atLow, ext: { jpeg: '.jpg', webp: '.webp', avif: '.avif' }[fmt], missedTarget: true };
    dim = Math.round(dim * 0.8);
  }
}

export async function compressImages({ files, outDir, quality = 75, maxDim = 0, format = 'keep', keepMetadata = false, targetMB = 0 }) {
  const results = [];
  for (const file of files) {
    const original = await fs.readFile(file);
    const { bytes: input, heic } = await decodeHeic(original);
    let meta = await sharp(input, { failOn: 'none' }).metadata();
    // "Keep format" can't write HEIC, so iPhone photos become JPEGs, which every app and website opens.
    if (heic) meta = { ...meta, format: meta.hasAlpha ? 'png' : 'jpeg' };
    if (Number(targetMB) > 0) {
      const r = await encodeToTarget(input, { target: Number(targetMB) * 1024 * 1024, maxDim, keepMetadata, format, meta });
      const saved = await writeUnique(outDir, `${stem(file)}-compressed`, r.ext, r.bytes);
      results.push({ path: saved, before: original.length, after: r.bytes.length, missedTarget: r.missedTarget });
      continue;
    }
    let img = sharp(input, { failOn: 'none', animated: false }).rotate();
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
    results.push({ path: saved, before: original.length, after: bytes.length });
  }
  return results;
}
