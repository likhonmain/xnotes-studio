/**
 * Exact TypeScript port of XNotes MD Phase 8 `PageRangeParser.kt`.
 * Parses human page-range specs like `2-5, 8; 10–12` into sorted, deduplicated
 * 1-based page numbers, and formats selections back into canonical ranges.
 */

export interface PageRangeResult {
  pages: number[];
  error: string | null;
}

export function parsePageRanges(
  input: string,
  pageCount: number
): PageRangeResult {
  if (pageCount <= 0) {
    return { pages: [], error: "No pages available." };
  }
  const trimmed = input.trim();
  if (!trimmed) {
    return { pages: [], error: null };
  }

  const normalized = trimmed.replace(/[–—]/g, "-").replace(/;/g, ",");
  const parts = normalized.split(",");
  const set = new Set<number>();

  for (const rawPart of parts) {
    const token = rawPart.trim();
    if (!token) continue;

    if (token.includes("-")) {
      const pieces = token.split("-");
      if (pieces.length !== 2) {
        return { pages: [], error: `Invalid range "${token}".` };
      }
      const aStr = pieces[0].trim();
      const bStr = pieces[1].trim();
      if (!/^\d+$/.test(aStr) || !/^\d+$/.test(bStr)) {
        return { pages: [], error: `Invalid numbers in "${token}".` };
      }
      const a = parseInt(aStr, 10);
      const b = parseInt(bStr, 10);
      if (a < 1 || b > pageCount || a > b) {
        return {
          pages: [],
          error: `Range "${token}" must be within 1–${pageCount}.`,
        };
      }
      for (let p = a; p <= b; p++) set.add(p);
    } else {
      if (!/^\d+$/.test(token)) {
        return { pages: [], error: `Invalid page "${token}".` };
      }
      const p = parseInt(token, 10);
      if (p < 1 || p > pageCount) {
        return {
          pages: [],
          error: `Page ${p} is out of range (1–${pageCount}).`,
        };
      }
      set.add(p);
    }
  }

  const pages = Array.from(set).sort((a, b) => a - b);
  return { pages, error: null };
}

export function formatPageRanges(pages: ReadonlyArray<number>): string {
  const sorted = Array.from(new Set(pages))
    .filter((p) => Number.isInteger(p) && p >= 1)
    .sort((a, b) => a - b);
  if (sorted.length === 0) return "";

  const ranges: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    if (cur === prev + 1) {
      prev = cur;
    } else {
      ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
      start = cur;
      prev = cur;
    }
  }
  ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
  return ranges.join(", ");
}
