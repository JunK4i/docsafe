import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import sharp from 'sharp';

const require = createRequire(import.meta.url);

// ---------- Photos from iPhones and iPads (HEIC) ----------
// iPhones save photos as HEIC: a HEIF file with HEVC-compressed pictures. sharp's bundled libvips
// reads HEIF but has no HEVC decoder (for patent reasons), so those photos are decoded here with
// libheif compiled to WebAssembly: offline, and the same on Windows, macOS and Linux.

/** True if `bytes` is a HEIF file whose picture is HEVC-compressed (an iPhone/iPad HEIC photo). */
export async function isHevcHeif(bytes) {
  if (bytes.length < 12 || bytes.toString('latin1', 4, 8) !== 'ftyp') return false;
  const meta = await sharp(bytes, { failOn: 'none' }).metadata().catch(() => null);
  return meta?.format === 'heif' && meta.compression === 'hevc';
}

/**
 * Turn HEIC bytes into a lossless PNG that sharp and pdf-lib can use (anything else is returned as is).
 * The picture comes out upright: libheif applies the rotation stored in the file. Camera and
 * location metadata are not carried over.
 */
export async function decodeHeic(bytes) {
  if (!(await isHevcHeif(bytes))) return { bytes, heic: false };
  const decode = require('heic-decode');
  const { width, height, data } = await decode({ buffer: bytes });
  const rgba = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  let opaque = true;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) { opaque = false; break; }
  let img = sharp(rgba, { raw: { width, height, channels: 4 } });
  if (opaque) img = img.removeAlpha();
  return { bytes: await img.png({ compressionLevel: 1 }).toBuffer(), heic: true };
}

/** Read a photo from disk, decoding HEIC so the rest of the app can treat it like any other image. */
export async function readImage(file) {
  return (await decodeHeic(await fs.readFile(file))).bytes;
}

/** Return a path in `dir` named `base+ext` that does not exist yet ("name (2).pdf" etc). */
export async function uniquePath(dir, base, ext) {
  let candidate = path.join(dir, `${base}${ext}`);
  for (let i = 2; ; i++) {
    try {
      await fs.access(candidate);
      candidate = path.join(dir, `${base} (${i})${ext}`);
    } catch {
      return candidate;
    }
  }
}

export function stem(filePath) {
  return path.basename(filePath, path.extname(filePath));
}

export async function writeUnique(dir, base, ext, bytes) {
  await fs.mkdir(dir, { recursive: true });
  const out = await uniquePath(dir, base, ext);
  // 'wx' fails instead of overwriting if something appeared in between.
  await fs.writeFile(out, bytes, { flag: 'wx' });
  return out;
}

/**
 * Parse a page range string like "1-3, 5, 8-" into an array of ranges of
 * zero-based page indices. Each comma-separated part becomes one range.
 */
export function parseRanges(text, pageCount) {
  const parts = String(text).split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) throw new Error('Enter at least one page or range, like 1-3, 5');
  return parts.map((part) => {
    const m = part.match(/^(\d*)\s*(?:-\s*(\d*))?$/);
    if (!m || (m[1] === '' && m[2] === undefined)) throw new Error(`"${part}" is not a valid page or range`);
    const start = m[1] === '' ? 1 : Number(m[1]);
    const end = m[2] === undefined ? start : m[2] === '' ? pageCount : Number(m[2]);
    if (start < 1 || end < 1 || start > pageCount || end > pageCount) {
      throw new Error(`"${part}" is outside the document, which has ${pageCount} pages`);
    }
    if (end < start) throw new Error(`"${part}" goes backwards`);
    const pages = [];
    for (let p = start; p <= end; p++) pages.push(p - 1);
    return { label: start === end ? `p${start}` : `p${start}-${end}`, pages };
  });
}
