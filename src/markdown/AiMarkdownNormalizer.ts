/**
 * Exact TypeScript port of XNotes MD's `AiMarkdownNormalizer.kt` (Phases 2 & 6).
 *
 * Preprocesses raw AI Markdown (ChatGPT, DeepSeek, Gemini, Claude) into clean
 * Obsidian-ready CommonMark + MathJax/LaTeX without ever corrupting fenced code
 * blocks, inline backtick code spans, escaped `\\` line breaks, or currency (`$5 and $10`).
 */

const FENCE_RE = /^(\s*(?:>\s?)*)(`{3,}|~{3,})/;
const LIST_QUOTE_PREFIX_RE =
  /^(\s*(?:>\s?)*)((?:[*+-]|\d{1,9}[.)])[ \t]+)?(.*)$/;
const SINGLE_LINE_DOLLAR_RE = /^\$\$(.+?)\$\$\s*$/;
const SINGLE_LINE_BRACKET_RE = /^\\\[(.+?)\\\]\s*$/;
const INLINE_CODE_SPLIT_RE = /(`+[^`]*?`+)/g;
const INLINE_PAREN_MATH_RE = /(^|[^\\])\\\((.+?)\\\)/g;
const INLINE_BRACKET_MATH_RE = /(^|[^\\])\\\[(.+?)\\\]/g;
const INLINE_DOUBLE_DOLLAR_RE = /(?<!\\)\$\$([^\n]+?)\$\$/g;
const BR_TAG_RE = /<br\s*\/?>/gi;
const HEADING_LINE_RE = /^#{1,6}\s+\S/m;
const LIST_LINE_RE = /^\s*(?:[-*+]|\d{1,9}[.)])\s+\S/gm;
const TABLE_SEP_RE =
  /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/m;
const INLINE_DOLLAR_MATH_RE = /(?<!\\)\$(?!\s)([^$\n]+?)(?<!\s)\$/;
const BOLD_RE = /\*\*[^*\n]+?\*\*/;
const BLOCKQUOTE_RE = /^>\s+\S/m;

const UNSUPPORTED_LATEX_ALIASES: Record<string, string> = {
  lt: "<",
  gt: ">",
  impliedby: "\\Leftarrow",
  ohm: "\\Omega",
  colon: ":",
  Box: "\\square",
  Diamond: "\\diamond",
  sout: "\\cancel",
  phase: "\\angle",
  newline: "\\\\",
};

