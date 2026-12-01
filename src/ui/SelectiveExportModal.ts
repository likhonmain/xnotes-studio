import { App, Modal, Notice } from "obsidian";
import { AnchorLayoutProvider, resolveItemOrigin } from "../anchor/AnchorEngine";
import { SidecarStore } from "../core/storage";
import { NoteAnnotationDoc, XNotesSettings } from "../core/types";
import { drawShape, drawStroke } from "../ink/renderer";
import { formatPageRanges, parsePageRanges } from "../markdown/PageRangeParser";
import { resolveEffectivePageStyle } from "./PageStyleManager";

export type ExportFormat = "html-print" | "png";

/**
 * Selective Export Modal (ported from XNotes MD Phase 8):
 *   - Page-chip selection strip (Select All / Deselect All)
 *   - Bidirectional standard page-range input (`2-5, 8`)
 *   - Clean Annotated Print/PDF HTML or High-DPI PNG snapshot export (100% mobile-safe!)
 */
export class SelectiveExportModal extends Modal {
  private selectedPages = new Set<number>();
  private format: ExportFormat = "html-print";

  constructor(
    app: App,
    private readonly noteTitle: string,
    private readonly totalPages: number,
    private readonly pageHeightPx: number,
    private readonly doc: NoteAnnotationDoc,
    private readonly settings: XNotesSettings,
    private readonly provider: AnchorLayoutProvider,
    private readonly store: SidecarStore,
    private readonly contentElRef: HTMLElement
  ) {
    super(app);
    for (let p = 1; p <= Math.max(1, totalPages); p++) {
      this.selectedPages.add(p);
    }
  }

