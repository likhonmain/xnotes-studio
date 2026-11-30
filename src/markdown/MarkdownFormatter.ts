import { Editor, EditorPosition } from "obsidian";
import { TextAlignValue, TextStylePreset } from "../core/types";

export interface InlineStylePatch {
  color?: string | null;
  backgroundColor?: string | null;
  sizePt?: number | null;
}

/** Splits a Markdown line into its structural prefix (`## `, `- [ ] `, `> `) and content body. */
export function splitMarkdownLinePrefix(line: string): {
  prefix: string;
  body: string;
} {
  const m =
    /^(\s*(?:>\s*)*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?))(.*)$/.exec(
      line
    );
  if (!m) return { prefix: "", body: line };
  return { prefix: m[1], body: m[2] };
}

/** Toggles a symmetric or asymmetric wrapper (`**`/`**`, `*`/`*`, `==`/`==`, `$`/`$`, `<u>`/`</u>`). */
export function toggleInlineWrap(
  editor: Editor,
  openToken: string,
  closeToken = openToken
): void {
  const hasSel = editor.somethingSelected();
  if (hasSel) {
    const sel = editor.getSelection();
    const from = editor.getCursor("from");
    const to = editor.getCursor("to");
    const lineFrom = editor.getLine(from.line);
    const lineTo = editor.getLine(to.line);

    // Case 1: Selection itself starts & ends with tokens -> unwrap
    if (
      sel.startsWith(openToken) &&
      sel.endsWith(closeToken) &&
      sel.length >= openToken.length + closeToken.length
    ) {
      editor.replaceSelection(
        sel.slice(openToken.length, sel.length - closeToken.length)
      );
      return;
    }

    // Case 2: Tokens immediately surround the selection -> unwrap
    if (
      from.ch >= openToken.length &&
      lineFrom.slice(from.ch - openToken.length, from.ch) === openToken &&
      lineTo.slice(to.ch, to.ch + closeToken.length) === closeToken
    ) {
      editor.replaceRange(
        sel,
        { line: from.line, ch: from.ch - openToken.length },
        { line: to.line, ch: to.ch + closeToken.length }
      );
      return;
    }

    editor.replaceSelection(`${openToken}${sel}${closeToken}`);
    return;
  }

  // Collapsed caret: wrap word under caret if inside a word, else insert token pair & place caret inside
  const cur = editor.getCursor();
  const line = editor.getLine(cur.line);
  const wordBounds = findWordBoundsAt(line, cur.ch);
  if (wordBounds) {
    const { start, end } = wordBounds;
    const word = line.slice(start, end);
    if (
      start >= openToken.length &&
      line.slice(start - openToken.length, start) === openToken &&
      line.slice(end, end + closeToken.length) === closeToken
    ) {
      editor.replaceRange(
        word,
        { line: cur.line, ch: start - openToken.length },
        { line: cur.line, ch: end + closeToken.length }
      );
      editor.setCursor({
        line: cur.line,
        ch: Math.max(0, cur.ch - openToken.length),
      });
      return;
    }
    editor.replaceRange(
      `${openToken}${word}${closeToken}`,
      { line: cur.line, ch: start },
      { line: cur.line, ch: end }
    );
    editor.setCursor({ line: cur.line, ch: cur.ch + openToken.length });
    return;
  }

  editor.replaceRange(`${openToken}${closeToken}`, cur, cur);
  editor.setCursor({ line: cur.line, ch: cur.ch + openToken.length });
}

function findWordBoundsAt(
  line: string,
  ch: number
): { start: number; end: number } | null {
  if (!line) return null;
  const isWord = (c: string) => /[a-zA-Z0-9_\u00C0-\u024F\u0980-\u09FF]/.test(c);
  let idx = ch;
  if (idx === line.length && idx > 0) idx--;
  if (!isWord(line[idx])) {
    if (ch > 0 && isWord(line[ch - 1])) {
      idx = ch - 1;
    } else {
      return null;
    }
  }
  let start = idx;
  while (start > 0 && isWord(line[start - 1])) start--;
  let end = idx + 1;
  while (end < line.length && isWord(line[end])) end++;
  return start < end ? { start, end } : null;
}

/** Inserts or wraps a display LaTeX block `$$\n...\n$$`. */
export function toggleDisplayMath(editor: Editor): void {
  const sel = editor.getSelection();
  if (sel) {
    const trimmed = sel.trim();
    if (trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length >= 4) {
      editor.replaceSelection(trimmed.slice(2, -2).trim());
    } else {
      editor.replaceSelection(`$$\n${trimmed}\n$$`);
    }
    return;
  }
  const cur = editor.getCursor();
  const block = "$$\n\n$$";
  editor.replaceRange(block, cur, cur);
  editor.setCursor({ line: cur.line + 1, ch: 0 });
}

