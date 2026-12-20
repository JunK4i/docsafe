<p align="center">
  <img src="build/icon.png" width="96" alt="Docsafe icon" />
</p>

<h1 align="center">Docsafe</h1>

<p align="center">
  <strong>Private, offline PDF and photo tools for Windows, macOS and Linux.</strong><br />
  Merge, split, compress, convert, sign and password-protect PDFs, and crop passport photos, without uploading your documents anywhere.
</p>

<p align="center">
  <a href="https://github.com/JunK4i/docsafe/releases/latest"><b>⬇ Download for Windows, Mac or Linux</b></a>
  ·
  <a href="https://github.com/JunK4i/docsafe/releases/download/v0.2.0/docsafe-30s-landscape.mp4">Demo video</a>
  ·
  <a href="#install">Install guide</a>
  ·
  <a href="#privacy-you-can-verify">Privacy</a>
  ·
  <a href="#virus-scans">VirusTotal scans</a>
  ·
  <a href="CODE_SIGNING.md">Code signing policy</a>
</p>

<p align="center"><a href="https://github.com/JunK4i/docsafe/releases/download/v0.2.0/docsafe-30s-landscape.mp4"><img src="docs/demo.gif" width="800" alt="30-second Docsafe demo: the tools, all working offline" /></a></p>

<p align="center"><a href="https://github.com/JunK4i/docsafe/releases/download/v0.2.0/docsafe-30s-landscape.mp4"><b>▶ Watch the 30-second demo</b></a> (MP4, 37 MB)</p>

