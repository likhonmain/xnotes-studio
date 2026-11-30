# XNotes Studio for Obsidian (Android Tablet + S Pen + Desktop)

**XNotes Studio** brings the complete custom **XNotes MD** study workflow (Phases 1–10) directly into Obsidian as a pure TypeScript, zero-Node-dependency, mobile-first plugin (`isDesktopOnly: false`) engineered for the **Samsung Galaxy Tab S9 + S Pen** and verified on **Obsidian Desktop 1.15.1**.

---

## Core Capabilities

### 1. Drift-Free Flow-Anchored Annotations & Images
- **Zero-Drift 10-Page Reflow**: Circle an equation, write margin notes, insert a push-text or overlay image, or draw inside a writing space on Page 7 — then add 50 lines or paste pages of AI Markdown on Page 3. Every stroke, shape, image, writing space, and overlay label moves together with **0.00px drift**, and snaps back cleanly on Undo!
- **5 Anchor Modes**:
  - `CHAR` — Word & `$LaTeX$` formula snapping (`snapToWordOrMathStart`) tracking horizontal line wraps and vertical reflow.
  - `PARA` — Paragraph-line vertical tracking with automatic left/right margin reference (`horizontalAnchor`).
  - `INLINE_BLOCK` — True CodeMirror 6 `StateField` block widgets for **Push-Text Images** and **Anchored Resizable Writing Spaces** that physically split Markdown above & below.
  - `EMBED_IMAGE` — Automatically locks S Pen annotations drawn over native Obsidian `![[image.png]]` embeds.
  - `FIXED` — Unpinned document coordinate when toggled via **Pin / Unpin to text**.
- **Smart Binding**: Multi-stroke handwriting clustering (`2500ms` / `140px`), image-overlay stroke inheritance, writing-space stroke capture, multi-tab exactly-once mapping guard, and external-edit content-fingerprint recovery (`reconcileDocAnchors`).
- **Clean Markdown Files**: Zero HTML/metadata pollution in your `.md` notes — all annotations persist in compact JSON sidecars (`.xnotes-studio/`) that auto-follow note renames & deletes.

### 2. Samsung Galaxy Tab S9 S Pen + Dual Input Philosophy
- **S Pen Hardware Integration**:
  - Pressure-sensitive smooth fountain/ballpoint pen, translucent under-ink highlighter (with straight-line snap), geometric shapes (Line, Arrow, Rectangle, Ellipse), Whole-Stroke & Precision Point Erasers, Freehand Lasso, and Laser Pointer.
  - Ultra-low-latency dual-canvas pipeline (`desynchronized: true` + `pointerrawupdate` + `getCoalescedEvents()`).
  - Battle-tested `StylusButtonLatch` supporting Samsung Galaxy Tab S9 air-hover barrel press, One UI split contact segments, tail erasers, and optional **Hover-Click Eraser Toggle** fallback.
  - Preemptive hover palm rejection (`xnotes-pen-hover`): S Pen draws immediately while fingers scroll Obsidian natively at 120Hz.
- **Lasso S Pen vs. Finger Separation**: S Pen lassoes ink and taps images; finger scrolls smoothly, 1-taps images to select/resize/crop/move, and taps Markdown text to edit without disturbing drawings.

### 3. Dual Image Modes & Resizable Writing Spaces
- **Push-Text (Inline Block) Images** & **Overlay (Floating) Images** from device gallery, clipboard paste, or vault picker.
- 1-tap select (finger or S Pen), proportional corner resize, non-destructive interactive **Crop Modal**, Left/Center/Right alignment, vertical paragraph drag (carrying overlay strokes!), and **1-tap Push-Text ↔ Overlay conversion**.
- **Anchored Resizable Writing Spaces**: Plain / Ruled / Grid / Dot patterns, drag-to-resize grip pill, `×` remove button, and automatic S Pen stroke capture.

### 4. AI Markdown + LaTeX Suite, Format Bar & Style Presets
- **AI Markdown Normalizer**: Auto-normalizes `\[...\]`, `\(...\)`, single-line `$$` in lists, TeX `%` comments, asymmetric `$ x^2$`, KaTeX aliases (`\lt`, `\gt`, `\impliedby`, `\ohm`, `\colon`, `\Box`, `\Diamond`, `\sout`, `\phase`, `\newline`), and `<br>` tags on paste — keeping code blocks, inline code, `\\`, and currency (`$5 and $10`) completely safe.
- **Keyboard-Safe Floating Text Format Bar**: Never collapses the Android soft keyboard! Bold, Italic, Underline, Strike, Highlight, Inline Code, `$Math$`, `$$Display$$`, Headings (`H1–H6`), Text/Highlight colors, Alignment, Lists/Callouts, Font Scale `-`/`+`, 1-tap Paste AI MD, Writing Space, Images, Select All, Copy MD.
- **Floating Customizable Text Style Presets Bar**: Tap to style the entire current line (without selecting text, preserving `#`/`-`/`>` prefixes!) or selection, with strict `"Default = leave unchanged"` semantics, plus full Create/Edit/Reorder/Delete/Reset modals.

### 5. Paper Colors, Margins, Study Typography, TOC & Selective Export
- **This Note / All Notes Paper Switcher**: White, Cream, Sepia, Mint, Slate Dark, OLED Black, or Custom color + Plain/Ruled/Grid/Dots pattern, with **paper-luminance auto-contrast** (crisp dark prose, callouts, and code chips on light paper even in Obsidian Dark Mode!).
- **Margins & Study Typography**: Tight/Normal/Wide/Study margin presets + slider, line spacing (`1×–2×`), distinct Heading & MathJax Equation colors, virtual page dividers.
- **Notewise/XNotes Floating Page-Jump Pill** (`current / total` + Go-to-Page dialog + Scale reset), **Auto-TOC Modal**, and **Selective Export** (page-range parser `2-5, 8`, Printable Vector-Annotated HTML/PDF, and High-Res PNG sheets).

---

## Building, Testing & Deploying

```powershell
# Install dependencies
npm install

# Type-check & build production bundle (main.js)
npm run build

# Run automated Vitest unit & CM6 integration tests
npm test

# Deploy to local Desktop Obsidian vault
npm run deploy
```

---

## Installing on Samsung Galaxy Tab S9 (Obsidian Android)

Copy these **3 files** from this repo:
- `main.js`
- `manifest.json`
- `styles.css`

Into your Obsidian vault on your Galaxy Tab S9 at:
```text
<Your Vault Folder>/.obsidian/plugins/xnotes-studio/
```

Then in Obsidian on your Galaxy Tab S9:
1. Open **Settings → Community plugins** and ensure Restricted Mode is turned off.
2. Enable **XNotes Studio**.
3. (Optional) Under **Settings → XNotes Studio**, choose your preferred **S Pen side-button action** (`Hold to Erase` or `Hover-Click Toggle Eraser`) and **Sidecar storage location** (`Hidden vault folder (.xnotes-studio)` for Syncthing/Drive/FolderSync, or `Visible vault folder (xnotes-annotations)` for default Obsidian Sync).