/** Sets heading level `0` (body paragraph) or `1..6` (`#`..`######`) on all selected/current lines. */
export function setHeadingLevel(editor: Editor, level: number): void {
  const from = editor.getCursor("from");
  const to = editor.getCursor("to");
  const clamped = Math.max(0, Math.min(6, Math.round(level)));
  const prefix = clamped > 0 ? `${"#".repeat(clamped)} ` : "";

  for (let ln = from.line; ln <= to.line; ln++) {
    const text = editor.getLine(ln);
    const stripped = text.replace(/^\s*#{1,6}\s+/, "");
    editor.setLine(ln, `${prefix}${stripped}`);
  }
}

export function toggleListKind(
  editor: Editor,
  kind: "bullet" | "ordered" | "task" | "quote" | "callout"
): void {
  const from = editor.getCursor("from");
  const to = editor.getCursor("to");
  if (kind === "callout") {
    const lines: string[] = ["> [!NOTE]"];
    for (let ln = from.line; ln <= to.line; ln++) {
      lines.push(`> ${editor.getLine(ln)}`);
    }
    editor.replaceRange(
      lines.join("\n"),
      { line: from.line, ch: 0 },
      { line: to.line, ch: editor.getLine(to.line).length }
    );
    return;
  }

  let orderIdx = 1;
  for (let ln = from.line; ln <= to.line; ln++) {
    const text = editor.getLine(ln);
    if (kind === "bullet") {
      if (/^\s*[-*+]\s+/.test(text)) {
        editor.setLine(ln, text.replace(/^(\s*)[-*+]\s+/, "$1"));
      } else {
        editor.setLine(ln, `- ${text.replace(/^\s*\d+[.)]\s+/, "")}`);
      }
    } else if (kind === "ordered") {
      if (/^\s*\d+[.)]\s+/.test(text)) {
        editor.setLine(ln, text.replace(/^(\s*)\d+[.)]\s+/, "$1"));
      } else {
        editor.setLine(ln, `${orderIdx++}. ${text.replace(/^\s*[-*+]\s+/, "")}`);
      }
    } else if (kind === "task") {
      if (/^\s*[-*+]\s+\[[ xX]\]\s+/.test(text)) {
        editor.setLine(ln, text.replace(/^(\s*)[-*+]\s+\[[ xX]\]\s+/, "$1"));
      } else {
        editor.setLine(ln, `- [ ] ${text.replace(/^\s*[-*+]\s+/, "")}`);
      }
    } else if (kind === "quote") {
      if (/^\s*>\s?/.test(text)) {
        editor.setLine(ln, text.replace(/^(\s*)>\s?/, "$1"));
      } else {
        editor.setLine(ln, `> ${text}`);
      }
    }
  }
}

/**
 * Pure string helper: merges CSS style declarations onto an existing
 * `<span class="xn-styled" style="...">...</span>` wrapper (or wraps fresh),
 * cleanly unwrapping if all style properties become empty.
 */
export function applyInlineStyleToString(
  input: string,
  patch: InlineStylePatch
): string {
  const spanRe = /^<span\b[^>]*\bstyle="([^"]*)"[^>]*>([\s\S]*)<\/span>$/i;
  const m = spanRe.exec(input.trim());
  const styles = new Map<string, string>();
  let inner = input;

  if (m) {
    inner = m[2];
    for (const part of m[1].split(";")) {
      const colon = part.indexOf(":");
      if (colon === -1) continue;
      const k = part.slice(0, colon).trim().toLowerCase();
      const v = part.slice(colon + 1).trim();
      if (k && v) styles.set(k, v);
    }
  }

  if (patch.color !== undefined) {
    if (patch.color) styles.set("color", patch.color);
    else styles.delete("color");
  }
  if (patch.backgroundColor !== undefined) {
    if (patch.backgroundColor) {
      styles.set("background-color", patch.backgroundColor);
      styles.set("padding", "0 3px");
      styles.set("border-radius", "3px");
    } else {
      styles.delete("background-color");
      styles.delete("padding");
      styles.delete("border-radius");
    }
  }
  if (patch.sizePt !== undefined) {
    if (patch.sizePt !== null && Number.isFinite(patch.sizePt)) {
      styles.set("font-size", `${patch.sizePt}pt`);
    } else {
      styles.delete("font-size");
    }
  }

  if (styles.size === 0) return inner;
  const css = Array.from(styles.entries())
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ");
  return `<span style="${css}">${inner}</span>`;
}

/** Pure string helper: applies or clears text alignment on a single Markdown line body. */
export function applyAlignmentToLine(
  line: string,
  align: TextAlignValue
): string {
  const divRe = /^<div\b[^>]*style="[^"]*text-align:\s*[^;"]+[^"]*"[^>]*>([\s\S]*)<\/div>$/i;
  const trimmed = line.trim();
  const m = divRe.exec(trimmed);
  const inner = m ? m[1] : line;

  if (align === "left") {
    return inner;
  }
  return `<div style="text-align: ${align}">${inner}</div>`;
}

