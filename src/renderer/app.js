import { renderPages, renderSelectedPages } from './pdf-render.js';
import { mountPassportEditor, PRESETS, SHEETS, BACKGROUNDS } from './passport.js';
import { mountSignEditor } from './sign.js';
import { createArranger } from './arrange.js';
import { openPreview } from './preview.js';

const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'heif', 'avif'];
const OFFICE_EXT = ['docx', 'doc', 'odt', 'rtf', 'pptx', 'ppt', 'xlsx', 'xls', 'odp', 'ods', 'txt'];

const TOOLS = [
  { group: 'PDF' },
  {
    id: 'merge', icon: '⧉', title: 'Combine PDFs',
    desc: 'Join PDFs into one, and drag pages into any order. Rotate or remove pages as you go. Photos and scans can be mixed in.',
    accept: 'pdfOrImage', exts: ['pdf', ...IMAGE_EXT], multiple: true, custom: 'arrange',
    options: [{ key: 'outName', type: 'text', label: 'File name', placeholder: 'combined', help: 'Leave empty to name it after the first file.' }],
  },
  {
    id: 'split', icon: '✂', title: 'Split PDF',
    desc: 'Break a PDF into separate files, or pull out just the pages you need.',
    accept: 'pdf', exts: ['pdf'], multiple: false,
    options: [
      { key: 'mode', type: 'select', label: 'How to split', value: 'each', choices: [
        ['each', 'Every page as its own file'], ['every', 'Every N pages'], ['ranges', 'By page ranges (one file per range)'], ['extract', 'Extract selected pages into one file'] ] },
      { key: 'every', type: 'number', label: 'Pages per file', value: 2, min: 1, showIf: (o) => o.mode === 'every' },
      { key: 'ranges', type: 'text', label: 'Pages', placeholder: '1-3, 5, 8-', help: 'Use commas between parts. "8-" means page 8 to the end.', showIf: (o) => o.mode === 'ranges' || o.mode === 'extract' },
    ],
  },
  {
    id: 'compressPdf', icon: '⇲', title: 'Compress PDF',
    desc: 'Make a PDF smaller by shrinking the photos inside it. Text stays sharp and selectable.',
    accept: 'pdf', exts: ['pdf'], multiple: true,
    options: [
      { key: 'level', type: 'select', label: 'Compression', value: 'balanced', choices: [
        ['light', 'Light: best quality'], ['balanced', 'Balanced: recommended'], ['strong', 'Strong: smaller, text kept'], ['extreme', 'Extreme: smallest with text kept'], ['flatten', 'Scan style: turn pages into images'] ],
        help: 'Text stays sharp and searchable on every level except Scan style, which works on any PDF but makes text unselectable.' },
      { key: 'targetMB', type: 'number', label: 'Or make it smaller than (MB)', value: '', min: 0, placeholder: 'e.g. 2', help: 'Optional. Docsafe tries stronger settings until the file fits, for upload forms with a size limit. This overrides the level above.' },
      { key: 'grayscale', type: 'checkbox', label: 'Convert pictures to black and white (much smaller)', value: false },
    ],
  },
  {
    id: 'sign', icon: '✍', title: 'Sign PDF',
    desc: 'Add your signature to a PDF. Draw it, type it or use a picture of it, then drag it into place on the pages.',
    accept: 'pdf', exts: ['pdf'], multiple: false, custom: 'sign', options: [],
  },
  {
    id: 'protectPdf', icon: '🔒', title: 'Add a password',
    desc: 'Lock PDFs with a password, so they can only be opened by people you give it to. Uses strong AES-256 encryption.',
    accept: 'pdf', exts: ['pdf'], multiple: true,
    options: [
      { key: 'password', type: 'password', label: 'Password to open', placeholder: 'Choose a password', help: 'Docsafe can\'t recover a forgotten password. Keep it somewhere safe.' },
      { key: 'confirm', type: 'password', label: 'Type it again', placeholder: 'Same password' },
      { key: 'allowPrint', type: 'checkbox', label: 'Allow printing', value: true },
      { key: 'allowCopy', type: 'checkbox', label: 'Allow copying text and pictures', value: true },
      { key: 'allowEdit', type: 'checkbox', label: 'Allow changes and comments', value: true },
      { key: 'ownerPassword', type: 'password', label: 'Permissions password (optional)', placeholder: 'Different from the one above', help: 'Unlocks the blocked actions above. Most PDF apps respect these limits, but some ignore them.', showIf: (o) => !o.allowPrint || !o.allowCopy || !o.allowEdit },
    ],
  },
  {
    id: 'unlockPdf', icon: '🔓', title: 'Remove a password',
    desc: 'Save a copy of a password-protected PDF that opens without a password. You need to know the password.',
    accept: 'pdf', exts: ['pdf'], multiple: true,
    options: [
      { key: 'password', type: 'password', label: 'Current password', placeholder: 'The password the PDF opens with', help: 'Docsafe can\'t open PDFs without the password. It only removes one you already know.' },
    ],
  },
  { group: 'Photos' },
  {
    id: 'compressImage', icon: '▣', title: 'Compress photos',
    desc: 'Shrink photos for email or upload forms. Location and camera details are removed by default.',
    accept: 'image', exts: IMAGE_EXT, multiple: true,
    options: [
      { key: 'quality', type: 'range', label: 'Quality', value: 75, min: 30, max: 95, help: '75 looks the same to most people and is much smaller.' },
      { key: 'maxDim', type: 'select', label: 'Resize longest side', value: '2048', choices: [['0', 'Keep original size'], ['3840', '3840 px (4K)'], ['2048', '2048 px'], ['1600', '1600 px'], ['1280', '1280 px'], ['1024', '1024 px'], ['800', '800 px']] },
      { key: 'format', type: 'select', label: 'Save as', value: 'keep', choices: [['keep', 'Same format as original'], ['jpeg', 'JPG (works everywhere)'], ['webp', 'WebP (smaller)'], ['png', 'PNG']] },
      { key: 'targetMB', type: 'number', label: 'Or make each photo smaller than (MB)', value: '', min: 0, placeholder: 'e.g. 0.5', help: 'Optional. Picks the best quality that fits, and shrinks the photo only if it has to. Overrides Quality.' },
      { key: 'keepMetadata', type: 'checkbox', label: 'Keep location and camera details', value: false },
    ],
  },
  {
    id: 'passport', icon: '☺', title: 'Passport photo',
    desc: 'Crop a photo to the exact passport or visa size, with face guides, and get a print sheet you can print at home or at any photo kiosk.',
    accept: 'image', exts: IMAGE_EXT, multiple: false, custom: 'passport',
    options: [
      { key: 'preset', type: 'select', label: 'Country and document', value: 'sg', choices: Object.entries(PRESETS).map(([k, v]) => [k, v.label]) },
      { key: 'background', type: 'select', label: 'Background', value: 'keep', choices: Object.entries(BACKGROUNDS).map(([k, v]) => [k, v.label]), help: 'Docsafe can find you in the photo and replace the background with a plain colour, on this computer. Check the edges around your hair before you save.' },
      { key: 'sheet', type: 'select', label: 'Print sheet', value: '4x6', choices: Object.entries(SHEETS).map(([k, v]) => [k, v.label]), help: 'A 4 × 6 in print costs very little at photo kiosks.' },
      { key: 'cutLines', type: 'checkbox', label: 'Draw cut lines on the print sheet', value: true },
    ],
  },
  {
    id: 'imagesToPdf', icon: '🖼', title: 'Photos to PDF',
    desc: 'Put photos or scans into one PDF, one per page, in the order shown.',
    accept: 'image', exts: IMAGE_EXT, multiple: true, reorder: true,
    options: [
      { key: 'pageSize', type: 'select', label: 'Page size', value: 'a4', choices: [['a4', 'A4, fitted with margins'], ['image', 'Same size as each photo']] },
      { key: 'outName', type: 'text', label: 'File name', placeholder: 'photos' },
    ],
  },
  { group: 'Convert' },
  {
    id: 'pdfToWord', icon: 'W', title: 'PDF to Word',
    desc: 'Turn a PDF into an editable Word file, with fonts, headings, lists, tables and pictures. Scanned pages are read with built-in text recognition.',
    accept: 'pdf', exts: ['pdf'], multiple: true, options: [], note: 'pdfWordNote',
  },
  {
    id: 'wordToPdf', icon: '⎙', title: 'Word to PDF',
    desc: 'Turn Word documents into PDFs.',
    accept: 'office', exts: OFFICE_EXT, multiple: true, options: [], note: 'wordNote',
  },
  {
    id: 'pdfToImages', icon: '◫', title: 'PDF to images',
    desc: 'Save each page of a PDF as a picture.',
    accept: 'pdf', exts: ['pdf'], multiple: true,
    options: [
      { key: 'format', type: 'select', label: 'Format', value: 'png', choices: [['png', 'PNG (sharpest)'], ['jpeg', 'JPG (smaller)']] },
      { key: 'dpi', type: 'select', label: 'Resolution', value: '150', choices: [['96', 'Screen (96 dpi)'], ['150', 'Standard (150 dpi)'], ['300', 'Print (300 dpi)']] },
    ],
  },
];

