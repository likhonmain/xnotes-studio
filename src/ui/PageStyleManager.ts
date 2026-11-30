import { NoteAnnotationDoc, NoteMargins, PaperPattern, XNotesSettings } from "../core/types";
import { contrastInkForPaper, isLightPaper } from "../markdown/AiMarkdownNormalizer";

export interface ResolvedPageStyle {
  paperColor: string | null;
  paperPattern: PaperPattern;
  lineSpacing: number;
  fontScale: number;
  headingColor: string | null;
  mathColor: string | null;
  margins: NoteMargins;
  virtualPageBreaks: boolean;
  virtualPageHeightPx: number;
}

export function resolveEffectivePageStyle(
  doc: NoteAnnotationDoc | null,
  settings: XNotesSettings
): ResolvedPageStyle {
  const ps = doc?.pageStyle;
  return {
    paperColor: ps?.paperColor ?? settings.globalPaperColor,
    paperPattern: ps?.paperPattern ?? settings.globalPaperPattern,
    lineSpacing: ps?.lineSpacing ?? settings.globalLineSpacing,
    fontScale: ps?.fontScale ?? settings.globalFontScale,
    headingColor: ps?.headingColor ?? settings.globalHeadingColor,
    mathColor: ps?.mathColor ?? settings.globalMathColor,
    margins: ps?.margins ?? settings.globalMargins,
    virtualPageBreaks: ps?.virtualPageBreaks ?? settings.virtualPageBreaks,
    virtualPageHeightPx: settings.virtualPageHeightPx,
  };
}

/**
 * Applies XNotes MD study typography, paper colors (with paper-luminance contrast
 * auto-adaptation so dark UI chrome never creates white-on-white text!), paper patterns,
 * margins, heading/equation colors, and virtual page guides onto a MarkdownView root.
 */
export function applyPageStyleToView(
  viewRoot: HTMLElement,
  doc: NoteAnnotationDoc | null,
  settings: XNotesSettings
): ResolvedPageStyle {
  const eff = resolveEffectivePageStyle(doc, settings);

  viewRoot.classList.add("xnotes-view-root");

  // Paper color + paper-luminance contrast ink (XNotes MD Phases 2, 6, 7)
  if (eff.paperColor) {
    const light = isLightPaper(eff.paperColor);
    const ink = contrastInkForPaper(eff.paperColor);
    const muted = light ? "#555a66" : "#a1a8b8";
    const codeBg = light ? "rgba(15, 23, 42, 0.065)" : "rgba(255, 255, 255, 0.09)";
    const border = light ? "rgba(15, 23, 42, 0.14)" : "rgba(255, 255, 255, 0.16)";
    const patternLine = light
      ? "rgba(30, 64, 175, 0.09)"
      : "rgba(148, 163, 184, 0.13)";

    viewRoot.classList.add("xnotes-paper-custom");
    viewRoot.classList.toggle("xnotes-paper-light", light);
    viewRoot.classList.toggle("xnotes-paper-dark", !light);
    viewRoot.style.setProperty("--xnotes-paper-bg", eff.paperColor);
    viewRoot.style.setProperty("--xnotes-paper-ink", ink);
    viewRoot.style.setProperty("--xnotes-paper-muted", muted);
    viewRoot.style.setProperty("--xnotes-code-bg", codeBg);
    viewRoot.style.setProperty("--xnotes-table-border", border);
    viewRoot.style.setProperty("--xnotes-pattern-line", patternLine);
  } else {
    viewRoot.classList.remove(
      "xnotes-paper-custom",
      "xnotes-paper-light",
      "xnotes-paper-dark"
    );
    viewRoot.style.removeProperty("--xnotes-paper-bg");
    viewRoot.style.removeProperty("--xnotes-paper-ink");
    viewRoot.style.removeProperty("--xnotes-paper-muted");
    viewRoot.style.removeProperty("--xnotes-code-bg");
    viewRoot.style.removeProperty("--xnotes-table-border");
    viewRoot.style.setProperty(
      "--xnotes-pattern-line",
      "rgba(128, 140, 160, 0.14)"
    );
  }

  // Paper pattern
  viewRoot.classList.remove(
    "xnotes-pattern-ruled",
    "xnotes-pattern-grid",
    "xnotes-pattern-dots"
  );
  if (eff.paperPattern !== "none") {
    viewRoot.classList.add(`xnotes-pattern-${eff.paperPattern}`);
  }

  // Line spacing & proportional base font scale
  viewRoot.style.setProperty("--xnotes-line-height", String(eff.lineSpacing));
  viewRoot.style.setProperty("--xnotes-font-scale", String(eff.fontScale));

  // Margins
  const m = eff.margins;
  const ml = m.uniform ? m.left : m.left;
  const mr = m.uniform ? m.left : m.right;
  const mt = m.uniform ? m.left : m.top;
  const mb = m.uniform ? m.left : m.bottom;
  viewRoot.style.setProperty("--xnotes-margin-left", `${ml}px`);
  viewRoot.style.setProperty("--xnotes-margin-right", `${mr}px`);
  viewRoot.style.setProperty("--xnotes-margin-top", `${mt}px`);
  viewRoot.style.setProperty("--xnotes-margin-bottom", `${mb}px`);

  // Heading color & MathJax equation color
  if (eff.headingColor) {
    viewRoot.classList.add("xnotes-custom-heading-color");
    viewRoot.style.setProperty("--xnotes-heading-color", eff.headingColor);
  } else {
    viewRoot.classList.remove("xnotes-custom-heading-color");
    viewRoot.style.removeProperty("--xnotes-heading-color");
  }

  if (eff.mathColor) {
    viewRoot.classList.add("xnotes-custom-math-color");
    viewRoot.style.setProperty("--xnotes-math-color", eff.mathColor);
  } else {
    viewRoot.classList.remove("xnotes-custom-math-color");
    viewRoot.style.removeProperty("--xnotes-math-color");
  }

  // Virtual page break dividers
  viewRoot.classList.toggle("xnotes-virtual-pages", eff.virtualPageBreaks);
  viewRoot.style.setProperty(
    "--xnotes-page-height",
    `${Math.max(480, eff.virtualPageHeightPx)}px`
  );

  return eff;
}

export function clearPageStyleFromView(viewRoot: HTMLElement): void {
  viewRoot.classList.remove(
    "xnotes-view-root",
    "xnotes-paper-custom",
    "xnotes-paper-light",
    "xnotes-paper-dark",
    "xnotes-pattern-ruled",
    "xnotes-pattern-grid",
    "xnotes-pattern-dots",
    "xnotes-custom-heading-color",
    "xnotes-custom-math-color",
    "xnotes-virtual-pages"
  );
  const props = [
    "--xnotes-paper-bg",
    "--xnotes-paper-ink",
    "--xnotes-paper-muted",
    "--xnotes-code-bg",
    "--xnotes-table-border",
    "--xnotes-pattern-line",
    "--xnotes-line-height",
    "--xnotes-font-scale",
    "--xnotes-margin-left",
    "--xnotes-margin-right",
    "--xnotes-margin-top",
    "--xnotes-margin-bottom",
    "--xnotes-heading-color",
    "--xnotes-math-color",
    "--xnotes-page-height",
  ];
  for (const p of props) viewRoot.style.removeProperty(p);
}
