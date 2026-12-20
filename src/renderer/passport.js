// Passport / ID photo cropper. Everything happens on a <canvas> in this window.

const MM_PER_IN = 25.4;
const DPI = 300;

import { COUNTRIES } from './passport-rules.js';

export const PRESETS = COUNTRIES;

export const SHEETS = {
  '4x6': { label: '4 × 6 in (10 × 15 cm) photo print', w: 152.4, h: 101.6 },
  a4: { label: 'A4 paper', w: 297, h: 210 },
  none: { label: 'No print sheet', w: 0, h: 0 },
};

const px = (mm) => Math.round((mm / MM_PER_IN) * DPI);

function loadImage(bytes) {
  return createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
}

/** Background choices: 'keep' the photo as it is, or replace it with a plain colour. */
export const BACKGROUNDS = {
  keep: { label: 'Keep the photo\'s background' },
  country: { label: 'Plain colour the country asks for' },
  white: { label: 'Plain white', color: '#ffffff' },
  grey: { label: 'Plain light grey', color: '#e6e6e6' },
};

/**
 * Mounts the interactive editor into `root` for the photo at `path`.
 * getBackground() returns a BACKGROUNDS key.
 */
export async function mountPassportEditor(root, path, getPreset, getBackground = () => 'keep') {
  const jpeg = await window.api.imagePreview(path);
  const img = await loadImage(jpeg);
  const view = { zoom: 1, ox: 0, oy: 0, angle: 0, brightness: 100 };

  const canvas = document.createElement('canvas');
  canvas.className = 'passport-canvas';
  const zoom = Object.assign(document.createElement('input'), { type: 'range', min: 100, max: 400, value: 100 });
  const rotate = Object.assign(document.createElement('input'), { type: 'range', min: -150, max: 150, value: 0 });
  const bright = Object.assign(document.createElement('input'), { type: 'range', min: 70, max: 140, value: 100 });
  const reset = Object.assign(document.createElement('button'), { className: 'secondary small', textContent: 'Reset' });
  const control = (label, input) => {
    const wrap = document.createElement('label');
    wrap.className = 'pp-control';
    wrap.append(label, input);
    return wrap;
  };
  const bgStatus = document.createElement('div');
  bgStatus.className = 'pp-bg-status';
  bgStatus.hidden = true;
  const tips = document.createElement('div');
  tips.className = 'pp-tips';
  const rulesBox = document.createElement('div');
  rulesBox.className = 'pp-rules';
  let rulesFor = null;
  function renderRules(p) {
    if (rulesFor === p) return;
    rulesFor = p;
    const li = (t) => { const e = document.createElement('li'); e.textContent = t; return e; };
    const h = (t) => { const e = document.createElement('h3'); e.textContent = t; return e; };
    const ul = (items) => { const e = document.createElement('ul'); e.append(...items.map(li)); return e; };
    const parts = [h(`${p.label}: requirements`), ul(p.rules)];
    if (p.digital) {
      const limit = [p.digital.minBytes && `at least ${fmtBytes(p.digital.minBytes)}`, p.digital.maxBytes && `under ${fmtBytes(p.digital.maxBytes)}`].filter(Boolean).join(' and ');
      parts.push(Object.assign(document.createElement('p'), { className: 'pp-out', textContent: `Docsafe saves an online upload file at exactly ${p.digital.w} × ${p.digital.h} pixels${limit ? `, ${limit}` : ''}, plus a 300 dpi print version.` }));
    }
    if (p.onlineNote) parts.push(Object.assign(document.createElement('p'), { className: 'pp-note', textContent: p.onlineNote }));
    if (p.tips.length) parts.push(h('Tips'), ul(p.tips));
    const src = document.createElement('p');
    src.className = 'pp-source';
    const a = Object.assign(document.createElement('button'), { className: 'link', textContent: p.source.name });
    a.onclick = () => window.api.openOfficialLink(p.source.url);
    src.append('Source: ', a, '. Rules change, so check before you submit.');
    parts.push(src);
    rulesBox.replaceChildren(...parts);
  }
  tips.innerHTML = `
    <strong>How to line it up</strong>
    <ol>
      <li>Drag the photo so your face sits inside the oval, centred on the dashed line.</li>
      <li>Zoom until the top of your head touches the top line and your chin falls between the two lower lines.</li>
      <li>Use Straighten if your head is tilted. Eyes should be level.</li>
    </ol>`;
  const controls = document.createElement('div');
  controls.className = 'pp-controls';
  controls.append(bgStatus, control('Zoom', zoom), control('Straighten', rotate), control('Brightness', bright), reset, tips);
  const wrap = document.createElement('div');
  wrap.className = 'passport';
  wrap.append(canvas, controls);
  root.replaceChildren(wrap, rulesBox);

  const DISPLAY_H = 440;
  function size() {
    const p = getPreset();
    const h = DISPLAY_H;
    return { p, w: Math.round((h * p.w) / p.h), h };
  }
  function baseScale(W, H) {
    return Math.max(W / img.width, H / img.height); // cover the frame at zoom 1
  }

  // ---- Background replacement: the bundled model finds the person, offline, once per photo.
  let cutout = null; // the photo with the background made transparent
  let cutoutJob = null;
  function bgColor() {
    const key = getBackground();
    if (key === 'country') return getPreset().bg ?? '#ffffff';
    return BACKGROUNDS[key]?.color ?? null;
  }
  function showBgStatus(text, isError = false) {
    bgStatus.hidden = !text;
    bgStatus.classList.toggle('err', isError);
    bgStatus.replaceChildren(...(text && !isError ? [Object.assign(document.createElement('span'), { className: 'spinner' })] : []), text);
  }
  function ensureCutout() {
    cutoutJob ??= (async () => {
      showBgStatus('Finding the person in the photo…');
      try {
        const { alpha } = await window.api.segmentPerson(jpeg);
        const mask = await createImageBitmap(new Blob([alpha], { type: 'image/png' }));
        const c = new OffscreenCanvas(img.width, img.height);
        const ctx = c.getContext('2d');
        // Turn the grey matte (white = person) into an alpha mask.
        ctx.drawImage(mask, 0, 0, img.width, img.height);
        const d = ctx.getImageData(0, 0, img.width, img.height);
        const px = d.data;
        for (let i = 0; i < px.length; i += 4) { px[i + 3] = px[i]; }
        ctx.putImageData(d, 0, 0);
        ctx.globalCompositeOperation = 'source-in';
        ctx.drawImage(img, 0, 0);
        cutout = c;
        showBgStatus('');
        render();
        return c;
      } catch (err) {
        cutoutJob = null;
        showBgStatus(`Could not replace the background: ${err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`, true);
        throw err;
      }
    })();
    return cutoutJob;
  }

  /** Draw the photo with the current transform into a W×H context. */
  function drawPhoto(ctx, W, H, displayW) {
    const k = W / displayW; // display px -> output px
    const color = bgColor();
    const source = color && cutout ? cutout : img;
    ctx.save();
    ctx.fillStyle = color ?? '#fff';
    ctx.fillRect(0, 0, W, H);
    ctx.filter = view.brightness === 100 ? 'none' : `brightness(${view.brightness}%)`;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(W / 2 + view.ox * k, H / 2 + view.oy * k);
    ctx.rotate((view.angle * Math.PI) / 180);
    const s = baseScale(W, H) * view.zoom;
    ctx.scale(s, s);
    ctx.drawImage(source, -img.width / 2, -img.height / 2);
    ctx.restore();
  }

  function drawGuides(ctx, W, H, p) {
    const mm = H / p.h;
    const crownY = p.crown * mm;
    const chinMin = crownY + p.head[0] * mm;
    const chinMax = crownY + p.head[1] * mm;
    const headMid = ((p.head[0] + p.head[1]) / 2) * mm;
    ctx.save();
    // Dim outside the oval a little so the face area stands out.
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.ellipse(W / 2, crownY + headMid / 2, headMid * 0.37, headMid / 2, 0, 0, Math.PI * 2);
    ctx.fill('evenodd');
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = 'rgba(47,111,237,0.95)';
    ctx.beginPath();
    ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = '#2f6fed';
    for (const [y, label] of [[crownY, 'top of head'], [chinMin, 'chin (min)'], [chinMax, 'chin (max)']]) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
      ctx.font = '11px "Segoe UI", system-ui, sans-serif';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(47,111,237,0.9)';
      ctx.fillRect(4, y - 15, tw + 8, 14);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, 8, y - 4);
    }
    ctx.restore();
  }

  function render() {
    if (bgColor() && !cutout) ensureCutout().catch(() => {});
    const { p, w, h } = size();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawPhoto(ctx, w, h, w);
    drawGuides(ctx, w, h, p);
    renderRules(p);
  }

  // Interaction: drag to move, wheel to zoom.
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, ox: view.ox, oy: view.oy }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => { if (!drag) return; view.ox = drag.ox + e.clientX - drag.x; view.oy = drag.oy + e.clientY - drag.y; render(); });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    view.zoom = Math.min(4, Math.max(1, view.zoom * (e.deltaY < 0 ? 1.06 : 1 / 1.06)));
    zoom.value = Math.round(view.zoom * 100);
    render();
  }, { passive: false });
  canvas.tabIndex = 0;
  canvas.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 10 : 2;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[e.key]) { e.preventDefault(); view.ox += moves[e.key][0]; view.oy += moves[e.key][1]; render(); }
  });
  zoom.addEventListener('input', () => { view.zoom = zoom.value / 100; render(); });
  rotate.addEventListener('input', () => { view.angle = rotate.value / 10; render(); });
  bright.addEventListener('input', () => { view.brightness = Number(bright.value); render(); });
  reset.addEventListener('click', () => { Object.assign(view, { zoom: 1, ox: 0, oy: 0, angle: 0, brightness: 100 }); zoom.value = 100; rotate.value = 0; bright.value = 100; render(); });

  render();

  return {
    render,
    set(v) { Object.assign(view, v); render(); },
    /**
     * Produce the final files: the online upload file at the exact pixel size and within the
     * file-size limits (when the country has one), a 300 dpi print photo, and an optional print sheet.
     */
    async export(sheetKey, cutLines = true, country = '') {
      if (bgColor()) await ensureCutout();
      const { p, w: displayW } = size();
      const out = [];
      const slug = country || 'passport';
      if (p.digital) {
        const { w: DW, h: DH, minBytes, maxBytes } = p.digital;
        const dc = new OffscreenCanvas(DW, DH);
        drawPhoto(dc.getContext('2d'), DW, DH, displayW);
        out.push({ name: `${slug}-online-${DW}x${DH}`, data: await jpegWithin(dc, minBytes, maxBytes), dpi: 0 });
      }
      const W = px(p.w);
      const H = px(p.h);
      const photo = new OffscreenCanvas(W, H);
      drawPhoto(photo.getContext('2d'), W, H, displayW);
      const sizeLabel = p.w === 50.8 ? '2x2in' : `${p.w}x${p.h}mm`;
      out.push({ name: `${slug}-print-${sizeLabel}`, data: await toJpeg(photo), dpi: DPI });
      const sheet = SHEETS[sheetKey];
      if (sheet && sheet.w) {
        const SW = px(sheet.w);
        const SH = px(sheet.h);
        const gap = px(2);
        const margin = px(4);
        const cols = Math.max(1, Math.floor((SW - 2 * margin + gap) / (W + gap)));
        const rows = Math.max(1, Math.floor((SH - 2 * margin + gap) / (H + gap)));
        const c = new OffscreenCanvas(SW, SH);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, SW, SH);
        const x0 = Math.round((SW - (cols * W + (cols - 1) * gap)) / 2);
        const y0 = Math.round((SH - (rows * H + (rows - 1) * gap)) / 2);
        for (let r = 0; r < rows; r++) {
          for (let col = 0; col < cols; col++) {
            const x = x0 + col * (W + gap);
            const y = y0 + r * (H + gap);
            ctx.drawImage(photo, x, y);
            if (cutLines) {
              ctx.strokeStyle = '#bbb';
              ctx.lineWidth = 1;
              ctx.strokeRect(x - 0.5, y - 0.5, W + 1, H + 1);
            }
          }
        }
        out.push({ name: `${slug}-print-sheet-${sheetKey}-${rows * cols}-photos`, data: await toJpeg(c), dpi: DPI });
      }
      return out;
    },
  };
}

function fmtBytes(n) {
  return n >= 1024 * 1024 ? `${n / 1024 / 1024} MB` : `${Math.round(n / 1024)} KB`;
}

/** Highest JPEG quality that fits under maxBytes (and, if possible, above minBytes). */
async function jpegWithin(canvas, minBytes = 0, maxBytes = Infinity) {
  const enc = async (q) => new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: q })).arrayBuffer());
  let best = await enc(0.95);
  if (best.length <= maxBytes) return best; // also the largest we can make, for minBytes
  let lo = 0.3;
  let hi = 0.95;
  best = await enc(lo);
  for (let i = 0; i < 7; i++) {
    const mid = (lo + hi) / 2;
    const data = await enc(mid);
    if (data.length <= maxBytes) { best = data; lo = mid; } else { hi = mid; }
  }
  if (best.length > maxBytes) throw new Error(`Could not get the photo under ${fmtBytes(maxBytes)}`);
  if (best.length < minBytes) console.warn('photo is smaller than the minimum file size');
  return best;
}

async function toJpeg(canvas) {
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
  return new Uint8Array(await blob.arrayBuffer());
}
