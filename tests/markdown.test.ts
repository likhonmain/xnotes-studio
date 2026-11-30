import { describe, expect, it } from "vitest";
import {
  contrastInkForPaper,
  isLightPaper,
  looksLikeMarkdown,
  needsAiNormalization,
  normalizeAiMarkdown,
  sanitizeLatexForRenderer,
} from "../src/markdown/AiMarkdownNormalizer";
import {
  applyAlignmentToLine,
  applyInlineStyleToString,
  applyPresetToSegment,
  applyTextStylePresetToEditor,
  splitMarkdownLinePrefix,
  toggleInlineWrap,
} from "../src/markdown/MarkdownFormatter";
import { formatPageRanges, parsePageRanges } from "../src/markdown/PageRangeParser";
import { extractMarkdownHeadings } from "../src/ui/TocModal";
import { TextStylePreset } from "../src/core/types";

/** Minimal in-memory Editor stub matching Obsidian's Editor methods used by MarkdownFormatter. */
class FakeEditor {
  private lines: string[];
  private anchor = { line: 0, ch: 0 };
  private head = { line: 0, ch: 0 };

  constructor(content: string) {
    this.lines = content.split("\n");
  }

  getValue(): string {
    return this.lines.join("\n");
  }

  getLine(line: number): string {
    return this.lines[line] ?? "";
  }

  setLine(line: number, text: string): void {
    this.lines[line] = text;
  }

  lastLine(): number {
    return Math.max(0, this.lines.length - 1);
  }

  setCursor(pos: { line: number; ch: number }): void {
    this.anchor = { ...pos };
    this.head = { ...pos };
  }

  setSelection(
    from: { line: number; ch: number },
    to: { line: number; ch: number }
  ): void {
    this.anchor = { ...from };
    this.head = { ...to };
  }

  somethingSelected(): boolean {
    return this.anchor.line !== this.head.line || this.anchor.ch !== this.head.ch;
  }

  getCursor(which?: "from" | "to" | "head" | "anchor"): { line: number; ch: number } {
    if (which === "head" || !which) return { ...this.head };
    if (which === "anchor") return { ...this.anchor };
    const aBeforeB =
      this.anchor.line < this.head.line ||
      (this.anchor.line === this.head.line && this.anchor.ch <= this.head.ch);
    if (which === "from") return aBeforeB ? { ...this.anchor } : { ...this.head };
    return aBeforeB ? { ...this.head } : { ...this.anchor };
  }

  getSelection(): string {
    const f = this.getCursor("from");
    const t = this.getCursor("to");
    if (f.line === t.line) return this.lines[f.line].slice(f.ch, t.ch);
    const out = [this.lines[f.line].slice(f.ch)];
    for (let l = f.line + 1; l < t.line; l++) out.push(this.lines[l]);
    out.push(this.lines[t.line].slice(0, t.ch));
    return out.join("\n");
  }

  replaceRange(
    replacement: string,
    from: { line: number; ch: number },
    to: { line: number; ch: number }
  ): void {
    const before = this.lines[from.line].slice(0, from.ch);
    const after = this.lines[to.line].slice(to.ch);
    const inserted = (before + replacement + after).split("\n");
    this.lines.splice(from.line, to.line - from.line + 1, ...inserted);
  }

  replaceSelection(replacement: string): void {
    const f = this.getCursor("from");
    const t = this.getCursor("to");
    this.replaceRange(replacement, f, t);
  }
}

