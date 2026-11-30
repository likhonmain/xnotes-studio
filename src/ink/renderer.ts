import {
  AnchorLayoutProvider,
  resolveAnchorRefPoint,
  resolveItemOrigin,
} from "../anchor/AnchorEngine";
import {
  NoteAnnotationDoc,
  Pt,
  Rect,
  ShapeItem,
  StrokeItem,
  StrokePoint,
} from "../core/types";
import { RawStrokePoint } from "./geometry";

export interface RenderViewportTransform {
  /** Content origin (`.cm-content` top-left) expressed in canvas CSS pixel coordinates. */
  offsetX: number;
  offsetY: number;
  canvasWidth: number;
  canvasHeight: number;
  dpr: number;
}

export interface RenderOverlayState {
  selectedIds: Set<string>;
  selectionBounds: Rect | null;
  lassoPolygon: Pt[] | null;
  eraserCursor: { x: number; y: number; r: number } | null;
  showAnchorIndicators: boolean;
  laserTrail: Array<{ x: number; y: number; alpha: number }>;
}

/**
 * Draws a single stroke (pen or highlighter) onto a 2D canvas context in world coordinates
 * (caller has already applied viewport translation).
 *
 * Uses smooth midpoint quadratic Bézier interpolation + pressure-modulated width segments
 * for silky S Pen handwriting.
 */