const $ = (id) => document.getElementById(id);
const state = { tool: null, files: [], opts: {}, outDir: null, outDirTouched: false, busy: false, caps: { libreOffice: false } };

function fmtSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
function dirOf(p) {
  const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
  return i > 0 ? p.slice(0, i) : p;
}
function baseName(p) {
  const name = p.slice(Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/')) + 1);
  return name.replace(/\.[^.]+$/, '');
}
function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (v !== undefined && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) e.append(c);
  return e;
}

// ---------- Navigation ----------
function renderNav() {
  const nav = $('nav');
  nav.replaceChildren(
    ...TOOLS.map((t) =>
      t.group
        ? el('div', { class: 'nav-group' }, t.group)
        : el('button', { class: `nav-item${state.tool?.id === t.id ? ' active' : ''}`, onclick: () => selectTool(t.id) }, el('span', { class: 'ico' }, t.icon), t.title),
    ),
  );
}

function selectTool(id) {
  if (state.busy) return;
  const tool = TOOLS.find((t) => t.id === id);
  // Keep files that the new tool also accepts, so you can e.g. compress then convert.
  state.files = state.files.filter((f) => tool.exts.includes(f.name.split('.').pop().toLowerCase()));
  if (!tool.multiple) state.files = state.files.slice(0, 1);
  if (state.tool !== tool) { state.arranger = null; editorFor = null; state.editor?.destroy?.(); state.editor = null; $('editor').replaceChildren(); }
  state.tool = tool;
  state.opts = Object.fromEntries(tool.options.map((o) => [o.key, o.value ?? '']));
  $('tool-title').textContent = tool.title;
  $('tool-desc').textContent = tool.desc;
  $('accept-hint').textContent = `${tool.multiple ? 'Accepts' : 'One file'}: ${tool.exts.slice(0, 6).map((e) => `.${e}`).join(' ')}${tool.exts.length > 6 ? ' …' : ''}`;
  $('results').hidden = true;
  setStatus('');
  renderNav();
  renderFiles();
  renderOptions();
}

