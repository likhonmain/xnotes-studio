# XNotes Studio for Obsidian

**XNotes Studio** brings the full **XNotes MD** study & annotation experience directly into **Obsidian** — engineered specifically for **Android tablets with S Pen (Samsung Galaxy Tab S9)** and **Desktop** (`isDesktopOnly: false`).

Annotate Markdown & LaTeX notes with your S Pen, insert push-text or floating images and resizable writing spaces, normalize AI-generated Markdown/LaTeX on paste, and keep **every drawing, circle, margin note, image, and writing space permanently locked to its exact text** with **zero drift** even when you add pages above it.

---

## Key Features

- **Drift-Free Flow Anchoring (Zero Drift Across Multi-Page Edits)**:
  - Circle an equation, write margin notes, drop an image, or draw inside a writing space on Page 7 — then add 50 lines or paste pages on Page 3. Everything moves together with its exact anchored paragraph/word/equation and snaps back cleanly on Undo.
  - Supports 5 anchor modes: `CHAR` (words & `$LaTeX$` formulas), `PARA` (left/right margin notes & overlay images), `INLINE_BLOCK` (Push-Text Images & Writing Spaces), `EMBED_IMAGE` (strokes drawn over native `![[image.png]]` embeds), and `FIXED` (unpinned toggle).
  - Clean `.md` files — annotations are saved in sidecar JSON files (`.xnotes-studio/`) that follow note renames & deletes automatically.
- **Samsung Galaxy Tab S9 S Pen & Dual Input**:
  - Pressure-sensitive Pen, under-ink Highlighter (with straight-line snap), Shapes (Line, Arrow, Rectangle, Ellipse), Whole-Stroke & Precision Point Erasers, Freehand Lasso, and Laser Pointer.
  - Low-latency dual-canvas rendering (`desynchronized` + `pointerrawupdate` + `getCoalescedEvents()`).
  - S Pen side-button support (`Hold to Erase`, `Hover-Click Toggle Eraser`, or `Hold for Lasso`) + preemptive hover palm rejection (S Pen draws while fingers scroll Obsidian natively at 120Hz).
  - Lasso S Pen vs. Finger separation: S Pen selects drawings; finger scrolls, 1-taps images to edit, and taps Markdown to type without disturbing ink.
- **Dual Image Modes & Resizable Writing Spaces**:
  - **Push-Text (Inline Block)** & **Overlay (Floating)** images from device gallery, clipboard, or vault picker — 1-tap select, proportional resize, non-destructive Crop modal, Left/Center/Right align, vertical paragraph drag (carrying overlay strokes), and 1-tap Push-Text ↔ Overlay conversion.
  - **Writing Spaces** (Plain / Ruled / Grid / Dot) with drag-to-resize grip pill, `×` remove button, and automatic S Pen stroke capture.
- **AI Markdown + LaTeX Power Suite & Floating Bars**:
  - Auto-normalizes `\[...\]`, `\(...\)`, single-line `$$` in lists, `%` comments, asymmetric `$ x $`, KaTeX aliases (`\lt`, `\gt`, `\impliedby`, `\ohm`, `\colon`, `\Box`, `\Diamond`, `\sout`, `\phase`, `\newline`), and `<br>` tags on paste while protecting code blocks, `\\`, and currency.
  - Keyboard-safe floating **Text Format Bar** & **Customizable Text Style Presets Bar** (1-tap line styling without selecting text; never closes the Android soft keyboard).
- **Study Paper, Navigation & Selective Export**:
  - **This Note / All Notes** Paper Color & Pattern switcher with paper-luminance auto-contrast (crisp dark prose, callouts, and code chips on White/Cream paper even in Dark Mode), Margins, Line Spacing (`1×–2×`), Heading & MathJax Equation colors, Floating **Page-Jump Pill** (`current / total` + Go-to-Page), Auto-TOC, and **Selective Export** (`2-5, 8` → printable vector HTML/PDF or PNG).

---

## How to Install

### Option 1: Install via BRAT (Recommended for Galaxy Tab S9 Android & Desktop)

The fastest way to install and get one-tap updates directly inside Obsidian on Android or Desktop:

1. In Obsidian, go to **Settings → Community plugins** and turn off **Restricted mode**.
2. Browse Community plugins, install **BRAT** (*Obsidian42 - BRAT*), and enable it.
3. Open **Settings → BRAT** and tap **Add Beta plugin**.
4. Paste this repository URL:
   ```text
   https://github.com/likhonmain/xnotes-studio
   ```
5. Tap **Add Plugin** — BRAT downloads `main.js`, `manifest.json`, and `styles.css` straight from the latest [GitHub Release](https://github.com/likhonmain/xnotes-studio/releases/latest) automatically.
6. Go to **Settings → Community plugins** and toggle **XNotes Studio** **ON**.

---

### Option 2: Manual Install from the Release Page (Android Tablet & Desktop)

1. Open the **[Latest Release](https://github.com/likhonmain/xnotes-studio/releases/latest)** page.
2. Download the **3 plugin files** from **Assets**:
   - `main.js`
   - `manifest.json`
   - `styles.css`
3. Open your Obsidian vault folder (on Galaxy Tab S9 use **My Files** with **Show hidden system files** enabled):
   ```text
   <Your Vault>/.obsidian/plugins/xnotes-studio/
   ```
   *(Create the `plugins` and `xnotes-studio` folders if they do not exist yet.)*
4. Copy `main.js`, `manifest.json`, and `styles.css` into that `xnotes-studio` folder.
5. Restart Obsidian (or tap **Reload** in Community plugins), go to **Settings → Community plugins** (with Restricted mode turned off), and enable **XNotes Studio**.

---

### Recommended Settings for Galaxy Tab S9 + S Pen

Open **Settings → XNotes Studio**:
- **Finger draws ink**: `OFF` (S Pen draws; finger scrolls & edits Markdown smoothly)
- **S Pen side-button action**: `Hold to Erase` (switch to `Hover-Click Toggle Eraser` if your Android WebView intercepts held barrel drags)
- **Auto-anchor ink & images to text**: `ON`
- **Annotation sidecar location**:
  - `Hidden vault folder (.xnotes-studio)` — invisible in File Explorer; syncs with Syncthing, FolderSync, Drive, or Git
  - `Visible vault folder (xnotes-annotations)` — also syncs with standard Obsidian Sync

---

## Building from Source

```powershell
npm install
npm run build   # Type-checks and bundles main.js
npm test        # Runs Vitest unit & CodeMirror 6 integration tests
```