export function drawStroke(
  ctx: CanvasRenderingContext2D,
  points: ReadonlyArray<{ x: number; y: number; p: number }>,
  originX: number,
  originY: number,
  opts: {
    tool: "pen" | "highlighter";
    color: string;
    width: number;
    opacity: number;
    pressureEnabled: boolean;
  }
): void {
  const n = points.length;
  if (n === 0) return;

  ctx.save();
  ctx.globalAlpha = opts.opacity;
  ctx.strokeStyle = opts.color;
  ctx.fillStyle = opts.color;
  ctx.lineCap = opts.tool === "highlighter" ? "butt" : "round";
  ctx.lineJoin = "round";

  if (n === 1) {
    const p = points[0];
    const r = Math.max(
      0.7,
      (opts.width * (opts.pressureEnabled ? 0.55 + p.p * 0.85 : 1)) / 2
    );
    ctx.beginPath();
    ctx.arc(originX + p.x, originY + p.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  // Constant-width fast path for highlighters or non-pressure strokes
  if (!opts.pressureEnabled || opts.tool === "highlighter") {
    ctx.lineWidth = opts.width;
    ctx.beginPath();
    ctx.moveTo(originX + points[0].x, originY + points[0].y);
    if (n === 2) {
      ctx.lineTo(originX + points[1].x, originY + points[1].y);
    } else {
      for (let i = 1; i < n - 1; i++) {
        const cx = originX + points[i].x;
        const cy = originY + points[i].y;
        const mx = originX + (points[i].x + points[i + 1].x) / 2;
        const my = originY + (points[i].y + points[i + 1].y) / 2;
        ctx.quadraticCurveTo(cx, cy, mx, my);
      }
      ctx.lineTo(originX + points[n - 1].x, originY + points[n - 1].y);
    }
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Pressure-sensitive smooth variable-width fountain/ballpoint pen rendering
  let prevX = originX + points[0].x;
  let prevY = originY + points[0].y;
  let smoothedP = points[0].p;

  for (let i = 1; i < n; i++) {
    const cur = points[i];
    const next = i < n - 1 ? points[i + 1] : cur;
    const cx = originX + cur.x;
    const cy = originY + cur.y;
    const endX = i < n - 1 ? originX + (cur.x + next.x) / 2 : cx;
    const endY = i < n - 1 ? originY + (cur.y + next.y) / 2 : cy;

    // Exponentially smooth stylus pressure to eliminate micro-jitter
    smoothedP = smoothedP * 0.65 + cur.p * 0.35;
    const w = Math.max(0.6, opts.width * (0.45 + smoothedP * 0.95));

    ctx.beginPath();
    ctx.lineWidth = w;
    ctx.moveTo(prevX, prevY);
    if (i < n - 1) {
      ctx.quadraticCurveTo(cx, cy, endX, endY);
    } else {
      ctx.lineTo(endX, endY);
    }
    ctx.stroke();

    prevX = endX;
    prevY = endY;
  }

  ctx.restore();
}

/** Draws a single ShapeItem (line, arrow, rectangle, or ellipse). */
export function drawShape(
  ctx: CanvasRenderingContext2D,
  shape: Pick<
    ShapeItem,
    | "shape"
    | "color"
    | "fillColor"
    | "width"
    | "opacity"
    | "dashed"
    | "x1"
    | "y1"
    | "x2"
    | "y2"
    | "localWidth"
    | "localHeight"
    | "rotation"
  >,
  originX: number,
  originY: number
): void {
  ctx.save();
  ctx.globalAlpha = shape.opacity;
  ctx.strokeStyle = shape.color;
  ctx.lineWidth = shape.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (shape.dashed) {
    ctx.setLineDash([shape.width * 3, shape.width * 2.2]);
  }

  const cx = originX + shape.localWidth / 2;
  const cy = originY + shape.localHeight / 2;
  if (shape.rotation) {
    ctx.translate(cx, cy);
    ctx.rotate(shape.rotation);
    ctx.translate(-cx, -cy);
  }

  const ax = originX + shape.x1;
  const ay = originY + shape.y1;
  const bx = originX + shape.x2;
  const by = originY + shape.y2;

  if (shape.shape === "line" || shape.shape === "arrow") {
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();

    if (shape.shape === "arrow") {
      const angle = Math.atan2(by - ay, bx - ax);
      const headLen = Math.max(10, shape.width * 4.2);
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(
        bx - headLen * Math.cos(angle - Math.PI / 6),
        by - headLen * Math.sin(angle - Math.PI / 6)
      );
      ctx.moveTo(bx, by);
      ctx.lineTo(
        bx - headLen * Math.cos(angle + Math.PI / 6),
        by - headLen * Math.sin(angle + Math.PI / 6)
      );
      ctx.stroke();
    }
  } else if (shape.shape === "rect") {
    if (shape.fillColor) {
      ctx.fillStyle = shape.fillColor;
      ctx.fillRect(originX, originY, shape.localWidth, shape.localHeight);
    }
    ctx.strokeRect(originX, originY, shape.localWidth, shape.localHeight);
  } else if (shape.shape === "ellipse") {
    ctx.beginPath();
    ctx.ellipse(
      cx,
      cy,
      Math.max(1, shape.localWidth / 2),
      Math.max(1, shape.localHeight / 2),
      0,
      0,
      Math.PI * 2
    );
    if (shape.fillColor) {
      ctx.fillStyle = shape.fillColor;
      ctx.fill();
    }
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Full Base Canvas renderer: renders all visible highlighters (bottom pass),
 * pen strokes & shapes (top pass), optional anchor tethers, selection boxes,
 * and lasso loops with strict viewport culling for 120Hz performance on long notes.
 */
export function renderBaseCanvas(
  ctx: CanvasRenderingContext2D,
  doc: NoteAnnotationDoc,
  provider: AnchorLayoutProvider,
  vp: RenderViewportTransform,
  ui: RenderOverlayState
): void {
  ctx.save();
  ctx.setTransform(vp.dpr, 0, 0, vp.dpr, 0, 0);
  ctx.clearRect(0, 0, vp.canvasWidth, vp.canvasHeight);
  ctx.translate(vp.offsetX, vp.offsetY);

  const cullTop = -vp.offsetY - 180;
  const cullBottom = -vp.offsetY + vp.canvasHeight + 180;

  const visibleHighlights: Array<{ s: StrokeItem; origin: Pt }> = [];
  const visiblePens: Array<{ s: StrokeItem; origin: Pt }> = [];
  const visibleShapes: Array<{ sh: ShapeItem; origin: Pt }> = [];

  for (const s of doc.strokes) {
    const origin = resolveItemOrigin(s, provider, doc);
    if (
      origin.y + s.localHeight + s.width < cullTop ||
      origin.y - s.width > cullBottom
    ) {
      continue;
    }
    if (s.tool === "highlighter") {
      visibleHighlights.push({ s, origin });
    } else {
      visiblePens.push({ s, origin });
    }
  }

  for (const sh of doc.shapes) {
    const origin = resolveItemOrigin(sh, provider, doc);
    if (
      origin.y + sh.localHeight + sh.width < cullTop ||
      origin.y - sh.width > cullBottom
    ) {
      continue;
    }
    visibleShapes.push({ sh, origin });
  }

  // Pass 1: Highlighters strictly underneath pen strokes
  for (const { s, origin } of visibleHighlights) {
    drawStroke(ctx, s.points, origin.x, origin.y, {
      tool: "highlighter",
      color: s.color,
      width: s.width,
      opacity: s.opacity,
      pressureEnabled: false,
    });
  }

  // Pass 2: Pen strokes
  for (const { s, origin } of visiblePens) {
    drawStroke(ctx, s.points, origin.x, origin.y, {
      tool: "pen",
      color: s.color,
      width: s.width,
      opacity: s.opacity,
      pressureEnabled: s.pressureEnabled,
    });
  }

  // Pass 3: Shapes
  for (const { sh, origin } of visibleShapes) {
    drawShape(ctx, sh, origin.x, origin.y);
  }

  // Pass 4: Optional Visual Anchor Indicators (XNotes roadmap feature!)
  if (ui.showAnchorIndicators) {
    drawAnchorIndicators(
      ctx,
      doc,
      provider,
      ui.selectedIds,
      cullTop,
      cullBottom
    );
  }

  // Pass 5: Selection bounding box & corner resize handles
  if (ui.selectionBounds && ui.selectedIds.size > 0) {
    drawSelectionBox(ctx, ui.selectionBounds);
  }

  ctx.restore();
}

/** Renders the lightweight top live canvas (active stroke, shape preview, lasso loop, eraser ring, laser). */
export function renderLiveCanvas(
  ctx: CanvasRenderingContext2D,
  vp: RenderViewportTransform,
  live: {
    activeStroke?: {
      points: RawStrokePoint[];
      tool: "pen" | "highlighter";
      color: string;
      width: number;
      opacity: number;
      pressureEnabled: boolean;
    } | null;
    activeShape?: (Omit<ShapeItem, "id" | "anchor" | "createdAt"> & {
      origin: Pt;
    }) | null;
    lassoPolygon?: Pt[] | null;
    eraserCursor?: { x: number; y: number; r: number } | null;
    laserTrail?: Array<{ x: number; y: number; alpha: number }>;
  }
): void {
  ctx.save();
  ctx.setTransform(vp.dpr, 0, 0, vp.dpr, 0, 0);
  ctx.clearRect(0, 0, vp.canvasWidth, vp.canvasHeight);
  ctx.translate(vp.offsetX, vp.offsetY);

  if (live.activeStroke && live.activeStroke.points.length > 0) {
    drawStroke(ctx, live.activeStroke.points, 0, 0, {
      tool: live.activeStroke.tool,
      color: live.activeStroke.color,
      width: live.activeStroke.width,
      opacity: live.activeStroke.opacity,
      pressureEnabled: live.activeStroke.pressureEnabled,
    });
  }

  if (live.activeShape) {
    drawShape(ctx, live.activeShape, live.activeShape.origin.x, live.activeShape.origin.y);
  }

  if (live.lassoPolygon && live.lassoPolygon.length > 1) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(live.lassoPolygon[0].x, live.lassoPolygon[0].y);
    for (let i = 1; i < live.lassoPolygon.length; i++) {
      ctx.lineTo(live.lassoPolygon[i].x, live.lassoPolygon[i].y);
    }
    ctx.closePath();
    ctx.fillStyle = "rgba(59, 130, 246, 0.10)";
    ctx.fill();
    ctx.strokeStyle = "#3b82f6";
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.restore();
  }

  if (live.eraserCursor) {
    const { x, y, r } = live.eraserCursor;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(239, 68, 68, 0.14)";
    ctx.fill();
    ctx.strokeStyle = "rgba(239, 68, 68, 0.85)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  if (live.laserTrail && live.laserTrail.length > 1) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 1; i < live.laserTrail.length; i++) {
      const a = live.laserTrail[i - 1];
      const b = live.laserTrail[i];
      if (b.alpha <= 0.02) continue;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = `rgba(239, 68, 68, ${b.alpha * 0.9})`;
      ctx.lineWidth = 3.5 + b.alpha * 4;
      ctx.stroke();
    }
    const tip = live.laserTrail[live.laserTrail.length - 1];
    if (tip.alpha > 0.05) {
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 6, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 255, 255, ${tip.alpha})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(239, 68, 68, ${tip.alpha})`;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.restore();
}

function drawAnchorIndicators(
  ctx: CanvasRenderingContext2D,
  doc: NoteAnnotationDoc,
  provider: AnchorLayoutProvider,
  selectedIds: Set<string>,
  cullTop: number,
  cullBottom: number
): void {
  const showAll = selectedIds.size === 0;
  const drawTether = (
    id: string,
    anchor: StrokeItem["anchor"],
    origin: Pt,
    w: number,
    h: number
  ) => {
    if (!showAll && !selectedIds.has(id)) return;
    if (origin.y + h < cullTop || origin.y > cullBottom) return;
    const ref = resolveAnchorRefPoint(anchor, provider, doc);
    if (!ref) return;

    const color =
      anchor.kind === "fixed"
        ? "#9ca3af"
        : anchor.kind === "char"
          ? "#10b981"
          : anchor.kind === "inline-block"
            ? "#8b5cf6"
            : "#3b82f6";

    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 1.1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(origin.x + w / 2, origin.y + h / 2);
    ctx.lineTo(ref.x, ref.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(ref.x, ref.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  for (const s of doc.strokes) {
    drawTether(
      s.id,
      s.anchor,
      resolveItemOrigin(s, provider, doc),
      s.localWidth,
      s.localHeight
    );
  }
  for (const sh of doc.shapes) {
    drawTether(
      sh.id,
      sh.anchor,
      resolveItemOrigin(sh, provider, doc),
      sh.localWidth,
      sh.localHeight
    );
  }
  for (const img of doc.overlayImages) {
    drawTether(
      img.id,
      img.anchor,
      resolveItemOrigin(img, provider, doc),
      img.widthPx,
      img.heightPx
    );
  }
}

function drawSelectionBox(ctx: CanvasRenderingContext2D, b: Rect): void {
  const pad = 6;
  const x = b.left - pad;
  const y = b.top - pad;
  const w = Math.max(12, b.right - b.left + pad * 2);
  const h = Math.max(12, b.bottom - b.top + pad * 2);

  ctx.save();
  ctx.fillStyle = "rgba(59, 130, 246, 0.06)";
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = "#3b82f6";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 3]);
  ctx.strokeRect(x, y, w, h);

  // Corner resize handles
  ctx.setLineDash([]);
  const handles: Pt[] = [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
  for (const pt of handles) {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.strokeStyle = "#2563eb";
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.restore();
}

export function getSelectionHandleAt(
  bounds: Rect,
  pt: Pt,
  hitRadius = 16
): "nw" | "ne" | "se" | "sw" | "move" | null {
  const pad = 6;
  const x = bounds.left - pad;
  const y = bounds.top - pad;
  const r = bounds.right + pad;
  const b = bounds.bottom + pad;

  const corners: Array<{ name: "nw" | "ne" | "se" | "sw"; cx: number; cy: number }> = [
    { name: "nw", cx: x, cy: y },
    { name: "ne", cx: r, cy: y },
    { name: "se", cx: r, cy: b },
    { name: "sw", cx: x, cy: b },
  ];
  const r2 = hitRadius * hitRadius;
  for (const c of corners) {
    const dx = pt.x - c.cx;
    const dy = pt.y - c.cy;
    if (dx * dx + dy * dy <= r2) return c.name;
  }
  if (pt.x >= x && pt.x <= r && pt.y >= y && pt.y <= b) {
    return "move";
  }
  return null;
}
