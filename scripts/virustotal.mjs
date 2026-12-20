// Uploads release files to VirusTotal, waits for the scans, and prints a Markdown report
// with links and detection counts. Used by the release workflow.
//
//   VT_API_KEY=... node scripts/virustotal.mjs <file>... > report.md
//
// Release binaries are public downloads, so sending them to VirusTotal shares nothing private.
// Works with the free public API (4 requests per minute) and files up to 650 MB.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const KEY = process.env.VT_API_KEY;
if (!KEY) { console.error('VT_API_KEY is not set'); process.exit(1); }
const files = process.argv.slice(2);
if (!files.length) { console.error('usage: virustotal.mjs <file>...'); process.exit(1); }

const API = 'https://www.virustotal.com/api/v3';
const GAP_MS = Number(process.env.VT_REQUEST_GAP_MS ?? 16000); // free tier: 4 requests/minute
const WAIT_MINUTES = Number(process.env.VT_WAIT_MINUTES ?? 20);
let last = 0;

async function vt(url, init = {}) {
  const wait = last + GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
  const res = await fetch(url.startsWith('http') ? url : `${API}${url}`, { ...init, headers: { 'x-apikey': KEY, ...(init.headers ?? {}) } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`VirusTotal ${res.status}: ${await res.text()}`);
  return res.json();
}

async function upload(file, bytes) {
  const form = new FormData();
  form.append('file', new Blob([bytes]), path.basename(file));
  // Files over 32 MB must go to a one-time upload URL.
  const target = bytes.length > 32 * 1024 * 1024 ? (await vt('/files/upload_url')).data : `${API}/files`;
  return (await vt(target, { method: 'POST', body: form })).data.id;
}

const results = [];
for (const file of files) {
  const bytes = await fs.readFile(file);
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  console.error(`${path.basename(file)}: sha256 ${sha256}`);
  const known = await vt(`/files/${sha256}`);
  const analysis = known ? null : await upload(file, bytes);
  results.push({ file, sha256, analysis, stats: known?.data?.attributes?.last_analysis_stats ?? null });
}

// Wait for fresh uploads to finish scanning.
const deadline = Date.now() + WAIT_MINUTES * 60000;
for (const r of results) {
  while (r.analysis && Date.now() < deadline) {
    const a = await vt(`/analyses/${r.analysis}`);
    if (a?.data?.attributes?.status === 'completed') { r.stats = a.data.attributes.stats; break; }
    await new Promise((res) => setTimeout(res, 30000));
  }
}

const lines = [
  '<!-- virustotal-report:start -->',
  '### VirusTotal scan',
  '',
  '| File | Result | SHA-256 |',
  '| --- | --- | --- |',
];
for (const r of results) {
  const link = `https://www.virustotal.com/gui/file/${r.sha256}`;
  let result = 'Scan still running, open the report for results';
  if (r.stats) {
    const flagged = (r.stats.malicious ?? 0) + (r.stats.suspicious ?? 0);
    const total = Object.values(r.stats).reduce((a, b) => a + b, 0);
    result = `${flagged === 0 ? '✅' : '⚠️'} ${flagged} / ${total} engines flagged it`;
  }
  lines.push(`| [${path.basename(r.file)}](${link}) | ${result} | \`${r.sha256}\` |`);
}
lines.push('', '<!-- virustotal-report:end -->');
console.log(lines.join('\n'));