// ---------- Files ----------
async function addPaths(paths) {
  const tool = state.tool;
  const wanted = paths.filter((p) => tool.exts.includes(p.split('.').pop().toLowerCase()));
  const skipped = paths.length - wanted.length;
  if (wanted.length) {
    const described = await window.api.describeFiles(wanted);
    const known = new Set(state.files.map((f) => f.path));
    const fresh = described.filter((f) => !known.has(f.path));
    state.files = tool.multiple ? [...state.files, ...fresh] : described.slice(0, 1);
  }
  if (!state.outDirTouched && state.files[0]) state.outDir = dirOf(state.files[0].path);
  $('results').hidden = true;
  setStatus(skipped ? `Skipped ${skipped} file${skipped > 1 ? 's' : ''} this tool can't use.` : '', Boolean(skipped));
  renderFiles();
}

function move(i, d) {
  const f = state.files;
  [f[i], f[i + d]] = [f[i + d], f[i]];
  renderFiles();
}

function renderFiles() {
  const { tool, files } = state;
  $('files').replaceChildren(
    ...files.map((f, i) =>
      el('li', {},
        el('span', { class: 'name', title: f.path }, f.name),
        el('span', { class: 'size' }, fmtSize(f.size)),
        tool.reorder ? el('button', { class: 'icon-btn', title: 'Move up', disabled: i === 0, onclick: () => move(i, -1) }, '↑') : null,
        tool.reorder ? el('button', { class: 'icon-btn', title: 'Move down', disabled: i === files.length - 1, onclick: () => move(i, 1) }, '↓') : null,
        el('button', { class: 'icon-btn', title: 'Remove', onclick: () => { files.splice(i, 1); renderFiles(); } }, '✕'),
      ),
    ),
  );
  mountEditor();
  $('outdir-row').hidden = !files.length;
  $('outdir').textContent = state.outDir ?? '';
  $('outdir').title = state.outDir ?? '';
  updateRun();
}

