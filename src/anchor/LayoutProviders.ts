import { EditorView } from "@codemirror/view";
import {
  AnchorLayoutProvider,
  EmbedImageMetric,
  InlineBlockMetric,
  LayoutLineMetric,
} from "./AnchorEngine";

/**
 * Live Preview / Source Mode layout provider backed directly by CodeMirror 6's
 * EditorView geometry (`lineBlockAt`, `coordsAtPos`, `documentTop`, `contentDOM`).
 *
 * Coordinate space: (0, 0) = top-left of `.cm-content` (`contentRect.left`, `view.documentTop`).
 */
export class CM6LayoutProvider implements AnchorLayoutProvider {
  constructor(private readonly view: EditorView) {}

  getContentOriginViewport(): { left: number; top: number; width: number } {
    const rect = this.view.contentDOM.getBoundingClientRect();
    return {
      left: rect.left,
      top: this.view.documentTop,
      width: rect.width,
    };
  }

  getContentWidth(): number {
    return this.view.contentDOM.getBoundingClientRect().width || 680;
  }

  getLineMetricByPos(pos: number): LayoutLineMetric | null {
    const doc = this.view.state.doc;
    if (doc.length === 0 && doc.lines === 0) return null;
    const clamped = Math.max(0, Math.min(pos, doc.length));
    try {
      const line = doc.lineAt(clamped);
      const block = this.view.lineBlockAt(line.from);
      return {
        lineNumber: line.number,
        from: line.from,
        to: line.to,
        text: line.text,
        top: block.top,
        bottom: block.bottom,
        height: block.height,
      };
    } catch {
      return null;
    }
  }

  getLineMetricByNumber(lineNumber: number): LayoutLineMetric | null {
    const doc = this.view.state.doc;
    if (lineNumber < 1 || lineNumber > doc.lines) return null;
    try {
      const line = doc.line(lineNumber);
      const block = this.view.lineBlockAt(line.from);
      return {
        lineNumber: line.number,
        from: line.from,
        to: line.to,
        text: line.text,
        top: block.top,
        bottom: block.bottom,
        height: block.height,
      };
    } catch {
      return null;
    }
  }

  getVisibleLineMetrics(): LayoutLineMetric[] {
    const doc = this.view.state.doc;
    const result: LayoutLineMetric[] = [];
    const seen = new Set<number>();

    for (const range of this.view.visibleRanges) {
      let lineNum = doc.lineAt(range.from).number;
      const endLine = doc.lineAt(Math.min(range.to, doc.length)).number;
      while (lineNum <= endLine) {
        if (!seen.has(lineNum)) {
          seen.add(lineNum);
          const m = this.getLineMetricByNumber(lineNum);
          if (m) result.push(m);
        }
        lineNum++;
      }
    }

    // Fallback when visibleRanges is empty (e.g. brand-new empty note)
    if (result.length === 0 && doc.lines > 0) {
      const m = this.getLineMetricByNumber(1);
      if (m) result.push(m);
    }

    return result;
  }

  getCharCoords(pos: number): { x: number; top: number; bottom: number } | null {
    const doc = this.view.state.doc;
    const clamped = Math.max(0, Math.min(pos, doc.length));
    try {
      const coords =
        this.view.coordsAtPos(clamped, 1) ?? this.view.coordsAtPos(clamped, -1);
      if (!coords) return null;
      const origin = this.getContentOriginViewport();
      return {
        x: coords.left - origin.left,
        top: coords.top - origin.top,
        bottom: coords.bottom - origin.top,
      };
    } catch {
      return null;
    }
  }

  getPosAtContentPoint(x: number, y: number): number | null {
    const origin = this.getContentOriginViewport();
    const clientX = origin.left + x;
    const clientY = origin.top + y;
    try {
      const pos = this.view.posAtCoords({ x: clientX, y: clientY }, false);
      return pos;
    } catch {
      return null;
    }
  }

  getInlineBlockMetric(blockId: string): InlineBlockMetric | null {
    const el = this.view.contentDOM.querySelector(
      `[data-xnotes-block-id="${CSS.escape(blockId)}"]`
    ) as HTMLElement | null;
    if (!el) return null;
    return this.measureInlineBlockElement(el);
  }

