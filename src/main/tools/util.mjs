import fs from 'node:fs/promises';
import path from 'node:path';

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