describe("AiMarkdownNormalizer", () => {
  it("normalizes ChatGPT/DeepSeek \\[...\\], \\(...\\), single-line $$ in lists, and % comments", () => {
    const raw = [
      "The impedance is \\( Z = R + j X_L \\) where:",
      "- $$P = VI\\cos\\phi$$",
      "\\[",
      "I = \\frac{V}{Z} % Ohm's law",
      "\\eta = 95\\%",
      "\\]",
    ].join("\n");

    const norm = normalizeAiMarkdown(raw);
    expect(norm).toContain("$Z = R + j X_L$");
    expect(norm).toContain("- $$\n  P = VI\\cos\\phi\n  $$");
    expect(norm).toContain("$$\nI = \\frac{V}{Z}\n\\eta = 95\\%\n$$");
    expect(norm).not.toContain("% Ohm's law");
    expect(needsAiNormalization(raw)).toBe(true);
  });

  it("sanitizes KaTeX/AI aliases while preserving escaped \\\\ line breaks", () => {
    const raw = "a \\lt b \\gt c \\impliedby d \\ohm \\colon \\Box \\Diamond \\sout{x} \\phase{30^\\circ}\\\\line2";
    const clean = sanitizeLatexForRenderer(raw);
    expect(clean).toBe("a < b > c \\Leftarrow d \\Omega : \\square \\diamond \\cancel{x} \\angle{30^\\circ}\\\\line2");

    // Must never alter `\\lt` (newline followed by letters `lt`)
    expect(sanitizeLatexForRenderer("x \\\\lt y")).toBe("x \\\\lt y");
  });

  it("trims asymmetric inline math spaces while keeping currency and code untouched", () => {
    const raw = [
      "Price is $5 and $10 today, while math is $ x^2 + 1$ and $y_1 $.",
      "Inline code `\\(a+b\\)` stays verbatim.",
      "```tex",
      "\\[ E = mc^2 \\]",
      "```",
    ].join("\n");

    const norm = normalizeAiMarkdown(raw);
    expect(norm).toContain("$5 and $10");
    expect(norm).toContain("$x^2 + 1$");
    expect(norm).toContain("$y_1$");
    expect(norm).toContain("`\\(a+b\\)`");
    expect(norm).toContain("```tex\n\\[ E = mc^2 \\]\n```");
  });

  it("handles <br> tags cleanly in tables vs prose", () => {
    const raw = "| Col A | Col B |\n|---|---|\n| line1<br>line2 | ok |\n\nHello<br/>World";
    const norm = normalizeAiMarkdown(raw);
    expect(norm).toContain("| line1 line2 | ok |");
    expect(norm).toContain("Hello  \nWorld");
  });

  it("detects Markdown vs plain prose and computes paper contrast ink", () => {
    expect(looksLikeMarkdown("just a plain sentence.")).toBe(false);
    expect(looksLikeMarkdown("## Heading\nBody")).toBe(true);
    expect(looksLikeMarkdown("Formula \\(a^2+b^2=c^2\\)")).toBe(true);
    expect(isLightPaper("#ffffff")).toBe(true);
    expect(isLightPaper("#1e222a")).toBe(false);
    expect(contrastInkForPaper("#ffffff")).toBe("#1c1c1c");
    expect(contrastInkForPaper("#0d0f12")).toBe("#ececec");
  });
});