  getAllInlineBlockMetrics(): InlineBlockMetric[] {
    const nodes = this.view.contentDOM.querySelectorAll<HTMLElement>(
      "[data-xnotes-block-id]"
    );
    const out: InlineBlockMetric[] = [];
    nodes.forEach((el) => {
      const m = this.measureInlineBlockElement(el);
      if (m) out.push(m);
    });
    return out;
  }

  getVisibleEmbedImages(): EmbedImageMetric[] {
    const origin = this.getContentOriginViewport();
    const imgs = this.view.contentDOM.querySelectorAll<HTMLImageElement>(
      ".image-embed img, .cm-embed-block img, .cm-line img"
    );
    const out: EmbedImageMetric[] = [];
    imgs.forEach((img) => {
      // Ignore our own inline-block widget images (handled via InlineBlockMetric)
      if (img.closest("[data-xnotes-block-id]")) return;
      const r = img.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) return;
      let pos: number | null = null;
      try {
        pos = this.view.posAtDOM(img);
      } catch {
        pos = this.view.posAtCoords({ x: r.left + 4, y: r.top + 4 }, false);
      }
      if (pos === null) return;
      const line = this.view.state.doc.lineAt(
        Math.max(0, Math.min(pos, this.view.state.doc.length))
      );
      const embedEl = img.closest(".image-embed") as HTMLElement | null;
      const target =
        embedEl?.getAttribute("src") ||
        embedEl?.getAttribute("alt") ||
        img.getAttribute("alt") ||
        img.getAttribute("src")?.split("/").pop()?.split("?")[0] ||
        `line-${line.number}`;
      out.push({
        lineNumber: line.number,
        paraStartPos: line.from,
        target,
        rect: {
          left: r.left - origin.left,
          top: r.top - origin.top,
          right: r.right - origin.left,
          bottom: r.bottom - origin.top,
        },
      });
    });
    return out;
  }

  getEmbedImageForLine(
    lineNumber: number,
    target?: string
  ): EmbedImageMetric | null {
    const all = this.getVisibleEmbedImages();
    if (all.length === 0) return null;
    if (target) {
      const exact = all.find(
        (e) => e.lineNumber === lineNumber && e.target === target
      );
      if (exact) return exact;
    }
    const onLine = all.find((e) => e.lineNumber === lineNumber);
    if (onLine) return onLine;
    if (target) {
      const byTarget = all.find((e) => e.target === target);
      if (byTarget) return byTarget;
    }
    return null;
  }

  private measureInlineBlockElement(el: HTMLElement): InlineBlockMetric | null {
    const blockId = el.dataset.xnotesBlockId;
    const blockType = el.dataset.xnotesBlockType as
      | "writing-space"
      | "inline-image"
      | undefined;
    if (!blockId || !blockType) return null;
    const origin = this.getContentOriginViewport();
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return null;

    let imageRect: InlineBlockMetric["imageRect"] = null;
    if (blockType === "inline-image") {
      const imgHost = el.querySelector<HTMLElement>("[data-xnotes-img-host]");
      if (imgHost) {
        const ir = imgHost.getBoundingClientRect();
        imageRect = {
          left: ir.left - origin.left,
          top: ir.top - origin.top,
          right: ir.right - origin.left,
          bottom: ir.bottom - origin.top,
        };
      }
    }

    return {
      blockId,
      type: blockType,
      rect: {
        left: r.left - origin.left,
        top: r.top - origin.top,
        right: r.right - origin.left,
        bottom: r.bottom - origin.top,
      },
      imageRect,
    };
  }
}

/**
 * Reading View layout provider backed by `.markdown-preview-sizer` DOM sections
 * annotated with `data-xnotes-line-start` / `data-xnotes-line-end` by our
 * `registerMarkdownPostProcessor`.
 */
export class ReadingViewLayoutProvider implements AnchorLayoutProvider {
  private cachedLines: string[] = [];

  constructor(
    private readonly sizerEl: HTMLElement,
    markdownText: string
  ) {
    this.cachedLines = markdownText.split("\n");
  }

  updateText(markdownText: string): void {
    this.cachedLines = markdownText.split("\n");
  }

