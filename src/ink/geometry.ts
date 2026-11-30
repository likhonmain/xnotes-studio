import {
  FlowAnchor,
  generateId,
  Pt,
  Rect,
  ShapeItem,
  ShapeKind,
  StrokeItem,
  StrokePoint,
} from "../core/types";

export interface RawStrokePoint {
  x: number;
  y: number;
  p: number;
  t: number;
}

export interface NormalizedStrokeGeometry {
  origin: Pt;
  localWidth: number;
  localHeight: number;
  bounds: Rect;
  points: StrokePoint[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clampPressure(p: number): number {
  if (!Number.isFinite(p) || p <= 0) return 0.5;
  return Math.max(0.05, Math.min(1.0, Math.round(p * 1000) / 1000));
}

/**
 * Simplifies raw stroke samples by dropping points closer than `minDistPx` to the
 * previous kept point (preserving start/end and pressure peaks), then normalizes
 * all coordinates relative to the stroke's bounding-box top-left `(0, 0)`.
 */
export function normalizeStrokePoints(
  raw: RawStrokePoint[],
  minDistPx = 1.2
): NormalizedStrokeGeometry {
  if (raw.length === 0) {
    return {
      origin: { x: 0, y: 0 },
      localWidth: 0,
      localHeight: 0,
      bounds: { left: 0, top: 0, right: 0, bottom: 0 },
      points: [],
    };
  }

  const minD2 = minDistPx * minDistPx;
  const kept: RawStrokePoint[] = [raw[0]];
  for (let i = 1; i < raw.length - 1; i++) {
    const prev = kept[kept.length - 1];
    const cur = raw[i];
    const dx = cur.x - prev.x;
    const dy = cur.y - prev.y;
    if (dx * dx + dy * dy >= minD2) {
      kept.push(cur);
    }
  }
  if (raw.length > 1) {
    kept.push(raw[raw.length - 1]);
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of kept) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }

  const t0 = kept[0].t;
  const points: StrokePoint[] = kept.map((pt) => ({
    x: round2(pt.x - minX),
    y: round2(pt.y - minY),
    p: clampPressure(pt.p),
    t: Math.max(0, Math.round(pt.t - t0)),
  }));

  const origin = { x: round2(minX), y: round2(minY) };
  const localWidth = round2(maxX - minX);
  const localHeight = round2(maxY - minY);

  return {
    origin,
    localWidth,
    localHeight,
    bounds: {
      left: origin.x,
      top: origin.y,
      right: origin.x + localWidth,
      bottom: origin.y + localHeight,
    },
    points,
  };
}

/** Normalizes a two-point shape into local coordinates relative to bounding-box top-left. */
export function normalizeShapeGeometry(
  start: Pt,
  end: Pt
): {
  origin: Pt;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  localWidth: number;
  localHeight: number;
  bounds: Rect;
} {
  const left = Math.min(start.x, end.x);
  const top = Math.min(start.y, end.y);
  const right = Math.max(start.x, end.x);
  const bottom = Math.max(start.y, end.y);
  return {
    origin: { x: round2(left), y: round2(top) },
    x1: round2(start.x - left),
    y1: round2(start.y - top),
    x2: round2(end.x - left),
    y2: round2(end.y - top),
    localWidth: round2(Math.max(1, right - left)),
    localHeight: round2(Math.max(1, bottom - top)),
    bounds: {
      left: round2(left),
      top: round2(top),
      right: round2(Math.max(left + 1, right)),
      bottom: round2(Math.max(top + 1, bottom)),
    },
  };
}

export function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq > 0 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx - px;
  const cy = ay + t * dy - py;
  return cx * cx + cy * cy;
}

/** True when a circle at world `(x, y)` with radius `r` hits `stroke` positioned at `origin`. */
export function hitTestStroke(
  stroke: StrokeItem,
  origin: Pt,
  x: number,
  y: number,
  r: number
): boolean {
  const pad = r + stroke.width * 0.65;
  if (
    x < origin.x - pad ||
    x > origin.x + stroke.localWidth + pad ||
    y < origin.y - pad ||
    y > origin.y + stroke.localHeight + pad
  ) {
    return false;
  }

  const pts = stroke.points;
  if (pts.length === 0) return false;
  const limSq = pad * pad;
  const lx = x - origin.x;
  const ly = y - origin.y;

  if (pts.length === 1) {
    const dx = pts[0].x - lx;
    const dy = pts[0].y - ly;
    return dx * dx + dy * dy <= limSq;
  }

  for (let i = 0; i < pts.length - 1; i++) {
    if (
      pointToSegmentDistSq(
        lx,
        ly,
        pts[i].x,
        pts[i].y,
        pts[i + 1].x,
        pts[i + 1].y
      ) <= limSq
    ) {
      return true;
    }
  }
  return false;
}

