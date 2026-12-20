// Passport / ID photo cropper. Everything happens on a <canvas> in this window.

const MM_PER_IN = 25.4;
const DPI = 300;

// Sizes in mm. head = allowed chin-to-crown height in mm; crown = gap above the head in mm.
// Rules change, so the UI tells people to double-check their country's current requirements.
export const PRESETS = {
  '35x45': { label: '35 × 45 mm: UK, EU/Schengen, Singapore, Australia, Hong Kong, India, NZ', w: 35, h: 45, head: [32, 36], crown: 3 },
  us: { label: '2 × 2 in (51 × 51 mm): United States', w: 50.8, h: 50.8, head: [25.4, 35], crown: 6 },
  '35x50': { label: '35 × 50 mm: Malaysia', w: 35, h: 50, head: [30, 36], crown: 5 },
  '33x48': { label: '33 × 48 mm: China', w: 33, h: 48, head: [28, 33], crown: 4 },
  '50x70': { label: '50 × 70 mm: Canada', w: 50, h: 70, head: [31, 36], crown: 12 },
  '45x45': { label: '45 × 45 mm: Thailand visa (and similar square formats)', w: 45, h: 45, head: [30, 36], crown: 5 },
};

export const SHEETS = {
  '4x6': { label: '4 × 6 in (10 × 15 cm) photo print', w: 152.4, h: 101.6 },
  a4: { label: 'A4 paper', w: 297, h: 210 },
  none: { label: 'No print sheet', w: 0, h: 0 },
};

const px = (mm) => Math.round((mm / MM_PER_IN) * DPI);

function loadImage(bytes) {
  return createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
}

/** Mounts the interactive editor into `root` for the photo at `path`. */
export async function mountPassportEditor(root, path, getPreset) {
  const img = await loadImage(await window.api.imagePreview(path));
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
  const tips = document.createElement('div');
  tips.className = 'pp-tips';
  tips.innerHTML = `
    <strong>How to line it up</strong>
    <ol>
      <li>Drag the photo so your face sits inside the oval, centred on the dashed line.</li>
      <li>Zoom until the top of your head touches the top line and your chin falls between the two lower lines.</li>
      <li>Use Straighten if your head is tilted. Eyes should be level.</li>
    </ol>
    <p>Use a plain, light background, even lighting, and a neutral expression. Rules change, so check your country's current photo requirements before printing.</p>`;
  const controls = document.createElement('div');
  controls.className = 'pp-controls';
  controls.append(control('Zoom', zoom), control('Straighten', rotate), control('Brightness', bright), reset, tips);
  const wrap = document.createElement('div');
  wrap.className = 'passport';
  wrap.append(canvas, controls);
  root.replaceChildren(wrap);

  const DISPLAY_H = 440;
  function size() {
    const p = getPreset();
    const h = DISPLAY_H;
    return { p, w: Math.round((h * p.w) / p.h), h };
  }
  function baseScale(W, H) {
    return Math.max(W / img.width, H / img.height); // cover the frame at zoom 1
  }

  /** Draw the photo with the current transform into a W×H context. */
  function drawPhoto(ctx, W, H, displayW) {
    const k = W / displayW; // display px -> output px
    ctx.save();
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    ctx.filter = view.brightness === 100 ? 'none' : `brightness(${view.brightness}%)`;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(W / 2 + view.ox * k, H / 2 + view.oy * k);
    ctx.rotate((view.angle * Math.PI) / 180);
    const s = baseScale(W, H) * view.zoom;
    ctx.scale(s, s);
    ctx.drawImage(img, -img.width / 2, -img.height / 2);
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
      ctx.font = '11px "Segoe UI", sans-serif';
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(47,111,237,0.9)';
      ctx.fillRect(4, y - 15, tw + 8, 14);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, 8, y - 4);
    }
    ctx.restore();
  }

  function render() {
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
    /** Produce the final JPEG(s): one photo at 300 dpi, plus an optional print sheet. */
    async export(sheetKey, cutLines = true) {
      const { p, w: displayW } = size();
      const W = px(p.w);
      const H = px(p.h);
      const photo = new OffscreenCanvas(W, H);
      drawPhoto(photo.getContext('2d'), W, H, displayW);
      const out = [{ name: `passport-${p.w === 50.8 ? '2x2in' : `${p.w}x${p.h}mm`}`, data: await toJpeg(photo) }];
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
        out.push({ name: `print-sheet-${sheetKey}-${rows * cols}-photos`, data: await toJpeg(c) });
      }
      return out;
    },
  };
}

async function toJpeg(canvas) {
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
  return new Uint8Array(await blob.arrayBuffer());
}