> [!WARNING]
> **On a Mac? macOS will block Docsafe the first time you open it.** The Mac version isn't notarized by Apple yet,
> so macOS says it *can't verify* the app. This is expected and you only need to get past it once: open
> **System Settings › Privacy & Security**, scroll down, click **Open Anyway** next to the Docsafe message, then
> click **Open**. Apple explains these steps in **[Open apps safely on your Mac](https://support.apple.com/en-sg/102445)**.
> See [Install on macOS](#macos) for details.

---

## Why Docsafe?

Your passport scan, payslips, tax forms, lease and bank statements are exactly the files people
upload to random "free PDF tools" websites. Those sites keep copies, show ads, cap file sizes and
sometimes ask for an account.

**Docsafe does the same jobs on your own computer.** Nothing is uploaded, ever. It works on a plane,
behind a company firewall, or with the Wi-Fi switched off.

- 🔒 **100% offline.** Network access is blocked inside the app itself, not just promised.
- 🆓 **Free and open source.** MIT licensed, no ads, no sign-up, no watermarks, no file-size limits.
- ⚡ **Fast.** No waiting for uploads and downloads. Batch many files at once.
- 🧭 **Simple.** Drop files in, pick an option, click one button. Results are saved next to your originals and never overwrite them.

## Features

### 📄 PDF tools
| | |
| --- | --- |
| **Combine PDFs** | Join PDFs, then see every page as a thumbnail: drag pages into any order, rotate or remove them. Mix in photos or phone scans and they become pages too. Preview the final PDF before saving. |
| **Split PDF** | Every page as its own file, every N pages, by ranges like `1-3, 5, 8-`, or pull out just the pages you need. Preview every resulting file before saving. |
| **Compress PDF** | Shrinks the pictures inside your PDF (JPEG, PNG, CMYK and more) and removes leftover data, while keeping text sharp and searchable. Five levels from Light to Extreme, plus *Scan style* for scanned documents. Need it under an upload limit? Enter a size like 2 MB and Docsafe tries stronger settings until it fits. Optional black-and-white mode. |
| **Sign PDF** | Draw your signature with a mouse, pen or finger, type it in a handwriting font, or use a photo of it (the white paper is made see-through). Drag and resize it on a page preview, put it on as many pages as you need, and save a signed copy. This is a visual signature, like signing a printout. It is not a certificate-based digital signature. |
| **Add a password** | Lock PDFs with a password using AES-256 encryption. Optionally block printing, copying or changes, with a separate permissions password. |
| **Remove a password** | Save a copy of a protected PDF that opens without a password. You need to know the password: Docsafe doesn't crack PDFs. |

![Docsafe combining PDFs](docs/screenshot.png)

### 🖼️ Photo tools
| | |
| --- | --- |
| **Compress photos** | Make photos small enough for email and upload forms. Resize, set quality, convert to JPG, WebP or PNG, or just enter a target size and let Docsafe pick the best quality that fits. iPhone photos come out as JPGs that any website accepts. |
| **Removes hidden data** | GPS location and camera details are stripped by default, so a photo doesn't reveal where you live. |
| **Passport photo** | Crop a photo to your country's official size with on-screen head and chin guides, and see that country's requirements as you go. Saves the exact online upload file, a 300 dpi print photo, plus a 4×6 in (or A4) print sheet with cut lines. Print it at any photo kiosk for a fraction of a studio's price. Optionally replace the background with plain white or light grey (or the colour your country asks for): a portrait-matting model bundled with the app finds you in the photo, on your computer. |
| **Photos to PDF** | Turn receipts, IDs or whiteboard shots into one tidy PDF, one photo per page. Fit them on A4 pages with margins, or keep each page the size of its photo. |
| **iPhone and iPad photos** | Every photo tool opens the HEIC photos iPhones and iPads take, on Windows, Mac and Linux, with nothing extra to install. Use them as they are, or turn them into JPGs that any website or app accepts. |

Countries included, each with its official requirements, tips and a link to the government source:
**Singapore** (ICA online file at exactly 400×514 px), **Malaysia**, **United Kingdom**, **United States** (2×2 in, 1200×1200 px under 240 KB),
**India** (630×810 px), **Australia**, **Canada**, **Hong Kong** and **China**, plus **Schengen/EU**. Where a country has an online upload spec,
Docsafe saves a file at the exact pixel size and within the file-size limit, alongside the print version.

![Passport photo tool](docs/passport.png)

### 🔁 Convert
| | |
| --- | --- |
| **PDF to Word** | Get an editable `.docx` that keeps fonts, sizes, colours, bold and italic, headings, bullet and numbered lists, ruled tables, photos and diagrams. Scanned pages are read with built-in, offline text recognition (OCR). Have Microsoft Word? [It converts even more faithfully](#best-pdf--word-results-use-microsoft-word). |
| **Word to PDF** | Convert `.docx` instantly. If the free [LibreOffice](https://www.libreoffice.org/download/download-libreoffice/) is installed, Docsafe uses it automatically (still offline) for pixel-perfect layouts and to convert `.doc`, `.odt`, `.rtf`, PowerPoint and Excel files too. |
| **PDF to images** | Save each page as PNG or JPG at screen, standard or print quality. |

## Install

Docsafe runs on **Windows 10 and 11 (64-bit)**, **macOS 12 Monterey or newer** (Apple silicon and Intel)
and **64-bit Linux**. Every download is on the [latest release](https://github.com/JunK4i/docsafe/releases/latest),
and every version has the same features.

| You have | Download |
| --- | --- |
| Windows | `Docsafe-<version>-win-x64-setup.exe` ([or the portable one](#windows)) |
| Mac with Apple silicon (M1 or newer) | `Docsafe-<version>-mac-arm64.dmg` |
| Mac with an Intel processor | `Docsafe-<version>-mac-x64.dmg` |
| Linux | `Docsafe-<version>-linux-x86_64.AppImage`, or `Docsafe-<version>-linux-amd64.deb` for Ubuntu and Debian |

Not sure which Mac you have? Choose **Apple menu › About This Mac**: it says *Chip: Apple M…* or *Processor: Intel*.

### Windows

There are two Windows downloads. Both are the same app; they only differ in how it gets onto your PC:

| | **Setup** (recommended) | **Portable** |
| --- | --- | --- |
| File | `Docsafe-<version>-win-x64-setup.exe` | `Docsafe-<version>-win-x64-portable.exe` |
| What it is | An installer that puts Docsafe on your PC | The whole app in one file. Nothing to install |
| How you open it | From the Start menu, like any other app | Double-click the file wherever you saved it |
| Starts up | Quickly | A few seconds slower, because it unpacks itself each time |
| Admin rights | Not needed (installs just for your account) | Not needed |
| Removing it | **Settings → Apps → Docsafe → Uninstall** | Delete the file |
| Choose it if | You'll use Docsafe on this PC | You want to try it out, can't install apps, or want to carry it on a USB stick |

Not sure? Pick **Setup**.

#### Setup
1. Download `Docsafe-<version>-win-x64-setup.exe` from the latest release.
2. Double-click it. If Windows shows **"Windows protected your PC"**, click **More info → Run anyway** (see the note below).
3. Choose where to install, click **Install**, then open **Docsafe** from the Start menu.

#### Portable
1. Download `Docsafe-<version>-win-x64-portable.exe` from the latest release.
2. Move it somewhere you'll find it again, for example `Documents` or a USB stick.
3. Double-click it to run Docsafe. If Windows shows **"Windows protected your PC"**, click **More info → Run anyway**.

To remove the portable version, delete the file. Windows also keeps a small Docsafe cache folder at
`%APPDATA%\Docsafe`, which you can delete as well.

> **About the SmartScreen warning:** current builds aren't code-signed yet, so Windows warns about them.
> Docsafe has applied to [SignPath Foundation](https://signpath.org/) for free code signing, and releases will be
> signed automatically once that's approved. Meanwhile, every release is built from this repository by GitHub
> Actions and [scanned by VirusTotal](#virus-scans).

### macOS

> [!IMPORTANT]
> **macOS blocks Docsafe the first time you open it. That's expected.** Mac builds aren't notarized by Apple yet
> (notarization needs a paid Apple developer account), so macOS shows *"Apple could not verify Docsafe is free of
> malware"*. Follow step 4 below once and it opens normally from then on. Apple's own guide:
> **[Open apps safely on your Mac](https://support.apple.com/en-sg/102445)**. Every release is built in the open from this repository by
> GitHub Actions, so you can check exactly what you're running.

1. Download the `.dmg` for your Mac from the latest release and open it.
2. Drag **Docsafe** into the **Applications** folder.
3. Open Docsafe from Applications. macOS shows the warning above: click **Done**.
4. Open **System Settings › Privacy & Security**, scroll down to **Security**, and click **Open Anyway** next to
   *"Docsafe" was blocked*. Enter your Mac password if asked, then click **Open**.

If macOS instead says Docsafe *is damaged and can't be opened*, it is the same missing notarization. Run this once in Terminal, then open it again:

```bash
xattr -dr com.apple.quarantine /Applications/Docsafe.app
```

To remove it, drag Docsafe from Applications to the Bin. Its cache folder is `~/Library/Application Support/Docsafe`.

### Linux
**AppImage** (any distribution): make it executable, then run it.

```bash
chmod +x Docsafe-*.AppImage
```

```bash
./Docsafe-*.AppImage
```

Some distributions need `libfuse2` installed to run AppImages (on Ubuntu 22.04 and newer: `sudo apt install libfuse2`).

**Ubuntu / Debian**: install the `.deb`, then open Docsafe from your app menu.

```bash
sudo apt install ./Docsafe-*.deb
```

### Virus scans
Every download is checked by [VirusTotal](https://www.virustotal.com/), which runs it past about 70 antivirus
engines. The release workflow uploads the files automatically and adds a results table, with links, to the
[release notes](https://github.com/JunK4i/docsafe/releases/latest).

Reports for v0.1.1, where no engine flagged either file:
[Setup](https://www.virustotal.com/gui/file/dbad9f7ce9adef0f55393fec0845ba4e96108d8139b49edc81c442b57894c93d) ·
[Portable](https://www.virustotal.com/gui/file/1cf5d1fbebcf1088178de49d6f44238bf652f4216945204edb8989aa90612490)

You can also check a file yourself: drag the downloaded `.exe` onto [virustotal.com](https://www.virustotal.com/)
and compare its SHA-256 with the one in the release notes.

### Optional: install LibreOffice for best Word → PDF
Docsafe converts `.docx` on its own. For exact layouts, or for `.doc`, PowerPoint and Excel files, install
[LibreOffice](https://www.libreoffice.org/download/download-libreoffice/) (free). Docsafe detects it automatically, no setup needed.

**[⬇ Download LibreOffice](https://www.libreoffice.org/download/download-libreoffice/)** (choose the version for your system, install it, then restart Docsafe).
On Linux you can also install it from your package manager, for example `sudo apt install libreoffice-writer`.

### Best PDF → Word results: use Microsoft Word
If you have Microsoft Word (2013 or newer, including Microsoft 365), it gives the closest match to the
original layout. Docsafe's own converter is the fallback for when Word isn't available.

1. Open Word and choose **File › Open**, then pick the PDF.
2. Word says it will convert the PDF into an editable Word document. Click **OK**.
3. Check the result, then choose **File › Save As** and save it as a **Word Document (.docx)**.

Complex pages may still need tidying in either tool. For scanned PDFs, try Docsafe too: its built-in
text recognition may read more of the text.

## Privacy you can verify

Not having a server is the whole point, so Docsafe enforces it in code:

- **All network requests are cancelled** for every window in the app (`blockNetwork` in [`src/main/main.mjs`](src/main/main.mjs)). Only local files load.
- A strict **Content Security Policy** stops the interface from loading anything that isn't shipped with the app.
- Chromium's **background services are switched off**: component updates, spell-check downloads and reliability pings.
- **No telemetry, no analytics, no crash reports, no auto-updater.**
- Every download is **built in the open** by GitHub Actions from this repository and **[scanned by VirusTotal](#virus-scans)**.
- The interface runs **sandboxed** with no direct access to your files or system. It can only call a handful of functions in [`src/preload/preload.cjs`](src/preload/preload.cjs).

Want proof? Unplug your network and use it. Everything still works.

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/)
(application in progress). See the full [code signing policy](CODE_SIGNING.md) for what is signed, who approves
signing, and the privacy policy.

## Known limitations

- **PDF to Word** flows text top to bottom, so multi-column pages and text boxes come out as single-column text. Tables are recognised when they have ruled lines; tables without lines come out as text. Diagrams and charts become pictures. For the closest match, [use Microsoft Word](#best-pdf--word-results-use-microsoft-word).
- **Text recognition** for scanned pages reads English. Handwriting and low-quality scans may come out with mistakes.
- **Passport photo** background replacement works best on a head-and-shoulders photo against a fairly plain background. Check the edges around your hair before you submit, and retake the photo against a plain wall if they look wrong.
- **Sign PDF** adds a visual signature only. It doesn't add a certificate-based (cryptographic) signature, so it can't prove who signed or show later changes.
- Password-protected PDFs need the password removed (with **Remove a password**) before the other tools can open them.

## Roadmap

- [x] OCR for scanned PDFs (offline, with Tesseract)
- [x] Add or remove PDF passwords, and e-sign
- [x] Background removal for passport photos
- [x] macOS and Linux builds
- [ ] Notarized macOS builds

Ideas and pull requests are welcome. Please [open an issue](https://github.com/JunK4i/docsafe/issues).

## Build from source

Requires [Node.js](https://nodejs.org/) 22 or newer.

```bash
git clone https://github.com/JunK4i/docsafe.git
cd docsafe
npm install
npm start          # run the app
npm test           # unit tests for every tool
npm run dist:win   # Windows installer and portable exe into dist/ (run on Windows)
npm run dist:mac   # macOS .dmg and .zip for this Mac's processor (run on a Mac)
npm run dist:linux # Linux AppImage and .deb (run on Linux)
```

End-to-end smoke test, which drives the real app:

```bash
npx electron . --remote-debugging-port=9333 &
npm run test:e2e
```

### Built with
[Electron](https://www.electronjs.org/) ·
[pdf-lib](https://github.com/Hopding/pdf-lib) (combine, split, build PDFs) ·
[sharp](https://sharp.pixelplumbing.com/) (images and PDF image compression) ·
[PDF.js](https://github.com/mozilla/pdf.js) (read and render PDFs) ·
[mammoth](https://github.com/mwilliamson/mammoth.js) and [docx](https://github.com/dolanmiu/docx) (Word files) ·
[tesseract.js](https://github.com/naptha/tesseract.js) (offline text recognition) ·
[qpdf](https://github.com/qpdf/qpdf) via [qpdf-wasm](https://github.com/neslinesli93/qpdf-wasm) (PDF passwords) ·
[ONNX Runtime Web](https://onnxruntime.ai/) and [MODNet](https://github.com/ZHKKKe/MODNet) (passport photo backgrounds) ·
[libheif](https://github.com/strukturag/libheif) via [heic-decode](https://github.com/catdad-experiments/heic-decode) (iPhone HEIC photos)

### Bundled model size
The passport background tool uses MODNet, a portrait-matting model (Apache-2.0), stored at
[`src/main/models/modnet.onnx`](src/main/models/). It is the 16-bit version, **13 MB**, and runs with ONNX Runtime's
WebAssembly engine (another **15 MB**). Together they add about 28 MB to the app. The 8-bit version is half the
size but left holes in people in testing, so it isn't used.

## License

[MIT](LICENSE). Free for personal and commercial use.