function updateRun() {
  const need = state.tool.minFiles ?? 1;
  const noPages = state.tool.custom === 'arrange' && !(state.arranger?.pages.length > 0);
  const unsigned = state.tool.custom === 'sign' && !state.editor?.ready;
  $('run').disabled = state.busy || state.files.length < need || noPages || unsigned;
  const previewable = state.tool.custom === 'arrange' || state.tool.id === 'split';
  $('preview').hidden = !previewable;
  $('preview').disabled = $('run').disabled;
  $('run').textContent = { passport: 'Save passport photo', sign: 'Save signed PDF' }[state.tool.custom] ?? state.tool.title;
}

// ---------- Passport editor ----------
let editorFor = null;
async function mountEditor() {
  const box = $('editor');
  if (state.tool.custom === 'arrange') {
    if (!state.arranger) {
      state.arranger = createArranger(box, {
        onChange: (e) => { if (e.error) setStatus(e.error, true); updateRun(); },
      });
    }
    state.arranger.setFiles(state.files.map((f) => f.path));
    return;
  }
  state.arranger = null;
  const custom = state.tool.custom;
  const file = custom === 'passport' || custom === 'sign' ? state.files[0] : null;
  if (!file) { state.editor?.destroy?.(); box.replaceChildren(); state.editor = null; editorFor = null; return; }
  if (editorFor === file.path && state.editor) return;
  state.editor?.destroy?.();
  state.editor = null;
  editorFor = file.path;
  box.replaceChildren(el('div', { class: 'status' }, el('span', { class: 'spinner' }), custom === 'sign' ? 'Opening the PDF…' : 'Loading photo…'));
  try {
    const editor = custom === 'sign'
      ? await mountSignEditor(box, file.path)
      : await mountPassportEditor(box, file.path, () => PRESETS[state.opts.preset] ?? PRESETS.sg, () => state.opts.background);
    if (editorFor !== file.path) { editor.destroy?.(); return; } // the file changed while loading
    state.editor = editor;
    editor.onChange?.(updateRun);
    updateRun();
  } catch (err) {
    box.replaceChildren();
    setStatus(`Could not open this ${custom === 'sign' ? 'PDF' : 'photo'}: ${err.message}`, true);
  }
}

