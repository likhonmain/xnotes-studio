import { ChangeDesc, Text } from "@codemirror/state";
import {
  AnchorFingerprint,
  AnchorKind,
  CanvasAnnotationItem,
  FlowAnchor,
  generateId,
  HorizontalAnchor,
  InlineBlockItem,
  NoteAnnotationDoc,
  OverlayImageItem,
  Pt,
  Rect,
  StrokeItem,
} from "../core/types";

export const TEXT_COL_PAD = 28;
export const CHAR_VERT_MIN_REACH = 84;
export const PARA_VERT_REACH = 280;
export const DEFAULT_CLUSTER_TIME_MS = 2500;
export const DEFAULT_CLUSTER_DIST_PX = 140;
export const DEFAULT_SPACER_HEIGHT_PX = 240;
export const MIN_SPACER_HEIGHT_PX = 60;
export const MAX_SPACER_HEIGHT_PX = 1600;

export interface LayoutLineMetric {
  lineNumber: number; // 1-based
  from: number;
  to: number;
  text: string;
  top: number; // relative to content top
  bottom: number;
  height: number;
}

export interface EmbedImageMetric {
  lineNumber: number;
  paraStartPos: number;
  target: string;
  rect: Rect; // content-relative
}

export interface InlineBlockMetric {
  blockId: string;
  type: "writing-space" | "inline-image";
  rect: Rect; // outer widget content-relative rect
  imageRect: Rect | null; // inner image box content-relative rect (for inline-image)
}

/**
 * Abstraction over Live Preview (CM6) and Reading View DOM metrics.
 * All coordinates are in content-column space where (0, 0) is the top-left of `.cm-content`
 * (or `.markdown-preview-sizer` in Reading View).
 */
export interface AnchorLayoutProvider {
  getContentWidth(): number;
  getLineMetricByPos(pos: number): LayoutLineMetric | null;
  getLineMetricByNumber(lineNumber: number): LayoutLineMetric | null;
  getVisibleLineMetrics(): LayoutLineMetric[];
  /** Content-relative { x, top, bottom } for a document char pos (with optional match hint for Reading View), or null. */
  getCharCoords(pos: number, matchHint?: string): { x: number; top: number; bottom: number } | null;
  /** Document char offset closest to content-relative point (x, y), or null. */
  getPosAtContentPoint(x: number, y: number): number | null;
  /** Live rendered rect for an inline block (writing space or push-text image). */
  getInlineBlockMetric(blockId: string): InlineBlockMetric | null;
  getAllInlineBlockMetrics(): InlineBlockMetric[];
  /** Live rendered native Obsidian markdown image embeds (`![[...]]` / `![]()`). */
  getVisibleEmbedImages(): EmbedImageMetric[];
  /** Look up a native embed image metric on a specific line. */
  getEmbedImageForLine(lineNumber: number, target?: string): EmbedImageMetric | null;
}

export interface ClusterTracker {
  lastTimeMs: number;
  lastBounds: Rect | null;
  lastAnchor: FlowAnchor | null;
}

export function createClusterTracker(): ClusterTracker {
  return {
    lastTimeMs: 0,
    lastBounds: null,
    lastAnchor: null,
  };
}

export function resetClusterTracker(tracker: ClusterTracker): void {
  tracker.lastTimeMs = 0;
  tracker.lastBounds = null;
  tracker.lastAnchor = null;
}