  getContentOriginViewport(): { left: number; top: number; width: number } {
    const r = this.sizerEl.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width };
  }

  getContentWidth(): number {
    return this.sizerEl.getBoundingClientRect().width || 680;
  }

  getLineMetricByPos(pos: number): LayoutLineMetric | null {
    // Convert char offset to 1-based lineNumber
    let acc = 0;
    for (let i = 0; i < this.cachedLines.length; i++) {
      const len = this.cachedLines[i].length;
      if (pos <= acc + len || i === this.cachedLines.length - 1) {
        return this.getLineMetricByNumber(i + 1);
      }
      acc += len + 1;
    }
    return this.getLineMetricByNumber(1);
  }

  getLineMetricByNumber(lineNumber: number): LayoutLineMetric | null {
    const sections = this.sizerEl.querySelectorAll<HTMLElement>(
      "[data-xnotes-line-start]"
    );
    const origin = this.getContentOriginViewport();
    const zeroBased = Math.max(0, lineNumber - 1);

    let bestEl: HTMLElement | null = null;
    let bestDist = Infinity;
    let bestStart = 0;
    let bestEnd = 0;

    sections.forEach((sec) => {
      const start = Number(sec.dataset.xnotesLineStart);
      const end = Number(sec.dataset.xnotesLineEnd ?? start);
      if (Number.isNaN(start)) return;
      if (zeroBased >= start && zeroBased <= end) {
        bestEl = sec;
        bestDist = 0;
        bestStart = start;
        bestEnd = end;
      } else {
        const dist = zeroBased < start ? start - zeroBased : zeroBased - end;
        if (dist < bestDist) {
          bestDist = dist;
          bestEl = sec;
          bestStart = start;
          bestEnd = end;
        }
      }
    });

    if (!bestEl) return null;
    const r = (bestEl as HTMLElement).getBoundingClientRect();
    const spanLines = Math.max(1, bestEnd - bestStart + 1);
    const frac = Math.max(0, Math.min(1, (zeroBased - bestStart) / spanLines));
    const lineHeight = r.height / spanLines;
    const top = r.top - origin.top + frac * r.height;
    const text = this.cachedLines[zeroBased] ?? "";
    let from = 0;
    for (let i = 0; i < zeroBased && i < this.cachedLines.length; i++) {
      from += this.cachedLines[i].length + 1;
    }

    return {
      lineNumber,
      from,
      to: from + text.length,
      text,
      top,
      bottom: top + lineHeight,
      height: lineHeight,
    };
  }

  getVisibleLineMetrics(): LayoutLineMetric[] {
    const sections = this.sizerEl.querySelectorAll<HTMLElement>(
      "[data-xnotes-line-start]"
    );
    const origin = this.getContentOriginViewport();
    const out: LayoutLineMetric[] = [];
    sections.forEach((sec) => {
      const start = Number(sec.dataset.xnotesLineStart);
      if (Number.isNaN(start)) return;
      const r = sec.getBoundingClientRect();
      const text = this.cachedLines[start] ?? "";
      let from = 0;
      for (let i = 0; i < start && i < this.cachedLines.length; i++) {
        from += this.cachedLines[i].length + 1;
      }
      out.push({
        lineNumber: start + 1,
        from,
        to: from + text.length,
        text,
        top: r.top - origin.top,
        bottom: r.bottom - origin.top,
        height: r.height,
      });
    });
    return out;
  }

  getCharCoords(pos: number, matchHint?: string): { x: number; top: number; bottom: number } | null {
    const m = this.getLineMetricByPos(pos);
    if (!m) return null;
    if (matchHint && matchHint.trim().length >= 2) {
      const needle = matchHint.trim().replace(/^[*_`~$]+|[*_`~$]+$/g, "").slice(0, 16);
      if (needle.length >= 2) {
        const zeroBased = Math.max(0, m.lineNumber - 1);
        const sections = this.sizerEl.querySelectorAll<HTMLElement>("[data-xnotes-line-start]");
        const origin = this.getContentOriginViewport();
        for (let i = 0; i < sections.length; i++) {
          const sec = sections[i];
          const start = Number(sec.dataset.xnotesLineStart);
          const end = Number(sec.dataset.xnotesLineEnd ?? start);
          if (zeroBased >= start && zeroBased <= end) {
            const walker = document.createTreeWalker(sec, NodeFilter.SHOW_TEXT);
            let node = walker.nextNode();
            while (node) {
              const txt = node.textContent ?? "";
              const idx = txt.indexOf(needle);
              if (idx !== -1) {
                try {
                  const range = document.createRange();
                  range.setStart(node, idx);
                  range.setEnd(node, Math.min(idx + needle.length, txt.length));
                  const rect = range.getBoundingClientRect();
                  if (rect.width > 0 || rect.height > 0) {
                    return {
                      x: rect.left - origin.left,
                      top: rect.top - origin.top,
                      bottom: rect.bottom - origin.top,
                    };
                  }
                } catch {
                  // Ignore invalid range
                }
              }
              node = walker.nextNode();
            }
          }
        }
      }
    }
    return null;
  }

  getPosAtContentPoint(_x: number, y: number): number | null {
    const lines = this.getVisibleLineMetrics();
    if (lines.length === 0) return null;
    let best = lines[0];
    let bestD = Infinity;
    for (const l of lines) {
      const d = y < l.top ? l.top - y : y > l.bottom ? y - l.bottom : 0;
      if (d < bestD) {
        bestD = d;
        best = l;
      }
    }
    return best.from;
  }

  getInlineBlockMetric(blockId: string): InlineBlockMetric | null {
    const el = this.sizerEl.querySelector<HTMLElement>(
      `[data-xnotes-block-id="${CSS.escape(blockId)}"]`
    );
    if (!el) return null;
    const blockType = el.dataset.xnotesBlockType as
      | "writing-space"
      | "inline-image"
      | undefined;
    if (!blockType) return null;
    const origin = this.getContentOriginViewport();
    const r = el.getBoundingClientRect();
    let imageRect: InlineBlockMetric["imageRect"] = null;
    const imgHost = el.querySelector<HTMLElement>("[data-xnotes-img-host]");
    if (imgHost) {
      const ir = imgHost.getBoundingClientRect();
      imageRect = {
        left: ir.left - origin.left,
        top: ir.top - origin.top,
        right: ir.right - origin.left,
        bottom: ir.bottom - origin.top,
      };
    }
    return {
      blockId,
      type: blockType,
      rect: {
        left: r.left - origin.left,
        top: r.top - origin.top,
        right: r.right - origin.left,
        bottom: r.bottom - origin.top,
      },
      imageRect,
    };
  }

  getAllInlineBlockMetrics(): InlineBlockMetric[] {
    const nodes = this.sizerEl.querySelectorAll<HTMLElement>(
      "[data-xnotes-block-id]"
    );
    const out: InlineBlockMetric[] = [];
    nodes.forEach((el) => {
      const id = el.dataset.xnotesBlockId;
      if (!id) return;
      const m = this.getInlineBlockMetric(id);
      if (m) out.push(m);
    });
    return out;
  }

  getVisibleEmbedImages(): EmbedImageMetric[] {
    const origin = this.getContentOriginViewport();
    const imgs = this.sizerEl.querySelectorAll<HTMLImageElement>("img");
    const out: EmbedImageMetric[] = [];
    imgs.forEach((img) => {
      if (img.closest("[data-xnotes-block-id]")) return;
      const r = img.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) return;
      const sec = img.closest("[data-xnotes-line-start]") as HTMLElement | null;
      const lineNumber = sec ? Number(sec.dataset.xnotesLineStart) + 1 : 1;
      const embedEl = img.closest(".image-embed") as HTMLElement | null;
      const target =
        embedEl?.getAttribute("src") ||
        img.getAttribute("alt") ||
        img.getAttribute("src")?.split("/").pop()?.split("?")[0] ||
        `line-${lineNumber}`;
      let paraStartPos = 0;
      for (let i = 0; i < lineNumber - 1 && i < this.cachedLines.length; i++) {
        paraStartPos += this.cachedLines[i].length + 1;
      }
      out.push({
        lineNumber,
        paraStartPos,
        target,
        rect: {
          left: r.left - origin.left,
          top: r.top - origin.top,
          right: r.right - origin.left,
          bottom: r.bottom - origin.top,
        },
      });
    });
    return out;
  }

  getEmbedImageForLine(
    lineNumber: number,
    target?: string
  ): EmbedImageMetric | null {
    const all = this.getVisibleEmbedImages();
    if (all.length === 0) return null;
    if (target) {
      const exact = all.find(
        (e) => e.lineNumber === lineNumber && e.target === target
      );
      if (exact) return exact;
    }
    return (
      all.find((e) => e.lineNumber === lineNumber) ??
      (target ? all.find((e) => e.target === target) ?? null : null)
    );
  }
}