// ---------- Options ----------
function renderOptions() {
  const box = $('options');
  const fields = state.tool.options
    .filter((o) => !o.showIf || o.showIf(state.opts))
    .map((o) => {
      const id = `opt-${o.key}`;
      const set = (v) => { state.opts[o.key] = v; if (state.tool.options.some((x) => x.showIf)) renderOptions(); state.editor?.render(); };
      if (o.type === 'checkbox') {
        return el('div', { class: 'field check' },
          el('input', { type: 'checkbox', id, checked: Boolean(state.opts[o.key]), onchange: (e) => set(e.target.checked) }),
          el('label', { for: id }, o.label));
      }
      let input;
      if (o.type === 'select') {
        input = el('select', { id, onchange: (e) => set(e.target.value) },
          o.choices.map(([v, label]) => { const opt = el('option', { value: v }, label); opt.selected = String(state.opts[o.key]) === v; return opt; }));
      } else if (o.type === 'range') {
        const out = el('span', {}, String(state.opts[o.key]));
        input = el('div', { style: 'display:flex;gap:10px;align-items:center' },
          el('input', { type: 'range', id, min: o.min, max: o.max, value: state.opts[o.key], style: 'flex:1', oninput: (e) => { state.opts[o.key] = Number(e.target.value); out.textContent = e.target.value; } }),
          out);
      } else {
        input = el('input', { type: o.type, id, placeholder: o.placeholder, min: o.min, value: state.opts[o.key], oninput: (e) => { state.opts[o.key] = e.target.value; } });
      }
      return el('div', { class: 'field' }, el('label', { for: id }, o.label), input, o.help ? el('div', { class: 'help' }, o.help) : null);
    });
  if (state.tool.note === 'wordNote') {
    fields.push(el('div', { class: 'field', style: 'grid-column: 1 / -1' },
      el('label', {}, state.caps.libreOffice ? 'Using LibreOffice for best results' : 'Built-in converter'),
      el('div', { class: 'help' }, state.caps.libreOffice
        ? 'LibreOffice was found on this computer, so layout, fonts and tables are kept closely. It runs offline in the background. Works for .docx, .doc, .odt, .rtf, PowerPoint and Excel files.'
        : 'Handles .docx with headings, lists, tables and pictures. For exact layouts, or for .doc, PowerPoint and Excel files, install the free LibreOffice and this app will use it automatically, still fully offline. Restart Docsafe after installing.'),
      state.caps.libreOffice ? null : el('button', { class: 'secondary small', style: 'align-self:flex-start', onclick: () => window.api.openLibreOfficeDownload() }, 'Download LibreOffice (free)')));
  }
  if (state.tool.note === 'pdfWordNote') {
    fields.push(el('div', { class: 'field tip', style: 'grid-column: 1 / -1' },
      el('label', {}, 'Have Microsoft Word? Use it for the closest match'),
      el('div', { class: 'help' }, 'Word converts PDFs on your computer and keeps layouts most faithfully. Docsafe\'s converter is here for when Word isn\'t available.'),
      el('ol', { class: 'steps' },
        el('li', {}, 'Open Word, choose ', el('b', {}, 'File › Open'), ', and pick the PDF.'),
        el('li', {}, 'When Word says it will convert the PDF into an editable document, click ', el('b', {}, 'OK'), '.'),
        el('li', {}, 'Choose ', el('b', {}, 'File › Save As'), ' and save it as a ', el('b', {}, 'Word Document (.docx)'), '.')),
      el('div', { class: 'help' }, 'Works in Word 2013 and newer, including Microsoft 365. For scanned PDFs, Docsafe\'s built-in text recognition may read more of the text.')));
  }
  box.replaceChildren(...fields);
}

// ---------- Running ----------
function setStatus(text, isError = false, spinning = false) {
  const s = $('status');
  s.className = `status${isError ? ' err' : ''}`;
  s.replaceChildren(...(spinning ? [el('span', { class: 'spinner' })] : []), text);
}

async function runRendererTool(tool, files, opts, outDir) {
  const results = [];
  for (const [fi, f] of files.entries()) {
    const bytes = await window.api.readFile(f.path);
    const prefix = files.length > 1 ? `File ${fi + 1} of ${files.length}: ` : '';
    if (tool.id === 'pdfToImages') {
      const type = opts.format === 'jpeg' ? 'image/jpeg' : 'image/png';
      const pages = await renderPages(bytes, { dpi: Number(opts.dpi), type, quality: 0.9, onPage: (n, t) => setStatus(`${prefix}rendering page ${n} of ${t}…`, false, true) });
      const ext = opts.format === 'jpeg' ? '.jpg' : '.png';
      const pad = String(pages.length).length;
      const saved = await window.api.saveImages({
        outDir, base: baseName(f.path),
        images: pages.map((p, i) => ({ name: `page-${String(i + 1).padStart(pad, '0')}`, ext, data: p.bytes })),
      });
      results.push(...saved);
    }
  }
  return results;
}