/** True when a circle at world `(x, y)` with radius `r` hits `shape` positioned at `origin`. */
export function hitTestShape(
  shape: ShapeItem,
  origin: Pt,
  x: number,
  y: number,
  r: number
): boolean {
  const pad = r + shape.width * 0.75 + 4;
  if (
    x < origin.x - pad ||
    x > origin.x + shape.localWidth + pad ||
    y < origin.y - pad ||
    y > origin.y + shape.localHeight + pad
  ) {
    return false;
  }

  const lx = x - origin.x;
  const ly = y - origin.y;
  const limSq = pad * pad;

  if (shape.shape === "line" || shape.shape === "arrow") {
    return (
      pointToSegmentDistSq(lx, ly, shape.x1, shape.y1, shape.x2, shape.y2) <=
      limSq
    );
  }

  if (shape.shape === "rect") {
    const w = shape.localWidth;
    const h = shape.localHeight;
    if (shape.fillColor && lx >= 0 && lx <= w && ly >= 0 && ly <= h) {
      return true;
    }
    return (
      pointToSegmentDistSq(lx, ly, 0, 0, w, 0) <= limSq ||
      pointToSegmentDistSq(lx, ly, w, 0, w, h) <= limSq ||
      pointToSegmentDistSq(lx, ly, w, h, 0, h) <= limSq ||
      pointToSegmentDistSq(lx, ly, 0, h, 0, 0) <= limSq
    );
  }

  // Ellipse
  const cx = shape.localWidth / 2;
  const cy = shape.localHeight / 2;
  const rx = Math.max(1, cx);
  const ry = Math.max(1, cy);
  const nx = (lx - cx) / rx;
  const ny = (ly - cy) / ry;
  const normDist = Math.hypot(nx, ny);
  if (shape.fillColor && normDist <= 1) return true;
  const tol = pad / Math.max(1, Math.min(rx, ry));
  return Math.abs(normDist - 1) <= tol;
}

/**
 * Precision Point Eraser: splits `stroke` around world circle `(x, y, r)`,
 * returning the surviving sub-strokes with accurately shifted anchor offsets.
 */
export function eraseStrokeByPoints(
  stroke: StrokeItem,
  origin: Pt,
  x: number,
  y: number,
  r: number
): { hit: boolean; remaining: StrokeItem[] } {
  if (!hitTestStroke(stroke, origin, x, y, r)) {
    return { hit: false, remaining: [stroke] };
  }

  const lx = x - origin.x;
  const ly = y - origin.y;
  const effR = r + stroke.width * 0.45;
  const effR2 = effR * effR;

  const chunks: RawStrokePoint[][] = [];
  let current: RawStrokePoint[] = [];

  for (let i = 0; i < stroke.points.length; i++) {
    const pt = stroke.points[i];
    const dx = pt.x - lx;
    const dy = pt.y - ly;
    const inside = dx * dx + dy * dy <= effR2;
    if (inside) {
      if (current.length >= 2) {
        chunks.push(current);
      }
      current = [];
    } else {
      current.push({
        x: origin.x + pt.x,
        y: origin.y + pt.y,
        p: pt.p,
        t: pt.t,
      });
    }
  }
  if (current.length >= 2) {
    chunks.push(current);
  }

  // If stroke had a segment crossing the circle without any vertex inside,
  // treat as hit and split along segment crossing!
  if (chunks.length === 1 && chunks[0].length === stroke.points.length) {
    const splitChunks: RawStrokePoint[][] = [];
    let segChunk: RawStrokePoint[] = [];
    for (let i = 0; i < stroke.points.length; i++) {
      const pt = stroke.points[i];
      const worldPt: RawStrokePoint = {
        x: origin.x + pt.x,
        y: origin.y + pt.y,
        p: pt.p,
        t: pt.t,
      };
      segChunk.push(worldPt);
      if (i < stroke.points.length - 1) {
        const next = stroke.points[i + 1];
        if (
          pointToSegmentDistSq(lx, ly, pt.x, pt.y, next.x, next.y) <= effR2
        ) {
          if (segChunk.length >= 2) splitChunks.push(segChunk);
          segChunk = [];
        }
      }
    }
    if (segChunk.length >= 2) splitChunks.push(segChunk);
    return buildSubStrokes(stroke, origin, splitChunks);
  }

  return buildSubStrokes(stroke, origin, chunks);
}