/** Deterministic FNV-1a 32-bit hex hash of a line string. */
export function fnv1aHex(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function buildFingerprint(
  lineText: string,
  charOffsetInPara: number
): AnchorFingerprint {
  const safeOffset = Math.max(0, Math.min(charOffsetInPara, lineText.length));
  const prefixStart = Math.max(0, safeOffset - 24);
  const matchEnd = Math.min(lineText.length, safeOffset + 24);
  const suffixEnd = Math.min(lineText.length, matchEnd + 24);
  return {
    lineHash: fnv1aHex(lineText.trim()),
    lineText: lineText.slice(0, 160),
    prefix: lineText.slice(prefixStart, safeOffset),
    match: lineText.slice(safeOffset, matchEnd),
    suffix: lineText.slice(matchEnd, suffixEnd),
  };
}

/**
 * Snaps `offset` within `lineText` to the start of the enclosing inline/display
 * LaTeX formula (`$...$` / `$$...$$`) or word — exact port of XNotes MD's
 * `AnchorEngine.snapToWordOrMathStart`.
 */
export function snapToWordOrMathStart(lineText: string, offset: number): number {
  const len = lineText.length;
  if (len === 0) return 0;
  const clamped = Math.max(0, Math.min(offset, len));

  // 1. Check inline/display math spans ($...$ or $$...$$)
  const mathRe = /(?<!\\)\$\$[\s\S]*?(?<!\\)\$\$|(?<!\\)\$(?!\s)[^$\n]+?(?<!\s)(?<!\\)\$/g;
  let m: RegExpExecArray | null;
  while ((m = mathRe.exec(lineText)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (clamped >= start && clamped <= end) {
      return start;
    }
  }

  // 2. Snap to start of enclosing word
  let idx = Math.min(clamped, len - 1);
  if (/\s/.test(lineText[idx]) && idx > 0 && !/\s/.test(lineText[idx - 1])) {
    idx--;
  }
  if (/\s/.test(lineText[idx])) {
    return clamped;
  }
  while (idx > 0 && !/\s/.test(lineText[idx - 1])) {
    idx--;
  }
  return idx;
}

export function verticalDist(y: number, top: number, bottom: number): number {
  if (y < top) return top - y;
  if (y > bottom) return y - bottom;
  return 0;
}

export function rectDistance(a: Rect, b: Rect): number {
  const dx = Math.max(0, a.left - b.right, b.left - a.right);
  const dy = Math.max(0, a.top - b.bottom, b.top - a.bottom);
  return Math.hypot(dx, dy);
}

export function rectsIntersect(a: Rect, b: Rect, pad = 0): boolean {
  return (
    a.right + pad >= b.left &&
    a.left - pad <= b.right &&
    a.bottom + pad >= b.top &&
    a.top - pad <= b.bottom
  );
}

export function itemLocalSize(item: CanvasAnnotationItem): { w: number; h: number } {
  if (item.type === "overlay-image") {
    return { w: item.widthPx, h: item.heightPx };
  }
  return { w: item.localWidth, h: item.localHeight };
}

/**
 * Resolves an anchor's live reference point `(x, y)` in content-column coordinates.
 * Returns `null` only if the line cannot be measured yet.
 */
export function resolveAnchorRefPoint(
  anchor: FlowAnchor,
  provider: AnchorLayoutProvider,
  doc?: NoteAnnotationDoc,
  isInlineBlockHost = false
): Pt | null {
  if (anchor.kind === "fixed") {
    return { x: 0, y: 0 };
  }

  if (anchor.kind === "inline-block") {
    const metric = provider.getInlineBlockMetric(anchor.clusterId);
    if (metric) {
      // Strokes drawn on top of a push-text inline image anchor to the inner image box
      // so changing Left/Center/Right alignment carries all overlay strokes horizontally too!
      if (!isInlineBlockHost && metric.type === "inline-image" && metric.imageRect) {
        return { x: metric.imageRect.left, y: metric.imageRect.top };
      }
      return { x: metric.rect.left, y: metric.rect.top };
    }
    // Fallback to anchored line bottom when widget is virtualized offscreen
    const lineMetric =
      provider.getLineMetricByPos(anchor.paraStartPos) ??
      provider.getLineMetricByNumber(anchor.lineNumber);
    if (lineMetric) {
      return { x: 0, y: lineMetric.bottom };
    }
    return null;
  }

  if (anchor.kind === "embed-image") {
    const embed = provider.getEmbedImageForLine(anchor.lineNumber, anchor.embedTarget);
    if (embed) {
      return { x: embed.rect.left, y: embed.rect.top };
    }
    const lineMetric =
      provider.getLineMetricByPos(anchor.paraStartPos) ??
      provider.getLineMetricByNumber(anchor.lineNumber);
    if (lineMetric) {
      return { x: 0, y: lineMetric.top };
    }
    return null;
  }

  const contentWidth = provider.getContentWidth();

  if (anchor.kind === "char") {
    const charCoords = provider.getCharCoords(anchor.docPos, anchor.fingerprint.match);
    if (charCoords) {
      return { x: charCoords.x, y: charCoords.bottom };
    }
    // Offscreen or Reading View line fallback: resolve vertical line position + lastRefX
    const lineMetric =
      provider.getLineMetricByPos(anchor.paraStartPos) ??
      provider.getLineMetricByNumber(anchor.lineNumber);
    if (lineMetric) {
      const refX =
        typeof anchor.lastRefX === "number"
          ? anchor.lastRefX
          : anchor.horizontalAnchor === "right"
            ? contentWidth
            : 0;
      return { x: refX, y: lineMetric.bottom };
    }
    return null;
  }

  // PARA anchor
  const lineMetric =
    provider.getLineMetricByPos(anchor.paraStartPos) ??
    provider.getLineMetricByNumber(anchor.lineNumber);
  if (!lineMetric) return null;
  const refX = anchor.horizontalAnchor === "right" ? contentWidth : 0;
  return { x: refX, y: lineMetric.top };
}

/**
 * Computes the live content-relative origin `(x, y)` of any canvas annotation item
 * purely from `resolvedRef + (offsetX, offsetY)` — guaranteeing ZERO cumulative
 * floating-point drift across infinite edits, reflows, and Undo/Redo cycles!
 */
export function resolveItemOrigin(
  item: CanvasAnnotationItem,
  provider: AnchorLayoutProvider,
  doc?: NoteAnnotationDoc
): Pt {
  if (item.anchor.kind === "fixed") {
    return { x: item.anchor.offsetX, y: item.anchor.offsetY };
  }
  const ref = resolveAnchorRefPoint(item.anchor, provider, doc, false);
  if (!ref) {
    return { x: item.anchor.fallbackX, y: item.anchor.fallbackY };
  }
  return {
    x: ref.x + item.anchor.offsetX,
    y: ref.y + item.anchor.offsetY,
  };
}

export function resolveItemBounds(
  item: CanvasAnnotationItem,
  provider: AnchorLayoutProvider,
  doc?: NoteAnnotationDoc
): Rect {
  const origin = resolveItemOrigin(item, provider, doc);
  const { w, h } = itemLocalSize(item);
  return {
    left: origin.x,
    top: origin.y,
    right: origin.x + Math.max(1, w),
    bottom: origin.y + Math.max(1, h),
  };
}

/**
 * Computes the optimal FlowAnchor for a newly placed or manually moved item,
 * replicating every XNotes MD binding priority (writing space capture, inline/overlay/embed
 * image inheritance, multi-stroke handwriting clustering, word/math CHAR snapping,
 * and left/right PARA margin anchoring).
 */
export function computeAnchorForItem(params: {
  itemType: "stroke" | "shape" | "overlay-image";
  origin: Pt;
  bounds: Rect;
  doc: NoteAnnotationDoc;
  provider: AnchorLayoutProvider;
  autoAnchor: boolean;
  isMove: boolean;
  forcePin?: boolean;
  tracker?: ClusterTracker | null;
  nowMs?: number;
  clusterTimeMs?: number;
  clusterDistPx?: number;
  sharedAnchor?: FlowAnchor | null;
  sharedRef?: Pt | null;
}): FlowAnchor {
  const {
    itemType,
    origin,
    bounds,
    doc,
    provider,
    autoAnchor,
    isMove,
    forcePin = false,
    tracker = null,
    nowMs = Date.now(),
    clusterTimeMs = DEFAULT_CLUSTER_TIME_MS,
    clusterDistPx = DEFAULT_CLUSTER_DIST_PX,
    sharedAnchor = null,
    sharedRef = null,
  } = params;

  const makeFixed = (): FlowAnchor => ({
    kind: "fixed",
    paraStartPos: 0,
    docPos: 0,
    charOffsetInPara: 0,
    lineNumber: 1,
    horizontalAnchor: "left",
    offsetX: origin.x,
    offsetY: origin.y,
    clusterId: generateId("cl"),
    fallbackX: origin.x,
    fallbackY: origin.y,
    fingerprint: buildFingerprint("", 0),
  });

  if (!autoAnchor && !forcePin) {
    return makeFixed();
  }

  // 1. Multi-item move group anchor sharing
  if (sharedAnchor && sharedRef && itemType !== "overlay-image") {
    return {
      ...sharedAnchor,
      offsetX: origin.x - sharedRef.x,
      offsetY: origin.y - sharedRef.y,
      fallbackX: origin.x,
      fallbackY: origin.y,
      fingerprint: { ...sharedAnchor.fingerprint },
    };
  }

  const centerX = (bounds.left + bounds.right) / 2;
  const centerY = (bounds.top + bounds.bottom) / 2;

  // 2. Drawing on top of an already-anchored OverlayImageItem -> inherit its anchor!
  if (!isMove && itemType !== "overlay-image") {
    for (let i = doc.overlayImages.length - 1; i >= 0; i--) {
      const hostImg = doc.overlayImages[i];
      const hostBounds = resolveItemBounds(hostImg, provider, doc);
      const centerIn =
        centerX >= hostBounds.left - 6 &&
        centerX <= hostBounds.right + 6 &&
        centerY >= hostBounds.top - 6 &&
        centerY <= hostBounds.bottom + 6;
      if (centerIn) {
        const hostRef = resolveAnchorRefPoint(hostImg.anchor, provider, doc);
        if (hostRef) {
          return {
            ...hostImg.anchor,
            offsetX: origin.x - hostRef.x,
            offsetY: origin.y - hostRef.y,
            fallbackX: origin.x,
            fallbackY: origin.y,
            fingerprint: { ...hostImg.anchor.fingerprint },
          };
        }
      }
    }
  }

  // 2b. Drawing or dropping a stroke/shape inside an InlineBlock (Push-Text Image OR Writing Space)!
  if (itemType !== "overlay-image") {
    const inlineMetrics = provider.getAllInlineBlockMetrics();
    for (const metric of inlineMetrics) {
      const hostBlock = doc.inlineBlocks.find((b) => b.id === metric.blockId);
      if (!hostBlock) continue;

      if (metric.type === "inline-image" && metric.imageRect) {
        const ir = metric.imageRect;
        const centerIn =
          centerX >= ir.left - 4 &&
          centerX <= ir.right + 4 &&
          centerY >= ir.top - 4 &&
          centerY <= ir.bottom + 4;
        if (centerIn) {
          return {
            ...hostBlock.anchor,
            kind: "inline-block",
            clusterId: hostBlock.id,
            offsetX: origin.x - ir.left,
            offsetY: origin.y - ir.top,
            fallbackX: origin.x,
            fallbackY: origin.y,
            fingerprint: { ...hostBlock.anchor.fingerprint },
          };
        }
      }

      if (metric.type === "writing-space") {
        const inVert =
          centerY >= metric.rect.top - 4 && centerY <= metric.rect.bottom + 4;
        const inHoriz =
          bounds.right >= metric.rect.left - TEXT_COL_PAD &&
          bounds.left <= metric.rect.right + TEXT_COL_PAD;
        if (inVert && inHoriz) {
          return {
            ...hostBlock.anchor,
            kind: "inline-block",
            clusterId: hostBlock.id,
            offsetX: origin.x - metric.rect.left,
            offsetY: origin.y - metric.rect.top,
            fallbackX: origin.x,
            fallbackY: origin.y,
            fingerprint: { ...hostBlock.anchor.fingerprint },
          };
        }
      }
    }
  }

  // 2c. Drawing on top of a native Obsidian `![[image.png]]` embed -> lock directly to that embed!
  if (!isMove && itemType !== "overlay-image") {
    const embeds = provider.getVisibleEmbedImages();
    for (const embed of embeds) {
      const centerIn =
        centerX >= embed.rect.left - 6 &&
        centerX <= embed.rect.right + 6 &&
        centerY >= embed.rect.top - 6 &&
        centerY <= embed.rect.bottom + 6;
      if (centerIn) {
        const lineMetric = provider.getLineMetricByNumber(embed.lineNumber);
        const lineText = lineMetric?.text ?? "";
        return {
          kind: "embed-image",
          paraStartPos: embed.paraStartPos,
          docPos: embed.paraStartPos,
          charOffsetInPara: 0,
          lineNumber: embed.lineNumber,
          horizontalAnchor: "left",
          offsetX: origin.x - embed.rect.left,
          offsetY: origin.y - embed.rect.top,
          clusterId: generateId("emb"),
          embedTarget: embed.target,
          fallbackX: origin.x,
          fallbackY: origin.y,
          fingerprint: buildFingerprint(lineText, 0),
        };
      }
    }
  }

  // 3. Multi-stroke handwriting clustering (consecutive strokes share one anchor)
  if (!isMove && itemType === "stroke" && tracker) {
    const prevAnchor = tracker.lastAnchor;
    const prevBounds = tracker.lastBounds;
    if (
      prevAnchor &&
      prevBounds &&
      prevAnchor.kind !== "fixed" &&
      nowMs - tracker.lastTimeMs >= 0 &&
      nowMs - tracker.lastTimeMs <= clusterTimeMs &&
      rectDistance(prevBounds, bounds) <= clusterDistPx
    ) {
      const ref = resolveAnchorRefPoint(prevAnchor, provider, doc);
      if (ref) {
        return {
          ...prevAnchor,
          offsetX: origin.x - ref.x,
          offsetY: origin.y - ref.y,
          fallbackX: origin.x,
          fallbackY: origin.y,
          fingerprint: { ...prevAnchor.fingerprint },
        };
      }
    }
  }

  // 4. Find nearest visible text line
  const lines = provider.getVisibleLineMetrics();
  if (lines.length === 0) {
    return makeFixed();
  }

  let nearest = lines[0];
  let bestDist = verticalDist(centerY, nearest.top, nearest.bottom);
  for (let i = 1; i < lines.length; i++) {
    const d = verticalDist(centerY, lines[i].top, lines[i].bottom);
    if (d < bestDist) {
      bestDist = d;
      nearest = lines[i];
    }
  }

  const contentWidth = provider.getContentWidth();
  const horizontalAnchor: HorizontalAnchor =
    origin.x > contentWidth * 0.85 ? "right" : "left";
  const paraRefX = horizontalAnchor === "right" ? contentWidth : 0;

  // Overlay images & forced pins use PARA anchoring so they track vertical reflow cleanly
  if (itemType === "overlay-image" || forcePin) {
    return {
      kind: "para",
      paraStartPos: nearest.from,
      docPos: nearest.from,
      charOffsetInPara: 0,
      lineNumber: nearest.lineNumber,
      horizontalAnchor,
      offsetX: origin.x - paraRefX,
      offsetY: origin.y - nearest.top,
      clusterId: generateId("cl"),
      fallbackX: origin.x,
      fallbackY: origin.y,
      fingerprint: buildFingerprint(nearest.text, 0),
    };
  }

  const overlapsTextCol =
    bounds.right >= -TEXT_COL_PAD && bounds.left <= contentWidth + TEXT_COL_PAD;
  const charReach = Math.max(nearest.height * 2.0, CHAR_VERT_MIN_REACH);

  // 5. CHAR anchoring for circles/underlines directly over words or LaTeX equations
  if (overlapsTextCol && bestDist <= charReach && nearest.text.trim().length > 0) {
    const centerX = (bounds.left + bounds.right) / 2;
    const rawPos = provider.getPosAtContentPoint(centerX, centerY);
    if (rawPos !== null && rawPos >= nearest.from && rawPos <= nearest.to) {
      const rawOffset = rawPos - nearest.from;
      const snappedOffset = snapToWordOrMathStart(nearest.text, rawOffset);
      const snappedPos = nearest.from + snappedOffset;
      const charCoords = provider.getCharCoords(snappedPos);
      // Only bind CHAR when the stroke is genuinely near the resolved word/equation horizontally
      // (a margin note written far in the empty right space past a short heading binds PARA!).
      const horizNear =
        charCoords !== null &&
        bounds.right >= charCoords.x - 48 &&
        bounds.left <= charCoords.x + 160;
      if (charCoords && horizNear) {
        return {
          kind: "char",
          paraStartPos: nearest.from,
          docPos: snappedPos,
          charOffsetInPara: snappedOffset,
          lineNumber: nearest.lineNumber,
          horizontalAnchor: "left",
          offsetX: origin.x - charCoords.x,
          offsetY: origin.y - charCoords.bottom,
          clusterId: generateId("cl"),
          lastRefX: charCoords.x,
          fallbackX: origin.x,
          fallbackY: origin.y,
          fingerprint: buildFingerprint(nearest.text, snappedOffset),
        };
      }
    }
  }

  // 6. PARA anchoring for margin notes & nearby annotations
  if (bestDist <= PARA_VERT_REACH || autoAnchor) {
    return {
      kind: "para",
      paraStartPos: nearest.from,
      docPos: nearest.from,
      charOffsetInPara: 0,
      lineNumber: nearest.lineNumber,
      horizontalAnchor,
      offsetX: origin.x - paraRefX,
      offsetY: origin.y - nearest.top,
      clusterId: generateId("cl"),
      fallbackX: origin.x,
      fallbackY: origin.y,
      fingerprint: buildFingerprint(nearest.text, 0),
    };
  }

  return makeFixed();
}

/** Creates a FlowAnchor for a new inline block (Writing Space or Push-Text Image) right below `line`. */
export function createInlineBlockAnchor(
  blockId: string,
  lineNumber: number,
  paraStartPos: number,
  lineText: string
): FlowAnchor {
  return {
    kind: "inline-block",
    paraStartPos,
    docPos: paraStartPos,
    charOffsetInPara: 0,
    lineNumber,
    horizontalAnchor: "left",
    offsetX: 0,
    offsetY: 0,
    clusterId: blockId,
    fallbackX: 0,
    fallbackY: 0,
    fingerprint: buildFingerprint(lineText, 0),
  };
}

/**
 * Updates a single FlowAnchor through a CodeMirror 6 ChangeSet (`tr.changes`).
 * Handles:
 *  - Insertions/deletions on earlier pages (e.g. Page 3 -> Page 7/8 with zero drift)
 *  - Enter at offset 0 (pushes whole paragraph + its anchors & inline blocks down)
 *  - Enter at end of line (keeps inline blocks right below original paragraph)
 *  - Enter mid-paragraph (moves anchors on the tail + inline blocks onto the split tail line)
 *  - Typing inside the anchored paragraph (shifts charOffset accurately)
 *  - Backspace merges and Undo/Redo (exact inverse mapping)
 */
export function mapAnchorThroughChanges(
  anchor: FlowAnchor,
  changes: ChangeDesc,
  oldDoc: Text,
  newDoc: Text
): FlowAnchor {
  if (anchor.kind === "fixed") return anchor;

  const oldLen = oldDoc.length;
  const clampedOldPara = Math.max(0, Math.min(anchor.paraStartPos, oldLen));
  const clampedOldDoc = Math.max(0, Math.min(anchor.docPos, oldLen));
  const oldLine = oldDoc.lineAt(clampedOldPara);

  let newParaStart: number;
  let newDocPos: number;

  if (anchor.kind === "inline-block") {
    // Non-empty paragraph: track oldLine.to with assoc = -1:
    //  - Enter at line start (pos == oldLine.from) shifts oldLine.to down -> travels with pushed line!
    //  - Enter mid-paragraph (from < pos < to) shifts oldLine.to onto tail -> stays below full paragraph!
    //  - Enter at line end (pos == oldLine.to) keeps assoc=-1 on original line -> stays right below it!
    // Empty paragraph (oldLine.from === oldLine.to): use assoc = 1 so Enter above pushes it down.
    const mappedEnd =
      oldLine.length > 0
        ? changes.mapPos(oldLine.to, -1)
        : changes.mapPos(oldLine.from, 1);
    const clamped = Math.max(0, Math.min(mappedEnd, newDoc.length));
    const targetLine = newDoc.lineAt(clamped);
    newParaStart = targetLine.from;
    newDocPos = targetLine.from;
  } else {
    // CHAR, PARA, EMBED_IMAGE:
    // Map exact docPos with assoc = 1 so inserting text before docPos (including Enter at offset 0)
    // moves docPos forward with the text it was pinned to!
    const mappedPos = changes.mapPos(clampedOldDoc, 1);
    newDocPos = Math.max(0, Math.min(mappedPos, newDoc.length));
    const targetLine = newDoc.lineAt(newDocPos);
    newParaStart = targetLine.from;
  }

  const targetLine = newDoc.lineAt(newParaStart);
  const newCharOffset = Math.max(
    0,
    Math.min(newDocPos - targetLine.from, targetLine.length)
  );
  const newLineNumber = targetLine.number;

  // Preserve previous fingerprint if line text became empty (so Undo or external restore stays smart),
  // otherwise refresh fingerprint cleanly from live line text.
  const nextFingerprint =
    targetLine.text.trim().length > 0
      ? buildFingerprint(targetLine.text, newCharOffset)
      : anchor.fingerprint;

  if (
    newParaStart === anchor.paraStartPos &&
    newDocPos === anchor.docPos &&
    newCharOffset === anchor.charOffsetInPara &&
    newLineNumber === anchor.lineNumber &&
    nextFingerprint.lineHash === anchor.fingerprint.lineHash
  ) {
    return anchor;
  }

  return {
    ...anchor,
    paraStartPos: newParaStart,
    docPos: targetLine.from + newCharOffset,
    charOffsetInPara: newCharOffset,
    lineNumber: newLineNumber,
    fingerprint: nextFingerprint,
  };
}

/**
 * Maps EVERY anchor in a NoteAnnotationDoc through a live CM6 ChangeSet.
 * Returns `true` if any anchor changed.
 */
export function mapDocAnchorsThroughChanges(
  doc: NoteAnnotationDoc,
  changes: ChangeDesc,
  oldDoc: Text,
  newDoc: Text
): boolean {
  let changed = false;

  for (const s of doc.strokes) {
    const next = mapAnchorThroughChanges(s.anchor, changes, oldDoc, newDoc);
    if (next !== s.anchor) {
      s.anchor = next;
      changed = true;
    }
  }
  for (const sh of doc.shapes) {
    const next = mapAnchorThroughChanges(sh.anchor, changes, oldDoc, newDoc);
    if (next !== sh.anchor) {
      sh.anchor = next;
      changed = true;
    }
  }
  for (const img of doc.overlayImages) {
    const next = mapAnchorThroughChanges(img.anchor, changes, oldDoc, newDoc);
    if (next !== img.anchor) {
      img.anchor = next;
      changed = true;
    }
  }
  for (const blk of doc.inlineBlocks) {
    const next = mapAnchorThroughChanges(blk.anchor, changes, oldDoc, newDoc);
    if (next !== blk.anchor) {
      blk.anchor = next;
      changed = true;
    }
  }

  return changed;
}

/** Bigram Dice similarity in [0, 1] for fast fuzzy paragraph recovery. */
function bigramSimilarity(a: string, b: string): number {
  const s1 = a.trim().toLowerCase();
  const s2 = b.trim().toLowerCase();
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return s1 === s2 ? 1 : 0;

  const map = new Map<string, number>();
  for (let i = 0; i < s1.length - 1; i++) {
    const bg = s1.slice(i, i + 2);
    map.set(bg, (map.get(bg) ?? 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < s2.length - 1; i++) {
    const bg = s2.slice(i, i + 2);
    const count = map.get(bg) ?? 0;
    if (count > 0) {
      hits++;
      map.set(bg, count - 1);
    }
  }
  return (2 * hits) / (s1.length - 1 + (s2.length - 1));
}

interface ParsedDocLine {
  lineNumber: number; // 1-based
  from: number;
  to: number;
  text: string;
  hash: string;
}

function parseDocLines(markdownText: string): ParsedDocLine[] {
  const rawLines = markdownText.split("\n");
  const lines: ParsedDocLine[] = [];
  let pos = 0;
  for (let i = 0; i < rawLines.length; i++) {
    const text = rawLines[i];
    const from = pos;
    const to = pos + text.length;
    lines.push({
      lineNumber: i + 1,
      from,
      to,
      text,
      hash: fnv1aHex(text.trim()),
    });
    pos = to + 1; // '\n'
  }
  return lines;
}

function locateCharOffsetInLine(
  lineText: string,
  anchor: FlowAnchor
): number {
  const fp = anchor.fingerprint;
  if (!fp.match) {
    return Math.max(0, Math.min(anchor.charOffsetInPara, lineText.length));
  }
  // Check exact existing offset first
  if (
    anchor.charOffsetInPara >= 0 &&
    anchor.charOffsetInPara + fp.match.length <= lineText.length &&
    lineText.slice(
      anchor.charOffsetInPara,
      anchor.charOffsetInPara + fp.match.length
    ) === fp.match
  ) {
    return anchor.charOffsetInPara;
  }
  // Search with prefix + match context
  if (fp.prefix) {
    const combined = fp.prefix + fp.match;
    const idx = lineText.indexOf(combined);
    if (idx !== -1) return idx + fp.prefix.length;
  }
  // Search for match alone (pick closest to previous offset)
  let bestIdx = -1;
  let bestDist = Infinity;
  let start = 0;
  while (start <= lineText.length) {
    const idx = lineText.indexOf(fp.match, start);
    if (idx === -1) break;
    const dist = Math.abs(idx - anchor.charOffsetInPara);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = idx;
    }
    start = idx + 1;
  }
  if (bestIdx !== -1) return bestIdx;
  return Math.max(0, Math.min(anchor.charOffsetInPara, lineText.length));
}

function reconcileSingleAnchor(
  anchor: FlowAnchor,
  lines: ParsedDocLine[],
  hashIndex: Map<string, ParsedDocLine[]>
): FlowAnchor {
  if (anchor.kind === "fixed" || lines.length === 0) return anchor;

  const fp = anchor.fingerprint;
  let targetLine: ParsedDocLine | null = null;

  // 1. Fast path: stored lineNumber still matches exact hash
  const atStored = lines[anchor.lineNumber - 1];
  if (atStored && fp.lineHash && atStored.hash === fp.lineHash) {
    targetLine = atStored;
  }

  // 2. Exact hash lookup anywhere in document (handles arbitrary lines added/removed above!)
  if (!targetLine && fp.lineHash && fp.lineText.trim().length > 0) {
    const candidates = hashIndex.get(fp.lineHash);
    if (candidates && candidates.length === 1) {
      targetLine = candidates[0];
    } else if (candidates && candidates.length > 1) {
      // Tie-break duplicate identical lines by closest distance to stored lineNumber
      targetLine = candidates.reduce((best, cur) =>
        Math.abs(cur.lineNumber - anchor.lineNumber) <
        Math.abs(best.lineNumber - anchor.lineNumber)
          ? cur
          : best
      );
    }
  }

  // 3. Fuzzy fingerprint recovery (handles external edits INSIDE the anchored paragraph too!)
  if (!targetLine && fp.lineText.trim().length >= 3) {
    let bestScore = 0;
    let bestCandidate: ParsedDocLine | null = null;
    const maxLineSpan = Math.max(lines.length, 1);

    for (const line of lines) {
      if (line.text.trim().length === 0) continue;
      let score = 0;
      if (fp.match.trim().length >= 3 && line.text.includes(fp.match)) {
        score += 0.45;
      }
      if (fp.prefix.trim().length >= 3 && line.text.includes(fp.prefix)) {
        score += 0.15;
      }
      if (fp.suffix.trim().length >= 3 && line.text.includes(fp.suffix)) {
        score += 0.15;
      }
      score += 0.35 * bigramSimilarity(fp.lineText, line.text);
      // Tiny tie-breaker favoring closer lines when text similarity is equal
      const distPenalty =
        0.04 * (Math.abs(line.lineNumber - anchor.lineNumber) / maxLineSpan);
      const net = score - distPenalty;
      if (net > bestScore) {
        bestScore = net;
        bestCandidate = line;
      }
    }

    if (bestCandidate && bestScore >= 0.42) {
      targetLine = bestCandidate;
    }
  }

  // 4. Graceful clamp fallback
  if (!targetLine) {
    const clampedIdx = Math.max(0, Math.min(anchor.lineNumber - 1, lines.length - 1));
    targetLine = lines[clampedIdx];
  }

  const nextCharOffset =
    anchor.kind === "char"
      ? locateCharOffsetInLine(targetLine.text, anchor)
      : 0;
  const nextDocPos = targetLine.from + nextCharOffset;

  if (
    targetLine.from === anchor.paraStartPos &&
    nextDocPos === anchor.docPos &&
    nextCharOffset === anchor.charOffsetInPara &&
    targetLine.lineNumber === anchor.lineNumber
  ) {
    return anchor;
  }

  return {
    ...anchor,
    paraStartPos: targetLine.from,
    docPos: nextDocPos,
    charOffsetInPara: nextCharOffset,
    lineNumber: targetLine.lineNumber,
    fingerprint:
      targetLine.text.trim().length > 0
        ? buildFingerprint(targetLine.text, nextCharOffset)
        : anchor.fingerprint,
  };
}

/**
 * Reconciles all anchors in `doc` against raw markdown text — recovering exact
 * paragraph & character positions even after external edits outside Obsidian/CM6!
 */
export function reconcileDocAnchors(
  doc: NoteAnnotationDoc,
  markdownText: string
): boolean {
  const lines = parseDocLines(markdownText);
  if (lines.length === 0) return false;

  const hashIndex = new Map<string, ParsedDocLine[]>();
  for (const line of lines) {
    let arr = hashIndex.get(line.hash);
    if (!arr) {
      arr = [];
      hashIndex.set(line.hash, arr);
    }
    arr.push(line);
  }

  let changed = false;
  for (const s of doc.strokes) {
    const next = reconcileSingleAnchor(s.anchor, lines, hashIndex);
    if (next !== s.anchor) {
      s.anchor = next;
      changed = true;
    }
  }
  for (const sh of doc.shapes) {
    const next = reconcileSingleAnchor(sh.anchor, lines, hashIndex);
    if (next !== sh.anchor) {
      sh.anchor = next;
      changed = true;
    }
  }
  for (const img of doc.overlayImages) {
    const next = reconcileSingleAnchor(img.anchor, lines, hashIndex);
    if (next !== img.anchor) {
      img.anchor = next;
      changed = true;
    }
  }
  for (const blk of doc.inlineBlocks) {
    const next = reconcileSingleAnchor(blk.anchor, lines, hashIndex);
    if (next !== blk.anchor) {
      blk.anchor = next;
      changed = true;
    }
  }

  // Ensure inline-block child strokes stay synced with their parent block's reconciled line/pos
  const blockMap = new Map<string, InlineBlockItem>();
  for (const b of doc.inlineBlocks) blockMap.set(b.id, b);

  for (const s of doc.strokes) {
    if (s.anchor.kind === "inline-block") {
      const parent = blockMap.get(s.anchor.clusterId);
      if (parent && parent.anchor.paraStartPos !== s.anchor.paraStartPos) {
        s.anchor = {
          ...s.anchor,
          paraStartPos: parent.anchor.paraStartPos,
          docPos: parent.anchor.docPos,
          lineNumber: parent.anchor.lineNumber,
          fingerprint: { ...parent.anchor.fingerprint },
        };
        changed = true;
      }
    }
  }
  for (const sh of doc.shapes) {
    if (sh.anchor.kind === "inline-block") {
      const parent = blockMap.get(sh.anchor.clusterId);
      if (parent && parent.anchor.paraStartPos !== sh.anchor.paraStartPos) {
        sh.anchor = {
          ...sh.anchor,
          paraStartPos: parent.anchor.paraStartPos,
          docPos: parent.anchor.docPos,
          lineNumber: parent.anchor.lineNumber,
          fingerprint: { ...parent.anchor.fingerprint },
        };
        changed = true;
      }
    }
  }

  return changed;
}

/**
 * Updates all strokes/shapes anchored to an inline block when that inline block
 * is dragged to a different paragraph (exact port of XNotes MD's overlay stroke carry).
 */
export function carryInlineBlockChildren(
  doc: NoteAnnotationDoc,
  blockId: string,
  newBlockAnchor: FlowAnchor
): void {
  const update = (a: FlowAnchor): FlowAnchor =>
    a.kind === "inline-block" && a.clusterId === blockId
      ? {
          ...a,
          paraStartPos: newBlockAnchor.paraStartPos,
          docPos: newBlockAnchor.docPos,
          lineNumber: newBlockAnchor.lineNumber,
          fingerprint: { ...newBlockAnchor.fingerprint },
        }
      : a;

  for (const s of doc.strokes) s.anchor = update(s.anchor);
  for (const sh of doc.shapes) sh.anchor = update(sh.anchor);
}