async function runPdfToWord(files, outDir) {
  const results = [];
  for (const [fi, f] of files.entries()) {
    const prefix = files.length > 1 ? `File ${fi + 1} of ${files.length}: ` : '';
    setStatus(`${prefix}reading the PDF…`, false, true);
    const job = await window.api.pdfWord.start(f.path);
    try {
      if (job.needs.length) {
        const bytes = await window.api.readFile(f.path);
        await renderSelectedPages(bytes, job.needs, async (index, png, pos, total) => {
          const need = job.needs[pos - 1];
          setStatus(need.ocr
            ? `${prefix}reading the text on scanned page ${index + 1} of ${job.numPages} (${pos} of ${total})…`
            : `${prefix}capturing pictures on page ${index + 1} of ${job.numPages}…`, false, true);
          await window.api.pdfWord.page(job.id, index, png);
        });
      }
      setStatus(`${prefix}writing the Word file…`, false, true);
      results.push(await window.api.pdfWord.finish(job.id, outDir));
    } catch (err) {
      window.api.pdfWord.cancel(job.id).catch(() => {});
      throw err;
    }
  }
  return results;
}

async function run() {
  const { tool, opts, outDir } = state;
  const paths = state.files.map((f) => f.path);
  state.busy = true;
  updateRun();
  $('results').hidden = true;
  setStatus('Working…', false, true);
  try {
    let results;
    if (tool.custom === 'arrange') {
      if (state.arranger.loading) throw new Error('Still reading pages, try again in a moment');
      results = await window.api.run('mergePages', { pages: state.arranger.pages, outDir, outName: opts.outName });
    } else if (tool.id === 'passport') {
      if (!state.editor) throw new Error('The photo is still loading');
      const images = await state.editor.export(opts.sheet, opts.cutLines, opts.preset);
      results = await window.api.saveImages({ outDir, base: baseName(paths[0]), images: images.map((i) => ({ ...i, ext: '.jpg' })) });
    } else if (tool.id === 'sign') {
      if (!state.editor) throw new Error('The PDF is still loading');
      results = await window.api.run('sign', { file: paths[0], outDir, ...state.editor.result() });
    } else if (tool.id === 'pdfToWord') {
      results = await runPdfToWord(state.files, outDir);
    } else if (tool.id === 'pdfToImages') {
      results = await runRendererTool(tool, state.files, opts, outDir);
    } else {
      const args = { ...opts, outDir };
      if (tool.multiple) args.files = paths; else args.file = paths[0];
      if (tool.id === 'compressImage') { args.maxDim = Number(opts.maxDim); args.quality = Number(opts.quality); }
      if (tool.id === 'split') args.every = Number(opts.every);
      if (tool.id === 'compressPdf' || tool.id === 'compressImage') args.targetMB = Number(opts.targetMB) || 0;
      if (tool.id === 'protectPdf') {
        if (!opts.password) throw new Error('Enter a password');
        if (opts.password !== opts.confirm) throw new Error('The two passwords are different. Type them again.');
        delete args.confirm;
        if (opts.allowPrint && opts.allowCopy && opts.allowEdit) delete args.ownerPassword;
      }
      results = await window.api.run(tool.id, args);
    }
    showResults(results);
    setStatus('');
  } catch (err) {
    setStatus(err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true);
  } finally {
    state.busy = false;
    updateRun();
  }
}