describe("MarkdownFormatter & TextStylePresets", () => {
  it("applies preset to entire current line without selection while preserving Markdown prefixes and untouched null fields", () => {
    const ed = new FakeEditor("## Synchronous Motor\n- [ ] Check slip $s$");
    ed.setCursor({ line: 0, ch: 4 }); // collapsed caret!

    const redOnly: TextStylePreset = {
      id: "p1",
      name: "Red",
      sizePt: null,
      textColor: "#d32f2f",
      backgroundColor: null,
      align: null,
      bold: null,
      italic: null,
    };

    applyTextStylePresetToEditor(ed as any, redOnly);
    expect(ed.getLine(0)).toBe('## <span style="color: #d32f2f">Synchronous Motor</span>');

    // Now apply Highlight preset on the same line -> merges cleanly into ONE <span> without losing Red!
    const hlOnly: TextStylePreset = {
      id: "p2",
      name: "Highlight",
      sizePt: null,
      textColor: null,
      backgroundColor: "#fff176",
      align: null,
      bold: null,
      italic: null,
    };
    applyTextStylePresetToEditor(ed as any, hlOnly);
    expect(ed.getLine(0)).toContain("color: #d32f2f");
    expect(ed.getLine(0)).toContain("background-color: #fff176");
    // Ensure NO nested duplicate <span> tags!
    expect((ed.getLine(0).match(/<span/g) || []).length).toBe(1);
  });

  it("applies Title preset (bold + size + center) and unwraps cleanly", () => {
    const ed = new FakeEditor("Important Theorem");
    ed.setCursor({ line: 0, ch: 2 });

    const titlePreset: TextStylePreset = {
      id: "p_title",
      name: "Title",
      sizePt: 18,
      textColor: null,
      backgroundColor: null,
      align: "center",
      bold: true,
      italic: null,
    };
    applyTextStylePresetToEditor(ed as any, titlePreset);
    expect(ed.getLine(0)).toBe(
      '<div style="text-align: center"><span style="font-size: 18pt">**Important Theorem**</span></div>'
    );

    // Alignment back to left cleanly unwraps <div>
    expect(applyAlignmentToLine(ed.getLine(0), "left")).toBe(
      '<span style="font-size: 18pt">**Important Theorem**</span>'
    );
  });

  it("toggles bold/italic/highlight wrap and unwrap cleanly", () => {
    const ed = new FakeEditor("Hello world");
    ed.setSelection({ line: 0, ch: 6 }, { line: 0, ch: 11 });
    toggleInlineWrap(ed as any, "**");
    expect(ed.getValue()).toBe("Hello **world**");

    ed.setSelection({ line: 0, ch: 6 }, { line: 0, ch: 15 });
    toggleInlineWrap(ed as any, "**");
    expect(ed.getValue()).toBe("Hello world");

    // Collapsed caret inside word wraps the word!
    ed.setCursor({ line: 0, ch: 8 });
    toggleInlineWrap(ed as any, "==");
    expect(ed.getValue()).toBe("Hello ==world==");
  });

  it("splits markdown prefixes accurately and resets inline style cleanly", () => {
    expect(splitMarkdownLinePrefix("### Title")).toEqual({
      prefix: "### ",
      body: "Title",
    });
    expect(splitMarkdownLinePrefix("- [x] Done")).toEqual({
      prefix: "- [x] ",
      body: "Done",
    });
    const styled = applyInlineStyleToString("text", { color: "#ff0000" });
    expect(applyInlineStyleToString(styled, { color: null })).toBe("text");
    expect(
      applyPresetToSegment("item", {
        id: "x",
        name: "x",
        sizePt: null,
        textColor: null,
        backgroundColor: null,
        align: null,
        bold: null,
        italic: null,
      })
    ).toBe("item");
  });
});

describe("PageRangeParser & TOC", () => {
  it("parses complex page ranges, deduplicates, sorts, and reports errors", () => {
    expect(parsePageRanges("2-4, 8; 3, 6–7", 10)).toEqual({
      pages: [2, 3, 4, 6, 7, 8],
      error: null,
    });
    expect(formatPageRanges([8, 2, 3, 4, 6, 7])).toBe("2-4, 6-8");
    expect(parsePageRanges("5-2", 10).error).not.toBeNull();
    expect(parsePageRanges("11", 10).error).not.toBeNull();
    expect(parsePageRanges("abc", 10).error).not.toBeNull();
  });

  it("extracts headings while ignoring # lines inside fenced code blocks", () => {
    const md = [
      "# Main Title",
      "```python",
      "# not a heading",
      "```",
      "## Section 2",
      "### Sub 2.1",
    ].join("\n");
    const toc = extractMarkdownHeadings(md, 6, 2);
    expect(toc.map((t) => `${t.level}:${t.text}`)).toEqual([
      "1:Main Title",
      "2:Section 2",
      "3:Sub 2.1",
    ]);
  });
});