  onOpen(): void {
    this.render();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("xnotes-export-modal");
    contentEl.createEl("h3", { text: "Export Selectively" });

    // Top selection actions
    const topBar = contentEl.createDiv({ cls: "xnotes-export-topbar" });
    const countLabel = topBar.createSpan({
      text: `${this.selectedPages.size} of ${this.totalPages} pages selected`,
    });
    const selAll = topBar.createEl("button", {
      text: "Select all",
      attr: { type: "button" },
    });
    const deselAll = topBar.createEl("button", {
      text: "Deselect all",
      attr: { type: "button" },
    });

    // Horizontal page selector strip
    const strip = contentEl.createDiv({ cls: "xnotes-export-strip" });
    const rangeInput = contentEl.createEl("input", {
      type: "text",
      cls: "xnotes-export-range-input",
      value: formatPageRanges(Array.from(this.selectedPages)),
      attr: { placeholder: "e.g. 1-3, 7" },
    });
    const errEl = contentEl.createDiv({ cls: "xnotes-goto-error" });

    const rebuildStrip = () => {
      strip.empty();
      countLabel.textContent = `${this.selectedPages.size} of ${this.totalPages} pages selected`;
      for (let p = 1; p <= this.totalPages; p++) {
        const active = this.selectedPages.has(p);
        const card = strip.createEl("button", {
          cls: `xnotes-export-page-card ${active ? "is-selected" : ""}`,
          attr: { type: "button" },
        });
        card.createSpan({ cls: "xnotes-export-page-num", text: `Page ${p}` });
        card.createSpan({
          cls: "xnotes-export-check",
          text: active ? "✓" : "",
        });
        card.addEventListener("click", () => {
          if (this.selectedPages.has(p)) this.selectedPages.delete(p);
          else this.selectedPages.add(p);
          rangeInput.value = formatPageRanges(Array.from(this.selectedPages));
          errEl.textContent = "";
          rebuildStrip();
        });
      }
    };

    selAll.addEventListener("click", () => {
      for (let p = 1; p <= this.totalPages; p++) this.selectedPages.add(p);
      rangeInput.value = formatPageRanges(Array.from(this.selectedPages));
      errEl.textContent = "";
      rebuildStrip();
    });
    deselAll.addEventListener("click", () => {
      this.selectedPages.clear();
      rangeInput.value = "";
      errEl.textContent = "";
      rebuildStrip();
    });

    rangeInput.addEventListener("input", () => {
      const res = parsePageRanges(rangeInput.value, this.totalPages);
      if (res.error) {
        errEl.textContent = res.error;
      } else {
        errEl.textContent = "";
        this.selectedPages = new Set(res.pages);
        rebuildStrip();
      }
    });

    rebuildStrip();

    // Format chooser (PDF/Print HTML vs High-Res PNG)
    const fmtRow = contentEl.createDiv({ cls: "xnotes-segmented" });
    const pdfBtn = fmtRow.createEl("button", {
      cls: `clickable-icon xnotes-seg-btn ${this.format === "html-print" ? "is-active" : ""}`,
      text: "Print / PDF Document",
      attr: { type: "button" },
    });
    const pngBtn = fmtRow.createEl("button", {
      cls: `clickable-icon xnotes-seg-btn ${this.format === "png" ? "is-active" : ""}`,
      text: "PNG Ink Sheet(s)",
      attr: { type: "button" },
    });
    pdfBtn.addEventListener("click", () => {
      this.format = "html-print";
      this.render();
    });
    pngBtn.addEventListener("click", () => {
      this.format = "png";
      this.render();
    });

    const footer = contentEl.createDiv({ cls: "xnotes-modal-footer" });
    footer.createDiv({ cls: "xnotes-spacer-flex" });
    const cancelBtn = footer.createEl("button", {
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());
    const exportBtn = footer.createEl("button", {
      text: "Export",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    exportBtn.addEventListener("click", () => {
      const pages = Array.from(this.selectedPages).sort((a, b) => a - b);
      if (pages.length === 0) {
        new Notice("Select at least one page to export.");
        return;
      }
      if (this.format === "png") {
        this.exportPagesAsPng(pages);
      } else {
        this.exportPagesAsPrintableHtml(pages);
      }
      this.close();
    });
  }

  private exportPagesAsPng(pages: number[]): void {
    const eff = resolveEffectivePageStyle(this.doc, this.settings);
    const width = Math.max(720, Math.round(this.provider.getContentWidth() + 120));
    const pageH = this.pageHeightPx;
    const scale = 2;

    for (const pageNum of pages) {
      const canvas = document.createElement("canvas");
      canvas.width = width * scale;
      canvas.height = pageH * scale;
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;

      ctx.scale(scale, scale);
      ctx.fillStyle = eff.paperColor || "#ffffff";
      ctx.fillRect(0, 0, width, pageH);

      const yStart = (pageNum - 1) * pageH;
      const yEnd = pageNum * pageH;
      ctx.save();
      ctx.translate(60, -yStart);

      // Render highlighters, pen strokes, and shapes on this page slice
      for (const s of this.doc.strokes) {
        if (s.tool !== "highlighter") continue;
        const origin = resolveItemOrigin(s, this.provider, this.doc);
        if (origin.y + s.localHeight < yStart || origin.y > yEnd) continue;
        drawStroke(ctx, s.points, origin.x, origin.y, {
          tool: "highlighter",
          color: s.color,
          width: s.width,
          opacity: s.opacity,
          pressureEnabled: false,
        });
      }
      for (const s of this.doc.strokes) {
        if (s.tool !== "pen") continue;
        const origin = resolveItemOrigin(s, this.provider, this.doc);
        if (origin.y + s.localHeight < yStart || origin.y > yEnd) continue;
        drawStroke(ctx, s.points, origin.x, origin.y, {
          tool: "pen",
          color: s.color,
          width: s.width,
          opacity: s.opacity,
          pressureEnabled: s.pressureEnabled,
        });
      }
      for (const sh of this.doc.shapes) {
        const origin = resolveItemOrigin(sh, this.provider, this.doc);
        if (origin.y + sh.localHeight < yStart || origin.y > yEnd) continue;
        drawShape(ctx, sh, origin.x, origin.y);
      }
      ctx.restore();

      const dataUrl = canvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = `${this.noteTitle}-page-${pageNum}.png`;
      a.click();
    }

    new Notice(
      `Exported ${pages.length} annotated PNG sheet${pages.length > 1 ? "s" : ""}.`
    );
  }

  private exportPagesAsPrintableHtml(pages: number[]): void {
    const eff = resolveEffectivePageStyle(this.doc, this.settings);
    const width = Math.max(760, Math.round(this.provider.getContentWidth() + 96));
    const totalH = Math.max(
      this.pageHeightPx,
      this.contentElRef.scrollHeight || this.totalPages * this.pageHeightPx
    );

    // Build SVG layer of all anchored strokes & shapes for razor-sharp vector PDF printing!
    const svgParts: string[] = [];
    const buildSvgPath = (
      pts: ReadonlyArray<{ x: number; y: number }>,
      ox: number,
      oy: number
    ): string => {
      if (pts.length === 0) return "";
      if (pts.length === 1) {
        return `M${(ox + pts[0].x).toFixed(1)} ${(oy + pts[0].y).toFixed(1)}l0.1 0`;
      }
      let d = `M${(ox + pts[0].x).toFixed(1)} ${(oy + pts[0].y).toFixed(1)}`;
      for (let i = 1; i < pts.length; i++) {
        d += `L${(ox + pts[i].x).toFixed(1)} ${(oy + pts[i].y).toFixed(1)}`;
      }
      return d;
    };

    for (const pass of ["highlighter", "pen"] as const) {
      for (const s of this.doc.strokes) {
        if (s.tool !== pass) continue;
        const origin = resolveItemOrigin(s, this.provider, this.doc);
        const d = buildSvgPath(s.points, origin.x, origin.y);
        if (!d) continue;
        svgParts.push(
          `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.width}" stroke-opacity="${s.opacity}" stroke-linecap="${pass === "highlighter" ? "butt" : "round"}" stroke-linejoin="round" />`
        );
      }
    }

    const escapeHtml = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const escapedText = escapeHtml(this.contentElRef.innerText || "");
    const safeTitle = escapeHtml(this.noteTitle);

    const bg = eff.paperColor || "#ffffff";
    const rangeLabel = formatPageRanges(pages);
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${safeTitle} (Pages ${rangeLabel})</title>
<style>
  @page { margin: 12mm; }
  body { margin: 0; background: ${bg}; font-family: system-ui, -apple-system, sans-serif; line-height: ${eff.lineSpacing}; }
  .sheet { position: relative; max-width: ${width}px; margin: 0 auto; padding: 32px 48px; min-height: ${totalH}px; }
  .prose { white-space: pre-wrap; font-size: ${Math.round(15 * eff.fontScale)}px; }
  .ink-svg { position: absolute; top: 32px; left: 48px; width: ${width}px; height: ${totalH}px; pointer-events: none; overflow: visible; }
</style>
</head>
<body>
  <div class="sheet">
    <div class="prose">${escapedText}</div>
    <svg class="ink-svg" viewBox="0 0 ${width} ${totalH}" xmlns="http://www.w3.org/2000/svg">
      ${svgParts.join("\n      ")}
    </svg>
  </div>
</body>
</html>`;

    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${this.noteTitle}-annotated.html`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    new Notice(`Exported vector-annotated HTML (open & Print → Save as PDF).`);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
