// Page grid for "Combine PDFs": every page of every file as a thumbnail you can
// drag into a new order, rotate or remove. Thumbnails are rendered locally with pdf.js.
import { renderThumbnails } from './pdf-render.js';

const isImage = (p) => /\.(jpe?g|png|webp|gif|bmp|tiff?|heic|heif|avif)$/i.test(p);
const fileName = (p) => p.slice(Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/')) + 1);
const COLORS = ['#2f6fed', '#12805c', '#c2410c', '#7c3aed', '#be185d', '#0e7490', '#a16207', '#4d7c0f'];

export function createArranger(root, { onChange } = {}) {
  /** pages: [{ id, file, page, rotate, thumb }] in output order */
  let pages = [];
  let files = [];
  const thumbs = new Map(); // `${file}#${page}` -> blob URL
  const loading = new Set();
  let nextId = 1;
  let dragId = null;

  const grid = document.createElement('div');
  grid.className = 'pages-grid';
  const bar = document.createElement('div');
  bar.className = 'pages-bar';
  root.replaceChildren(bar, grid);

  function colorOf(file) {
    return COLORS[files.indexOf(file) % COLORS.length];
  }

  async function loadFile(file) {
    if (loading.has(file)) return;
    loading.add(file);
    try {
      if (isImage(file)) {
        const bytes = await window.api.imagePreview(file);
        const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
        const scale = 300 / Math.max(bmp.width, bmp.height);
        const c = new OffscreenCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale));
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        thumbs.set(`${file}#0`, URL.createObjectURL(await c.convertToBlob({ type: 'image/jpeg', quality: 0.8 })));
        addPagesFor(file, 1);
      } else {
        let added = false;
        await renderThumbnails(await window.api.readFile(file), {
          onThumb: (i, url, total) => {
            if (!added) { addPagesFor(file, total); added = true; }
            thumbs.set(`${file}#${i}`, url);
            const img = grid.querySelector(`img[data-key="${CSS.escape(`${file}#${i}`)}"]`);
            if (img) img.src = url;
          },
        });
      }
    } catch (err) {
      onChange?.({ error: `${fileName(file)}: ${err.message}` });
    } finally {
      render();
    }
  }

  function addPagesFor(file, count) {
    if (!files.includes(file) || pages.some((p) => p.file === file)) return;
    // Files finish loading in any order, so place each file's pages after the pages of files listed before it.
    const idx = files.indexOf(file);
    let at = 0;
    pages.forEach((p, j) => { if (files.indexOf(p.file) < idx) at = j + 1; });
    const fresh = Array.from({ length: count }, (_, i) => ({ id: nextId++, file, page: i, rotate: 0 }));
    pages.splice(at, 0, ...fresh);
    render();
  }

  function setFiles(newFiles) {
    const removed = files.filter((f) => !newFiles.includes(f));
    const removedSet = new Set(removed);
    pages = pages.filter((p) => !removedSet.has(p.file));
    for (const f of removed) loading.delete(f);
    files = [...newFiles];
    for (const f of files) if (!pages.some((p) => p.file === f)) loadFile(f);
    render();
  }

  function resetOrder() {
    const byFile = (p) => files.indexOf(p.file);
    pages.sort((a, b) => byFile(a) - byFile(b) || a.page - b.page);
    render();
  }

  function move(from, to) {
    if (to < 0 || to >= pages.length || from === to) return;
    const [p] = pages.splice(from, 1);
    pages.splice(to, 0, p);
    render();
  }

  function render() {
    bar.replaceChildren();
    if (pages.length) {
      const count = document.createElement('span');
      count.textContent = `${pages.length} page${pages.length === 1 ? '' : 's'} · drag to reorder`;
      const reset = Object.assign(document.createElement('button'), { className: 'secondary small', textContent: 'Reset order' });
      reset.onclick = resetOrder;
      bar.append(count, reset);
    }
    grid.replaceChildren(
      ...pages.map((p, i) => {
        const key = `${p.file}#${p.page}`;
        const card = document.createElement('div');
        card.className = 'page-card';
        card.draggable = true;
        card.dataset.id = p.id;
        card.style.setProperty('--file-color', colorOf(p.file));
        card.title = `${fileName(p.file)}, page ${p.page + 1}`;

        const frame = document.createElement('div');
        frame.className = 'page-thumb';
        const img = document.createElement('img');
        img.dataset.key = key;
        img.alt = card.title;
        img.draggable = false;
        if (thumbs.has(key)) img.src = thumbs.get(key);
        img.style.transform = `rotate(${p.rotate}deg)`;
        frame.append(img);

        const label = document.createElement('div');
        label.className = 'page-label';
        label.innerHTML = `<b>${i + 1}</b><span></span>`;
        label.querySelector('span').textContent = `${fileName(p.file)} · p${p.page + 1}`;

        const tools = document.createElement('div');
        tools.className = 'page-tools';
        const btn = (text, title, fn, disabled = false) => {
          const b = Object.assign(document.createElement('button'), { className: 'icon-btn', textContent: text, title, disabled });
          b.setAttribute('aria-label', title);
          b.onclick = (e) => { e.stopPropagation(); fn(); };
          return b;
        };
        tools.append(
          btn('←', 'Move earlier', () => move(i, i - 1), i === 0),
          btn('⟳', 'Rotate right', () => { p.rotate = (p.rotate + 90) % 360; render(); }),
          btn('✕', 'Remove page', () => { pages.splice(i, 1); render(); }),
          btn('→', 'Move later', () => move(i, i + 1), i === pages.length - 1),
        );

        card.addEventListener('dragstart', (e) => {
          dragId = p.id;
          card.classList.add('dragging');
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('application/x-docsafe-page', String(p.id));
        });
        card.addEventListener('dragend', () => { dragId = null; card.classList.remove('dragging'); grid.querySelectorAll('.drop-before,.drop-after').forEach((c) => c.classList.remove('drop-before', 'drop-after')); });
        card.addEventListener('dragover', (e) => {
          if (dragId === null) return;
          e.preventDefault();
          e.stopPropagation();
          const r = card.getBoundingClientRect();
          const after = e.clientX > r.left + r.width / 2;
          card.classList.toggle('drop-after', after);
          card.classList.toggle('drop-before', !after);
        });
        card.addEventListener('dragleave', () => card.classList.remove('drop-before', 'drop-after'));
        card.addEventListener('drop', (e) => {
          if (dragId === null) return;
          e.preventDefault();
          e.stopPropagation();
          const from = pages.findIndex((x) => x.id === dragId);
          const r = card.getBoundingClientRect();
          let to = i + (e.clientX > r.left + r.width / 2 ? 1 : 0);
          if (from < to) to -= 1;
          dragId = null;
          move(from, to);
        });

        card.append(frame, label, tools);
        return card;
      }),
    );
    onChange?.({ pages: pages.length });
  }

  return {
    setFiles,
    move,
    get pages() { return pages.map(({ file, page, rotate }) => ({ file, page, rotate })); },
    get loading() { return [...loading].some((f) => !pages.some((p) => p.file === f)); },
  };
}