function buildSubStrokes(
  stroke: StrokeItem,
  oldOrigin: Pt,
  chunks: RawStrokePoint[][]
): { hit: boolean; remaining: StrokeItem[] } {
  const remaining: StrokeItem[] = [];
  for (const chunk of chunks) {
    const norm = normalizeStrokePoints(chunk, 0.5);
    if (norm.points.length < 2) continue;
    const dx = norm.origin.x - oldOrigin.x;
    const dy = norm.origin.y - oldOrigin.y;
    const nextAnchor: FlowAnchor = {
      ...stroke.anchor,
      offsetX: round2(stroke.anchor.offsetX + dx),
      offsetY: round2(stroke.anchor.offsetY + dy),
      fallbackX: round2(norm.origin.x),
      fallbackY: round2(norm.origin.y),
      fingerprint: { ...stroke.anchor.fingerprint },
    };
    remaining.push({
      ...stroke,
      id: generateId("st"),
      points: norm.points,
      localWidth: norm.localWidth,
      localHeight: norm.localHeight,
      anchor: nextAnchor,
    });
  }
  return { hit: true, remaining };
}

/** Standard ray-casting point-in-polygon check for freehand Lasso selection. */
export function pointInPolygon(pt: Pt, polygon: Pt[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** True if at least 40% of stroke vertices (or bounding-box center) lie inside the lasso loop. */
export function isStrokeInsideLasso(
  stroke: StrokeItem,
  origin: Pt,
  polygon: Pt[]
): boolean {
  if (polygon.length < 3 || stroke.points.length === 0) return false;
  const center: Pt = {
    x: origin.x + stroke.localWidth / 2,
    y: origin.y + stroke.localHeight / 2,
  };
  if (pointInPolygon(center, polygon)) return true;
  let insideCount = 0;
  const step = Math.max(1, Math.floor(stroke.points.length / 20));
  let sampled = 0;
  for (let i = 0; i < stroke.points.length; i += step) {
    sampled++;
    if (
      pointInPolygon(
        { x: origin.x + stroke.points[i].x, y: origin.y + stroke.points[i].y },
        polygon
      )
    ) {
      insideCount++;
    }
  }
  return sampled > 0 && insideCount / sampled >= 0.4;
}

/** True if center or >= 2 corners of `rect` lie inside the lasso polygon. */
export function isRectInsideLasso(rect: Rect, polygon: Pt[]): boolean {
  if (polygon.length < 3) return false;
  const center: Pt = {
    x: (rect.left + rect.right) / 2,
    y: (rect.top + rect.bottom) / 2,
  };
  if (pointInPolygon(center, polygon)) return true;
  const corners: Pt[] = [
    { x: rect.left, y: rect.top },
    { x: rect.right, y: rect.top },
    { x: rect.right, y: rect.bottom },
    { x: rect.left, y: rect.bottom },
  ];
  let count = 0;
  for (const c of corners) {
    if (pointInPolygon(c, polygon)) count++;
  }
  return count >= 2;
}

/** Scales a StrokeItem's local coordinates uniformly/non-uniformly in place. */
export function scaleStrokeLocal(
  stroke: StrokeItem,
  scaleX: number,
  scaleY: number
): void {
  const sx = Math.max(0.1, Math.min(20, scaleX));
  const sy = Math.max(0.1, Math.min(20, scaleY));
  for (const pt of stroke.points) {
    pt.x = round2(pt.x * sx);
    pt.y = round2(pt.y * sy);
  }
  stroke.localWidth = round2(stroke.localWidth * sx);
  stroke.localHeight = round2(stroke.localHeight * sy);
}

/** Scales a ShapeItem's local coordinates in place. */
export function scaleShapeLocal(
  shape: ShapeItem,
  scaleX: number,
  scaleY: number
): void {
  const sx = Math.max(0.1, Math.min(20, scaleX));
  const sy = Math.max(0.1, Math.min(20, scaleY));
  shape.x1 = round2(shape.x1 * sx);
  shape.y1 = round2(shape.y1 * sy);
  shape.x2 = round2(shape.x2 * sx);
  shape.y2 = round2(shape.y2 * sy);
  shape.localWidth = round2(Math.max(1, shape.localWidth * sx));
  shape.localHeight = round2(Math.max(1, shape.localHeight * sy));
}

export function buildShapePreview(
  shape: ShapeKind,
  start: Pt,
  end: Pt,
  color: string,
  fillColor: string | null,
  width: number,
  dashed: boolean
): Omit<ShapeItem, "id" | "anchor" | "createdAt"> & { origin: Pt } {
  const geom = normalizeShapeGeometry(start, end);
  return {
    type: "shape",
    shape,
    color,
    fillColor,
    width,
    opacity: 1,
    dashed,
    x1: geom.x1,
    y1: geom.y1,
    x2: geom.x2,
    y2: geom.y2,
    localWidth: geom.localWidth,
    localHeight: geom.localHeight,
    rotation: 0,
    origin: geom.origin,
  };
}
