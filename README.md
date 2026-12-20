# Docsafe

Everyday PDF, photo and document tools that run **entirely on your computer**.
No uploads, no accounts, no ads, no internet connection needed.

Most "free PDF tools" websites ask you to upload your passport scan, tax return or
contract to a server you know nothing about. This app does the same jobs offline.

![Combine PDFs](docs/screenshot.png)

![Passport photo](docs/passport.png)

## What it does

| Tool | Notes |
| --- | --- |
| **Combine PDFs** | Join PDFs in any order. Photos and scans can be mixed in. |
| **Split PDF** | Every page, every N pages, by ranges (`1-3, 5, 8-`), or extract chosen pages. |
| **Compress PDF** | Shrinks the photos inside a PDF and keeps text sharp. A "Maximum" mode flattens pages to images for scans. |
| **Compress photos** | JPG, PNG, WebP, HEIC and more. Resize, pick quality, convert format. Removes GPS location and camera details by default. |
| **Passport photo** | Crop to passport and visa sizes (35×45 mm, 2×2 in, Canada, China, Malaysia and more) with head-size guides. Saves the photo at 300 dpi plus a 4×6 in or A4 print sheet with cut lines. |
| **Photos to PDF** | One photo per page, A4 or original size. |
| **PDF to Word** | Text, headings and paragraphs become an editable `.docx`. Complex layouts may need tidying. Scanned PDFs (no text layer) are not supported yet. |
| **Word to PDF** | `.docx` works out of the box. If [LibreOffice](https://www.libreoffice.org/) is installed, the app uses it automatically (still offline) for exact layouts and for `.doc`, `.odt`, `.rtf`, PowerPoint and Excel files. |
| **PDF to images** | PNG or JPG at screen, standard or print resolution. |

Output files are saved next to the originals (or a folder you choose) and never overwrite anything.

## Privacy, and how it is enforced

Not having a server is the main feature, so the app enforces it in code rather than by promise:

- Every network request from the app's windows is cancelled in the main process (`src/main/main.mjs`, `blockNetwork`). Only local `file:`, `data:` and `blob:` URLs load.
- A strict Content Security Policy in the UI allows only files shipped with the app.
- Chromium background services (component updates, spell-check dictionary downloads, domain reliability pings) are switched off at startup.
- No telemetry, no crash reporting, no auto-update.
- The UI runs sandboxed with context isolation and no Node.js access. It can only call the small set of functions in `src/preload/preload.cjs`.

You can verify it yourself: the code is small, and the app works the same with your network unplugged.

## Download

Get the Windows installer or the portable `.exe` from the [Releases](https://github.com/JunK4i/docsafe/releases) page.
Builds are not code-signed yet, so Windows SmartScreen may say "Windows protected your PC". Click **More info** then **Run anyway**.

## Build from source

Requires Node.js 22+.

```bash
npm install
npm start          # run the app
npm test           # unit tests for every tool
npm run dist:win   # build the Windows installer and portable exe into dist/ (run on Windows)
```

End-to-end smoke test (drives the real app over the DevTools protocol):

```bash
npx electron . --remote-debugging-port=9333 &
npm run test:e2e
```

## How it works

| Job | Library |
| --- | --- |
| Combine, split, build PDFs | [pdf-lib](https://github.com/Hopding/pdf-lib) |
| Image processing and PDF image recompression | [sharp](https://sharp.pixelplumbing.com/) (libvips) |
| Read PDF text, render pages | [PDF.js](https://github.com/mozilla/pdf.js) |
| Read `.docx` | [mammoth](https://github.com/mwilliamson/mammoth.js), printed to PDF by Electron's own Chromium |
| Write `.docx` | [docx](https://github.com/dolanmiu/docx) |

## Roadmap ideas

- OCR for scanned PDFs (Tesseract, offline)
- Rotate, reorder and delete pages with thumbnails
- Add or remove PDF passwords
- macOS and Linux builds

Contributions are welcome.

## License

[MIT](LICENSE)
