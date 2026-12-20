// E-sign editor: make a signature (draw, type or picture), then place and size it on page previews.
// The result is a visual signature stamped into the PDF, not a certificate-based digital signature.
import { openPdfViewer } from './pdf-render.js';

// Handwriting fonts that ship with Windows, macOS and common Linux desktops. Only the ones
// installed on this computer are offered; the generic cursive font is always there as a fallback.
const FONT_CANDIDATES = [
  'Segoe Script', 'Ink Free', 'Lucida Handwriting', 'Gabriola', // Windows
  'Snell Roundhand', 'Bradley Hand', 'Apple Chancery', 'Noteworthy', 'Savoye LET', // macOS
  'Z003', 'URW Chancery L', 'TeX Gyre Chorus', // Linux (URW / TeX Gyre fonts)
];
const isInstalled = (() => {
  const ctx = document.createElement('canvas').getContext('2d');
  const sample = 'Signature Wqgy 0123';
  const width = (font) => { ctx.font = `40px ${font}`; return ctx.measureText(sample).width; };
  const bases = ['monospace', 'serif', 'sans-serif'].map((b) => [b, width(b)]);
  // A font is installed if text in it measures differently from every generic fallback.
  return (family) => bases.some(([b, w]) => width(`"${family}", ${b}`) !== w);
})();
let fonts;
const availableFonts = () => {
  fonts ??= FONT_CANDIDATES.filter(isInstalled).map((f) => [`"${f}", cursive`, f]);
  if (!fonts.length) fonts = [['cursive', 'Handwriting']];
  return fonts;
};
const INKS = [['#111827', 'Black'], ['#1d3fbf', 'Blue']];
const PAD_W = 480;
const PAD_H = 160;
const OUT_SCALE = 3; // signature pictures are made at 3x the pad size so they print sharply

function capture(el, e) {
  try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone; dragging still works */ }
}

function h(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k in e && typeof v !== 'string') e[k] = v;
    else if (v !== undefined && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) e.append(c);
  return e;
}