function showResults(results) {
  const items = results.map((r) => (typeof r === 'string' ? { path: r } : r));
  const box = $('results');
  const total = items.reduce((a, r) => ({ before: a.before + (r.before ?? 0), after: a.after + (r.after ?? 0) }), { before: 0, after: 0 });
  const shown = items.slice(0, 50);
  box.replaceChildren(
    el('h2', {}, `Done: ${items.length} file${items.length > 1 ? 's' : ''} saved` + (total.before ? `, ${pct(total.before, total.after)}` : '')),
    el('ul', {}, shown.map((r) => el('li', {},
      el('span', { class: 'name', title: r.path }, r.path.slice(Math.max(r.path.lastIndexOf('\\'), r.path.lastIndexOf('/')) + 1)),
      r.before ? el('span', { class: `saving${r.after >= r.before ? ' none' : ''}` }, `${fmtSize(r.before)} → ${fmtSize(r.after)}`) : null,
      r.flattened ? el('span', { class: 'saving none', title: 'Pages were turned into images to reach the size' }, 'scan style') : null,
      r.missedTarget ? el('span', { class: 'saving warn' }, 'still above target') : null,
      el('button', { class: 'secondary small', onclick: () => window.api.showInFolder(r.path) }, 'Show in folder'),
    ))),
    ...(items.length > shown.length ? [el('div', { class: 'note' }, `…and ${items.length - shown.length} more in the same folder.`)] : []),
  );
  box.hidden = false;
}
function pct(before, after) {
  if (after >= before) return 'already as small as it gets';
  return `${Math.round((1 - after / before) * 100)}% smaller`;
}

// ---------- Preview ----------
function toolArgs() {
  const { tool, opts, outDir } = state;
  if (tool.custom === 'arrange') return { pages: state.arranger.pages, outDir, outName: opts.outName };
  if (tool.id === 'split') return { ...opts, every: Number(opts.every), file: state.files[0].path, outDir };
  return null;
}
async function preview() {
  const { tool } = state;
  if (tool.custom === 'arrange' && state.arranger.loading) { setStatus('Still reading pages, try again in a moment', true); return; }
  state.busy = true;
  updateRun();
  setStatus('Preparing preview…', false, true);
  try {
    const parts = await window.api.preview(tool.custom === 'arrange' ? 'mergePages' : 'split', toolArgs());
    setStatus('');
    openPreview({
      title: tool.custom === 'arrange' ? 'Preview: combined PDF' : 'Preview: split result',
      parts,
      saveLabel: parts.length > 1 ? `Save ${parts.length} files` : 'Save PDF',
      onSave: run,
    });
  } catch (err) {
    setStatus(err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true);
  } finally {
    state.busy = false;
    updateRun();
  }
}

// ---------- Wiring ----------
$('preview').addEventListener('click', preview);
$('browse').addEventListener('click', async () => addPaths((await window.api.pickFiles(state.tool.accept, state.tool.multiple)).map((f) => f.path)));
$('drop').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('browse').click(); } });
$('run').addEventListener('click', run);
$('clear').addEventListener('click', () => { if (state.busy) return; state.files = []; state.outDirTouched = false; $('results').hidden = true; setStatus(''); renderFiles(); });
$('change-outdir').addEventListener('click', async () => {
  const dir = await window.api.pickFolder(state.outDir ?? undefined);
  if (dir) { state.outDir = dir; state.outDirTouched = true; renderFiles(); }
});
$('repo').addEventListener('click', () => window.api.openRepo());

const drop = $('drop');
['dragenter', 'dragover'].forEach((ev) => document.addEventListener(ev, (e) => {
  e.preventDefault();
  if (e.dataTransfer?.types.includes('Files')) drop.classList.add('over'); // not for page drags
}));
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) drop.classList.remove('over'); });
document.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); });
document.addEventListener('drop', (e) => {
  const paths = [...e.dataTransfer.files].map((f) => window.api.pathForFile(f)).filter(Boolean);
  if (paths.length && !state.busy) addPaths(paths);
});

window.api.capabilities().then((caps) => { state.caps = caps; if (state.tool?.note) renderOptions(); });
selectTool('merge');
// Small hook for the end-to-end smoke test (scripts/e2e-smoke.mjs).
window.__lfh = { addPaths, selectTool, preview, runPdfToWord, get arranger() { return state.arranger; } };