/** Applies inline color/highlight/font-size style to selection (or current line body if collapsed). */
export function applyInlineStyleToEditor(
  editor: Editor,
  patch: InlineStylePatch
): void {
  if (editor.somethingSelected()) {
    const sel = editor.getSelection();
    editor.replaceSelection(applyInlineStyleToString(sel, patch));
    return;
  }
  const cur = editor.getCursor();
  const line = editor.getLine(cur.line);
  const { prefix, body } = splitMarkdownLinePrefix(line);
  if (!body.trim()) return;
  const styled = applyInlineStyleToString(body, patch);
  editor.setLine(cur.line, `${prefix}${styled}`);
}

/** Applies alignment to all touched lines (or current line if collapsed). */
export function applyAlignmentToEditor(
  editor: Editor,
  align: TextAlignValue
): void {
  const from = editor.getCursor("from");
  const to = editor.getCursor("to");
  for (let ln = from.line; ln <= to.line; ln++) {
    const line = editor.getLine(ln);
    editor.setLine(ln, applyAlignmentToLine(line, align));
  }
}

/**
 * Pure text transformer for applying a `TextStylePreset` to a piece of Markdown text.
 * Strictly honors XNotes MD Phase 10's "Default = `null` = leave unchanged" contract!
 */
export function applyPresetToSegment(
  segment: string,
  preset: TextStylePreset
): string {
  let out = segment;

  if (preset.bold === true) {
    if (!(/^\*\*[\s\S]+\*\*$/.test(out.trim()))) {
      out = `**${out}**`;
    }
  } else if (preset.bold === false) {
    out = out.replace(/^\*\*([\s\S]+)\*\*$/, "$1");
  }

  if (preset.italic === true) {
    if (!(/^\*(?!\*)[\s\S]+(?<!\*)\*$/.test(out.trim()))) {
      out = `*${out}*`;
    }
  } else if (preset.italic === false) {
    out = out.replace(/^\*(?!\*)([\s\S]+)(?<!\*)\*$/, "$1");
  }

  const patch: InlineStylePatch = {};
  let hasPatch = false;
  if (preset.textColor !== null) {
    patch.color = preset.textColor;
    hasPatch = true;
  }
  if (preset.backgroundColor !== null) {
    patch.backgroundColor = preset.backgroundColor;
    hasPatch = true;
  }
  if (preset.sizePt !== null) {
    patch.sizePt = preset.sizePt;
    hasPatch = true;
  }

  if (hasPatch) {
    out = applyInlineStyleToString(out, patch);
  }
  return out;
}

/**
 * Applies a customizable `TextStylePreset` to the active Obsidian Editor:
 *  - Collapsed caret: styles the ENTIRE current line (preserving `#`/`-`/`>` prefix) without needing selection!
 *  - Active selection: styles strictly the selected text!
 *  - Alignment (when non-null): applies to every touched line!
 *  - Any `null` ("Default") property remains completely untouched!
 */
export function applyTextStylePresetToEditor(
  editor: Editor,
  preset: TextStylePreset
): void {
  const hasCharChanges =
    preset.sizePt !== null ||
    preset.textColor !== null ||
    preset.backgroundColor !== null ||
    preset.bold !== null ||
    preset.italic !== null;

  const hasSel = editor.somethingSelected();
  const from: EditorPosition = editor.getCursor("from");
  const to: EditorPosition = editor.getCursor("to");

  if (hasCharChanges) {
    if (hasSel) {
      const sel = editor.getSelection();
      editor.replaceSelection(applyPresetToSegment(sel, preset));
    } else {
      const line = editor.getLine(from.line);
      const { prefix, body } = splitMarkdownLinePrefix(line);
      if (body.trim().length > 0) {
        const nextBody = applyPresetToSegment(body, preset);
        editor.setLine(from.line, `${prefix}${nextBody}`);
      }
    }
  }

  if (preset.align !== null) {
    const startLn = from.line;
    const endLn = hasSel ? to.line : from.line;
    for (let ln = startLn; ln <= endLn; ln++) {
      editor.setLine(ln, applyAlignmentToLine(editor.getLine(ln), preset.align));
    }
  }
}

export function insertHorizontalRule(editor: Editor): void {
  const cur = editor.getCursor();
  const line = editor.getLine(cur.line);
  const sep = line.trim().length > 0 ? "\n\n---\n\n" : "---\n\n";
  editor.replaceRange(sep, cur, cur);
}

export function insertCodeBlock(editor: Editor, lang = ""): void {
  const sel = editor.getSelection();
  if (sel) {
    editor.replaceSelection(`\`\`\`${lang}\n${sel}\n\`\`\``);
    return;
  }
  const cur = editor.getCursor();
  editor.replaceRange(`\`\`\`${lang}\n\n\`\`\``, cur, cur);
  editor.setCursor({ line: cur.line + 1, ch: 0 });
}