function isAsciiLetter(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

/**
 * Character-by-character LaTeX alias sanitizer. Preserves `\\` line breaks
 * (e.g. `a \\lt` stays `a \\lt`, NOT mangled).
 */
export function sanitizeLatexForRenderer(latex: string): string {
  if (!latex.includes("\\")) return latex;
  const n = latex.length;
  let out = "";
  let i = 0;
  while (i < n) {
    const c = latex[i];
    if (c !== "\\") {
      out += c;
      i++;
      continue;
    }
    if (i + 1 < n && latex[i + 1] === "\\") {
      out += "\\\\";
      i += 2;
      continue;
    }
    if (i + 1 < n && isAsciiLetter(latex[i + 1])) {
      let j = i + 1;
      while (j < n && isAsciiLetter(latex[j])) j++;
      const cmd = latex.slice(i + 1, j);
      const rep = UNSUPPORTED_LATEX_ALIASES[cmd];
      out += rep !== undefined ? rep : latex.slice(i, j);
      i = j;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function stripLatexComment(line: string): string {
  let i = 0;
  while (i < line.length) {
    if (line[i] === "\\" && i + 1 < line.length) {
      i += 2;
      continue;
    }
    if (line[i] === "%") {
      return line.slice(0, i).trimEnd();
    }
    i++;
  }
  return line;
}

function looksLikeMathBody(body: string): boolean {
  if (!body) return false;
  if (/[\\^_=]/.test(body)) return true;
  if (/^[0-9.,]+$/.test(body)) return false;
  return /[+\-*/<>()[\]{}]/.test(body) && /[a-zA-Z]/.test(body);
}

function findUnescapedSingleDollar(s: string, from: number): number {
  let j = from;
  while (j < s.length) {
    if (s[j] === "\\" && j + 1 < s.length) {
      j += 2;
      continue;
    }
    if (s[j] === "$") {
      if (j + 1 < s.length && s[j + 1] === "$") return -1;
      return j;
    }
    j++;
  }
  return -1;
}

function trimAsymmetricInlineDollars(s: string): string {
  if (!s.includes("$")) return s;
  let out = "";
  let i = 0;
  while (i < s.length) {
    if (
      s[i] === "$" &&
      (i === 0 || s[i - 1] !== "\\") &&
      !(i + 1 < s.length && s[i + 1] === "$")
    ) {
      const close = findUnescapedSingleDollar(s, i + 1);
      if (close > i + 1) {
        const inner = s.slice(i + 1, close);
        const trimmed = inner.trim();
        const firstWs = inner.length > 0 && /\s/.test(inner[0]);
        const lastWs = inner.length > 0 && /\s/.test(inner[inner.length - 1]);
        const asymmetric = inner.length > 0 && firstWs !== lastWs;
        const symmetricSpaced = inner.length > 0 && firstWs && lastWs;
        const tight = inner.length > 0 && !firstWs && !lastWs;
        if (
          (asymmetric || symmetricSpaced) &&
          trimmed.length > 0 &&
          looksLikeMathBody(trimmed)
        ) {
          out += `$${sanitizeLatexForRenderer(trimmed)}$`;
          i = close + 1;
          continue;
        } else if (tight && inner.includes("\\")) {
          out += `$${sanitizeLatexForRenderer(inner)}$`;
          i = close + 1;
          continue;
        }
      }
    }
    out += s[i];
    i++;
  }
  return out;
}

function normalizeInlineMathSegment(seg: string): string {
  let s = seg.replace(INLINE_PAREN_MATH_RE, (_m, pre: string, body: string) => {
    return `${pre}$${sanitizeLatexForRenderer(body.trim())}$`;
  });
  s = s.replace(INLINE_BRACKET_MATH_RE, (_m, pre: string, body: string) => {
    return `${pre}$$${sanitizeLatexForRenderer(body.trim())}$$`;
  });
  if (s.includes("$$")) {
    s = s.replace(INLINE_DOUBLE_DOLLAR_RE, (_m, body: string) => {
      return `$$${sanitizeLatexForRenderer(body)}$$`;
    });
  }
  s = trimAsymmetricInlineDollars(s);
  return s;
}

function normalizeInlineOutsideCode(line: string): string {
  let out = "";
  let last = 0;
  INLINE_CODE_SPLIT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = INLINE_CODE_SPLIT_RE.exec(line)) !== null) {
    if (m.index > last) {
      out += normalizeInlineMathSegment(line.slice(last, m.index));
    }
    out += m[0];
    last = m.index + m[0].length;
  }
  if (last < line.length) {
    out += normalizeInlineMathSegment(line.slice(last));
  }
  return out;
}

/**
 * Normalizes AI-generated Markdown + LaTeX into clean Obsidian Markdown.
 */
export function normalizeAiMarkdown(raw: string): string {
  if (!raw) return raw;
  const lines = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const out: string[] = [];

  let fenceChar = "";
  let fenceLen = 0;
  let mathMode: 0 | 1 | 2 = 0; // 0 = none, 1 = $$, 2 = \[
  let mathPrefix = "";

  for (const line of lines) {
    const fm = FENCE_RE.exec(line);
    if (fenceLen > 0) {
      out.push(line);
      if (
        fm &&
        fm[2][0] === fenceChar &&
        fm[2].length >= fenceLen &&
        line.slice(fm.index + fm[0].length).trim() === ""
      ) {
        fenceLen = 0;
      }
      continue;
    }

    if (mathMode === 2) {
      const trimmedEnd = line.trimEnd();
      if (trimmedEnd.endsWith("\\]") && !trimmedEnd.endsWith("\\\\]")) {
        const body = sanitizeLatexForRenderer(
          stripLatexComment(trimmedEnd.slice(0, -2))
        );
        if (body.trim()) out.push(body);
        out.push(`${mathPrefix}$$`);
        mathMode = 0;
      } else {
        out.push(sanitizeLatexForRenderer(stripLatexComment(line)));
      }
      continue;
    }

    if (mathMode === 1) {
      const trimmedEnd = line.trimEnd();
      if (trimmedEnd.trim() === "$$") {
        out.push(`${mathPrefix}$$`);
        mathMode = 0;
      } else if (trimmedEnd.endsWith("$$") && !trimmedEnd.endsWith("\\$$")) {
        const body = sanitizeLatexForRenderer(
          stripLatexComment(trimmedEnd.slice(0, -2))
        );
        if (body.trim()) out.push(body);
        out.push(`${mathPrefix}$$`);
        mathMode = 0;
      } else {
        out.push(sanitizeLatexForRenderer(stripLatexComment(line)));
      }
      continue;
    }

    if (fm) {
      fenceChar = fm[2][0];
      fenceLen = fm[2].length;
      out.push(line);
      continue;
    }

    const pm = LIST_QUOTE_PREFIX_RE.exec(line);
    const pre = pm?.[1] ?? "";
    const marker = pm?.[2] ?? "";
    const body = pm?.[3] ?? line;
    const cont = pre + " ".repeat(marker.replace(/\t/g, "    ").length);
    const open = pre + marker;

    const singleDollar = SINGLE_LINE_DOLLAR_RE.exec(body);
    const singleBracket = SINGLE_LINE_BRACKET_RE.exec(body);

    if (
      singleDollar &&
      singleDollar[1].trim() &&
      !singleDollar[1].includes("$$")
    ) {
      out.push(`${open}$$`);
      out.push(
        `${cont}${sanitizeLatexForRenderer(stripLatexComment(singleDollar[1])).trim()}`
      );
      out.push(`${cont}$$`);
    } else if (singleBracket && singleBracket[1].trim()) {
      out.push(`${open}$$`);
      out.push(
        `${cont}${sanitizeLatexForRenderer(stripLatexComment(singleBracket[1])).trim()}`
      );
      out.push(`${cont}$$`);
    } else if (body.trim() === "\\[") {
      out.push(`${open}$$`);
      mathMode = 2;
      mathPrefix = cont;
    } else if (body.startsWith("\\[") && !body.includes("\\]")) {
      out.push(`${open}$$`);
      const rest = sanitizeLatexForRenderer(
        stripLatexComment(body.slice(2))
      ).trim();
      if (rest) out.push(`${cont}${rest}`);
      mathMode = 2;
      mathPrefix = cont;
    } else if (body.trim() === "$$") {
      out.push(`${open}$$`);
      mathMode = 1;
      mathPrefix = cont;
    } else if (body.startsWith("$$") && !body.slice(2).includes("$$")) {
      out.push(`${open}$$`);
      const rest = sanitizeLatexForRenderer(
        stripLatexComment(body.slice(2))
      ).trim();
      if (rest) out.push(`${cont}${rest}`);
      mathMode = 1;
      mathPrefix = cont;
    } else {
      const normalizedInline = normalizeInlineOutsideCode(line);
      if (normalizedInline.trimStart().startsWith("|")) {
        out.push(normalizedInline.replace(BR_TAG_RE, " "));
      } else if (BR_TAG_RE.test(normalizedInline)) {
        BR_TAG_RE.lastIndex = 0;
        const pieces = normalizedInline.split(BR_TAG_RE);
        for (let idx = 0; idx < pieces.length; idx++) {
          out.push(idx < pieces.length - 1 ? `${pieces[idx]}  ` : pieces[idx]);
        }
      } else {
        out.push(normalizedInline);
      }
    }
  }

  if (mathMode !== 0) {
    out.push(`${mathPrefix}$$`);
  }

  return out.join("\n");
}

/** True when `text` looks like structured AI Markdown/LaTeX rather than plain prose. */
export function looksLikeMarkdown(text: string): boolean {
  const t = text.trim();
  if (t.length < 3) return false;
  if (
    t.includes("$$") ||
    t.includes("\\[") ||
    t.includes("\\(") ||
    t.includes("```")
  ) {
    return true;
  }
  if (HEADING_LINE_RE.test(t)) return true;
  if (TABLE_SEP_RE.test(t)) return true;
  if (BOLD_RE.test(t)) return true;
  const dm = INLINE_DOLLAR_MATH_RE.exec(t);
  if (dm && looksLikeMathBody(dm[1])) return true;
  LIST_LINE_RE.lastIndex = 0;
  let listHits = 0;
  while (LIST_LINE_RE.exec(t) !== null) {
    listHits++;
    if (listHits >= 2) return true;
  }
  if (BLOCKQUOTE_RE.test(t) && t.includes("\n")) return true;
  return false;
}

/** True only when `normalizeAiMarkdown(text)` would actually improve `text`. */
export function needsAiNormalization(text: string): boolean {
  if (!text || text.length < 3) return false;
  if (
    !text.includes("\\[") &&
    !text.includes("\\(") &&
    !text.includes("$$") &&
    !text.includes("$") &&
    !/<br\s*\/?>/i.test(text)
  ) {
    return false;
  }
  return normalizeAiMarkdown(text) !== text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

/** Relative sRGB luminance in [0, 1] for `#rgb` or `#rrggbb` hex colors. */
export function hexLuminance(hex: string): number {
  const clean = hex.trim().replace(/^#/, "");
  let r = 255;
  let g = 255;
  let b = 255;
  if (clean.length === 3) {
    r = parseInt(clean[0] + clean[0], 16);
    g = parseInt(clean[1] + clean[1], 16);
    b = parseInt(clean[2] + clean[2], 16);
  } else if (clean.length >= 6) {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
  }
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return 1;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

export function isLightPaper(hex: string): boolean {
  return hexLuminance(hex) > 0.5;
}

export function contrastInkForPaper(
  paperHex: string,
  darkInk = "#1c1c1c",
  lightInk = "#ececec"
): string {
  return isLightPaper(paperHex) ? darkInk : lightInk;
}
