const { contextBridge, ipcRenderer, webUtils } = require('electron');

async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

contextBridge.exposeInMainWorld('api', {
  pickFiles: (kind, multiple = true) => call('pick-files', { kind, multiple }),
  describeFiles: (paths) => call('describe-files', paths),
  pickFolder: (defaultPath) => call('pick-folder', defaultPath),
  pathForFile: (file) => webUtils.getPathForFile(file),
  run: (tool, args) => call('run-tool', tool, args),
  preview: (tool, args) => call('preview-tool', tool, args),
  readFile: (p) => call('read-file', p),
  imagePreview: (p, opts) => call('image-preview', p, opts),
  segmentPerson: (bytes) => call('segment-person', bytes),
  saveImages: (args) => call('save-images', args),
  showInFolder: (p) => call('show-in-folder', p),
  openRepo: () => call('open-repo'),
  openOfficialLink: (url) => call('open-official-link', url),
  openLibreOfficeDownload: () => call('open-libreoffice-download'),
  capabilities: () => call('capabilities'),
  pdfWord: {
    start: (file) => call('pdfword-start', file),
    page: (id, index, image) => call('pdfword-page', { id, index, image }),
    finish: (id, outDir) => call('pdfword-finish', { id, outDir }),
    cancel: (id) => call('pdfword-cancel', id),
  },
});