/** Crop a canvas to its non-transparent pixels (plus a small margin). Returns a canvas or null. */
function trim(canvas) {
  const ctx = canvas.getContext('2d');
  const { width: W, height: H } = canvas;
  const d = ctx.getImageData(0, 0, W, H).data;
  let x0 = W; let y0 = H; let x1 = -1; let y1 = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (d[(y * W + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const m = Math.round(Math.max(W, H) * 0.01);
  x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m);
  x1 = Math.min(W - 1, x1 + m); y1 = Math.min(H - 1, y1 + m);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

/** Make near-white pixels transparent (for a photo or scan of a signature on paper). */
function dropPaper(canvas) {
  const ctx = canvas.getContext('2d');
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  // Estimate the paper brightness from the brightest pixels, then fade towards it.
  let paper = 0;
  for (let i = 0; i < d.length; i += 4 * 16) paper = Math.max(paper, (d[i] + d[i + 1] + d[i + 2]) / 3);
  paper = Math.max(160, paper * 0.94);
  const ink = paper * 0.55;
  for (let i = 0; i < d.length; i += 4) {
    const l = (d[i] + d[i + 1] + d[i + 2]) / 3;
    const a = l >= paper ? 0 : l <= ink ? 1 : (paper - l) / (paper - ink);
    d[i + 3] = Math.round(d[i + 3] * a);
  }
  ctx.putImageData(img, 0, 0);
}

/** Mounts the e-sign editor into `root` for the PDF at `path`. */
export async function mountSignEditor(root, path) {
  const viewer = await openPdfViewer(await window.api.readFile(path)).catch((err) => {
    throw new Error(/password/i.test(err?.name ?? err?.message ?? '') ? 'this PDF is password protected. Remove the password first.' : err.message);
  });
  let mode = 'draw';
  let ink = INKS[0][0];
  let sig = null; // { url, png (Uint8Array), aspect }
  let pageIndex = 0;
  let pageSize = { width: 1, height: 1 };
  const placements = new Map(); // page -> { x, y, w, h } in fractions of the displayed page
  let listeners = [];

  // ---------- Signature: draw ----------
  const pad = h('canvas', { class: 'sig-pad', width: PAD_W * OUT_SCALE, height: PAD_H * OUT_SCALE });
  pad.style.width = `${PAD_W}px`;
  pad.style.height = `${PAD_H}px`;
  const pctx = pad.getContext('2d');
  pctx.scale(OUT_SCALE, OUT_SCALE);
  pctx.lineCap = 'round';
  pctx.lineJoin = 'round';
  let stroke = null;
  let drawn = false;
  pad.addEventListener('pointerdown', (e) => {
    capture(pad, e);
    const r = pad.getBoundingClientRect();
    stroke = { x: e.clientX - r.left, y: e.clientY - r.top };
  });
  pad.addEventListener('pointermove', (e) => {
    if (!stroke) return;
    const r = pad.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    // Pens report pressure; mice report 0.5 while pressed.
    const pressure = e.pointerType === 'pen' ? Math.max(0.1, e.pressure) : 0.5;
    pctx.strokeStyle = ink;
    pctx.lineWidth = 1.2 + pressure * 2.6;
    const mx = (stroke.x + x) / 2;
    const my = (stroke.y + y) / 2;
    pctx.beginPath();
    pctx.moveTo(stroke.mx ?? stroke.x, stroke.my ?? stroke.y);
    pctx.quadraticCurveTo(stroke.x, stroke.y, mx, my);
    pctx.stroke();
    stroke = { x, y, mx, my };
    drawn = true;
  });
  const endStroke = () => { if (stroke) { stroke = null; updateSignature(); } };
  pad.addEventListener('pointerup', endStroke);
  pad.addEventListener('pointercancel', endStroke);
  const clearPad = h('button', { class: 'secondary small', onclick: () => { pctx.clearRect(0, 0, PAD_W, PAD_H); drawn = false; updateSignature(); } }, 'Clear');
  const inkSelect = h('select', { onchange: (e) => { ink = e.target.value; recolourPad(); updateSignature(); } },
    INKS.map(([v, label]) => h('option', { value: v }, label)));
  function recolourPad() {
    pctx.save();
    pctx.globalCompositeOperation = 'source-in';
    pctx.fillStyle = ink;
    pctx.fillRect(0, 0, PAD_W, PAD_H);
    pctx.restore();
  }
  const drawPane = h('div', { class: 'sig-pane' },
    h('div', { class: 'sig-pad-wrap' }, pad, h('div', { class: 'sig-line' })),
    h('div', { class: 'sig-row' }, h('label', {}, 'Ink ', inkSelect), clearPad,
      h('span', { class: 'help' }, 'Sign with your mouse, a pen or a finger.')));

  // ---------- Signature: type ----------
  const nameInput = h('input', { type: 'text', placeholder: 'Type your name', oninput: () => updateSignature() });
  const fontSelect = h('select', { onchange: () => updateSignature() }, availableFonts().map(([v, label]) => {
    const o = h('option', { value: v }, label);
    o.style.fontFamily = v;
    return o;
  }));
  const typeInk = h('select', { onchange: (e) => { ink = e.target.value; inkSelect.value = ink; recolourPad(); updateSignature(); } },
    INKS.map(([v, label]) => h('option', { value: v }, label)));
  const typePane = h('div', { class: 'sig-pane', hidden: true },
    h('div', { class: 'sig-row' }, nameInput, fontSelect, typeInk));
  function typedCanvas() {
    const text = nameInput.value.trim();
    if (!text) return null;
    const size = 64 * OUT_SCALE;
    const font = `${size}px ${fontSelect.value}`;
    const m = document.createElement('canvas').getContext('2d');
    m.font = font;
    const w = Math.ceil(m.measureText(text).width + size);
    const c = h('canvas', { width: w, height: Math.ceil(size * 2) });
    const ctx = c.getContext('2d');
    ctx.font = font;
    ctx.fillStyle = ink;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, size / 2, size);
    return c;
  }

  // ---------- Signature: picture ----------
  let picture = null; // ImageBitmap
  const paperBox = h('input', { type: 'checkbox', checked: true, id: 'sig-paper', onchange: () => updateSignature() });
  const pickPicture = h('button', { class: 'secondary small', onclick: async () => {
    const [file] = await window.api.pickFiles('image', false);
    if (!file) return;
    const png = await window.api.imagePreview(file.path, { png: true, max: 2000 });
    picture = await createImageBitmap(new Blob([png], { type: 'image/png' }));
    pictureName.textContent = file.name;
    updateSignature();
  } }, 'Choose a picture of your signature');
  const pictureName = h('span', { class: 'help' }, 'A photo or scan of your signature on white paper works best.');
  const picturePane = h('div', { class: 'sig-pane', hidden: true },
    h('div', { class: 'sig-row' }, pickPicture, pictureName),
    h('div', { class: 'sig-row check' }, paperBox, h('label', { for: 'sig-paper' }, 'Make the white paper see-through')));
  function pictureCanvas() {
    if (!picture) return null;
    const c = h('canvas', { width: picture.width, height: picture.height });
    c.getContext('2d').drawImage(picture, 0, 0);
    if (paperBox.checked) dropPaper(c);
    return c;
  }

  // ---------- Tabs and the finished signature ----------
  const sample = h('div', { class: 'sig-sample' }, h('span', { class: 'help' }, 'Your signature will appear here.'));
  const tabs = h('div', { class: 'sig-tabs', role: 'tablist' },
    [['draw', 'Draw'], ['type', 'Type'], ['picture', 'Picture']].map(([k, label]) =>
      h('button', { class: `sig-tab${k === mode ? ' active' : ''}`, role: 'tab', 'data-mode': k, onclick: () => setMode(k) }, label)));
  function setMode(k) {
    mode = k;
    tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.mode === k));
    drawPane.hidden = k !== 'draw';
    typePane.hidden = k !== 'type';
    picturePane.hidden = k !== 'picture';
    updateSignature();
  }

  let sigToken = 0;
  async function updateSignature() {
    const my = ++sigToken;
    const source = mode === 'draw' ? (drawn ? pad : null) : mode === 'type' ? typedCanvas() : pictureCanvas();
    const cropped = source ? trim(source) : null;
    if (!cropped) {
      sig = null;
    } else {
      const blob = await new Promise((r) => cropped.toBlob(r, 'image/png'));
      if (my !== sigToken) return;
      if (sig?.url) URL.revokeObjectURL(sig.url);
      sig = { url: URL.createObjectURL(blob), png: new Uint8Array(await blob.arrayBuffer()), aspect: cropped.width / cropped.height };
    }
    if (my !== sigToken) return;
    sample.replaceChildren(sig ? h('img', { src: sig.url, alt: 'Your signature' }) : h('span', { class: 'help' }, 'Your signature will appear here.'));
    // Keep each placed signature's width, and fit its height to the new shape.
    if (sig) for (const p of placements.values()) p.h = (p.w * p.ratio) / sig.aspect;
    renderBoxes();
    listeners.forEach((fn) => fn());
  }

  // ---------- Page preview with placement ----------
  const pageCanvas = h('canvas', { class: 'sig-page-canvas' });
  const stage = h('div', { class: 'sig-stage' }, pageCanvas);
  const pageLabel = h('span', { class: 'sig-page-label' });
  const prev = h('button', { class: 'icon-btn', title: 'Previous page', onclick: () => showPage(pageIndex - 1) }, '‹');
  const next = h('button', { class: 'icon-btn', title: 'Next page', onclick: () => showPage(pageIndex + 1) }, '›');
  const placeBtn = h('button', { class: 'primary small', onclick: () => togglePlacement() });
  const allBtn = h('button', { class: 'secondary small', onclick: () => placeOnAll() }, 'Same place on every page');
  const placedInfo = h('span', { class: 'help' });

  function defaultBox() {
    const ratio = pageSize.width / pageSize.height;
    const w = 0.3;
    return { x: 0.6, y: 0.8, w, h: (w * ratio) / (sig?.aspect ?? 3), ratio };
  }
  function togglePlacement() {
    if (placements.has(pageIndex)) placements.delete(pageIndex);
    else if (sig) placements.set(pageIndex, defaultBox());
    renderBoxes();
    stage.querySelector('.sig-box')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    listeners.forEach((fn) => fn());
  }
  function placeOnAll() {
    if (!sig) return;
    const base = placements.get(pageIndex) ?? defaultBox();
    for (let i = 0; i < viewer.numPages; i++) placements.set(i, { ...base });
    renderBoxes();
    listeners.forEach((fn) => fn());
  }

  function renderBoxes() {
    stage.querySelectorAll('.sig-box').forEach((b) => b.remove());
    const p = placements.get(pageIndex);
    placeBtn.textContent = p ? 'Remove from this page' : 'Place signature on this page';
    placeBtn.disabled = !sig && !p;
    allBtn.disabled = !sig || viewer.numPages < 2;
    const n = placements.size;
    placedInfo.textContent = n ? `Signature on ${n} page${n > 1 ? 's' : ''}: ${[...placements.keys()].sort((a, b) => a - b).map((i) => i + 1).join(', ')}` : '';
    if (!p || !sig) return;
    const { width: W, height: H } = pageSize;
    p.ratio = W / H; // pages can differ in shape
    p.h = (p.w * p.ratio) / sig.aspect;
    const box = h('div', { class: 'sig-box', tabindex: 0, title: 'Drag to move. Drag the corner to resize. Arrow keys nudge it.' },
      h('img', { src: sig.url, alt: '', draggable: false }));
    const handle = h('div', { class: 'sig-handle' });
    const del = h('button', { class: 'sig-del', title: 'Remove from this page', onclick: (e) => { e.stopPropagation(); togglePlacement(); } }, '✕');
    box.append(handle, del);
    const place = () => {
      Object.assign(box.style, { left: `${p.x * W}px`, top: `${p.y * H}px`, width: `${p.w * W}px`, height: `${p.h * H}px` });
    };
    const clamp = () => {
      p.w = Math.min(Math.max(p.w, 0.03), 1);
      p.h = (p.w * p.ratio) / sig.aspect;
      if (p.h > 1) { p.h = 1; p.w = sig.aspect / p.ratio; }
      p.x = Math.min(Math.max(p.x, 0), 1 - p.w);
      p.y = Math.min(Math.max(p.y, 0), 1 - p.h);
    };
    place();
    let drag = null;
    box.addEventListener('pointerdown', (e) => {
      if (e.target === del) return;
      e.preventDefault();
      capture(box, e);
      drag = { resize: e.target === handle, sx: e.clientX, sy: e.clientY, x: p.x, y: p.y, w: p.w };
    });
    box.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = (e.clientX - drag.sx) / W;
      const dy = (e.clientY - drag.sy) / H;
      if (drag.resize) p.w = drag.w + dx;
      else { p.x = drag.x + dx; p.y = drag.y + dy; }
      clamp();
      place();
    });
    box.addEventListener('pointerup', () => { drag = null; });
    box.addEventListener('keydown', (e) => {
      const step = (e.shiftKey ? 10 : 2);
      const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (moves[e.key]) { e.preventDefault(); p.x += moves[e.key][0] / W; p.y += moves[e.key][1] / H; clamp(); place(); }
      if (e.key === '+' || e.key === '=') { p.w *= 1.05; clamp(); place(); }
      if (e.key === '-') { p.w /= 1.05; clamp(); place(); }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); togglePlacement(); }
    });
    stage.append(box);
  }

  let pageToken = 0;
  async function showPage(i) {
    if (i < 0 || i >= viewer.numPages) return;
    pageIndex = i;
    const my = ++pageToken;
    pageLabel.textContent = `Page ${i + 1} of ${viewer.numPages}`;
    prev.disabled = i === 0;
    next.disabled = i === viewer.numPages - 1;
    const width = Math.min(520, Math.max(320, root.clientWidth - 40));
    const size = await viewer.render(i, pageCanvas, width);
    if (my !== pageToken) return;
    pageSize = size;
    renderBoxes();
  }

  const notice = h('div', { class: 'sig-notice' },
    h('strong', {}, 'This is a visual signature. '),
    'It looks like a signed paper copy, but it is not a certificate-based digital signature, so it does not prove who signed or detect later changes. Use it where a scanned or typed signature is accepted.');

  root.replaceChildren(h('div', { class: 'sign' },
    notice,
    h('div', { class: 'sig-maker' }, h('h3', {}, '1. Make your signature'), tabs, drawPane, typePane, picturePane, sample),
    h('div', { class: 'sig-placer' },
      h('h3', {}, '2. Place it on the page'),
      h('div', { class: 'sig-row' }, prev, pageLabel, next, placeBtn, allBtn),
      stage,
      placedInfo)));

  await showPage(0);
  renderBoxes();

  return {
    render() {},
    onChange(fn) { listeners.push(fn); },
    get ready() { return Boolean(sig && placements.size); },
    result() {
      if (!sig) throw new Error('Make your signature first');
      if (!placements.size) throw new Error('Place the signature on at least one page');
      return {
        image: sig.png,
        placements: [...placements.entries()].map(([page, { x, y, w, h: ph }]) => ({ page, x, y, w, h: ph })),
      };
    },
    destroy() { listeners = []; viewer.destroy(); },
  };
}
