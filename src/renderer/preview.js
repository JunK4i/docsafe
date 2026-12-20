// Full-size preview of what will be saved, before anything is written to disk.
import { renderInto } from './pdf-render.js';

export function openPreview({ title, parts, saveLabel, onSave }) {
  let current = 0;
  let token = 0;
  const overlay = document.createElement('div');
  overlay.className = 'preview-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', title);

  const head = document.createElement('div');
  head.className = 'preview-head';
  const h = document.createElement('h2');
  h.textContent = title;
  const sub = document.createElement('span');
  sub.className = 'preview-sub';
  const save = Object.assign(document.createElement('button'), { className: 'primary', textContent: saveLabel });
  const close = Object.assign(document.createElement('button'), { className: 'secondary', textContent: 'Back to editing' });
  head.append(h, sub, Object.assign(document.createElement('span'), { style: 'flex:1' }), close, save);

  const body = document.createElement('div');
  body.className = 'preview-body';
  const list = document.createElement('div');
  list.className = 'preview-list';
  const pagesBox = document.createElement('div');
  pagesBox.className = 'preview-pages';
  if (parts.length > 1) body.append(list);
  body.append(pagesBox);
  overlay.append(head, body);

  const totalPages = parts.reduce((a, p) => a + (p.pages ?? 0), 0);
  sub.textContent = parts.length > 1 ? `${parts.length} files${totalPages ? `, ${totalPages} pages in total` : ''}` : parts[0].name;

  function show(i) {
    current = i;
    const my = ++token;
    list.querySelectorAll('button').forEach((b, j) => b.classList.toggle('active', j === i));
    pagesBox.replaceChildren();
    pagesBox.scrollTop = 0;
    if (parts.length > 1) {
      const cap = document.createElement('div');
      cap.className = 'preview-part-title';
      cap.textContent = parts[i].name;
      pagesBox.append(cap);
    }
    // pdf.js transfers the buffer to its worker, so hand it a copy and keep the original.
    renderInto(pagesBox, parts[i].bytes.slice(0), { width: 720, isCancelled: () => my !== token }).catch((err) => {
      if (my === token) pagesBox.append(Object.assign(document.createElement('p'), { className: 'status err', textContent: err.message }));
    });
  }

  parts.forEach((p, i) => {
    const b = document.createElement('button');
    b.className = 'preview-item';
    b.innerHTML = '<span class="n"></span><span class="meta"></span>';
    b.querySelector('.n').textContent = p.name;
    b.querySelector('.meta').textContent = p.pages ? `${p.pages} page${p.pages > 1 ? 's' : ''}` : '';
    b.onclick = () => show(i);
    list.append(b);
  });

  function dismiss() {
    token++;
    document.removeEventListener('keydown', onKey);
    overlay.remove();
  }
  function onKey(e) {
    if (e.key === 'Escape') dismiss();
    if (parts.length > 1 && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && document.activeElement?.classList.contains('preview-item')) {
      e.preventDefault();
      const next = Math.min(parts.length - 1, Math.max(0, current + (e.key === 'ArrowDown' ? 1 : -1)));
      show(next);
      list.children[next].focus();
    }
  }
  close.onclick = dismiss;
  save.onclick = () => { dismiss(); onSave(); };
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  show(0);
  save.focus();
  return { dismiss };
}
