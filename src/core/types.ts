export type ToolId =
  | "text"
  | "pen"
  | "highlighter"
  | "shape"
  | "eraser"
  | "lasso"
  | "laser";

export type ShapeKind = "line" | "arrow" | "rect" | "ellipse";
export type EraserMode = "stroke" | "point";
export type SideButtonAction =
  | "eraser-hold"
  | "eraser-toggle"
  | "lasso-hold"
  | "none";

export type ImagePlacementMode = "inline" | "overlay";
export type ImageAlign = "left" | "center" | "right";
export type SpacerPattern = "none" | "ruled" | "grid" | "dots";
export type PaperPattern = "none" | "ruled" | "grid" | "dots";
export type ToolbarDock = "top" | "bottom" | "left" | "right" | "floating";
export type StorageLocation = "hidden-folder" | "visible-folder" | "plugin-data";

export type AnchorKind =
  | "char"
  | "para"
  | "inline-block"
  | "embed-image"
  | "fixed";

export type HorizontalAnchor = "left" | "right";

export interface Pt {
  x: number;
  y: number;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface CropRect {
  /** Normalized 0..1 crop bounds relative to natural image dimensions. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AnchorFingerprint {
  /** FNV-1a 32-bit hex hash of trimmed paragraph text. */
  lineHash: string;
  /** Up to 160 chars of the anchored paragraph for fuzzy recovery. */
  lineText: string;
  /** Up to 24 chars immediately before charOffsetInPara. */
  prefix: string;
  /** Up to 24 chars starting at charOffsetInPara (anchored word or formula). */
  match: string;
  /** Up to 24 chars immediately after match. */
  suffix: string;
}

export interface FlowAnchor {
  kind: AnchorKind;
  /** 0-based document char offset of the anchored line's start. */
  paraStartPos: number;
  /** 0-based exact document char offset (word/math start for 'char', else line start + offset). */
  docPos: number;
  /** Character offset inside the anchored line (`docPos - paraStartPos`). */
  charOffsetInPara: number;
  /** 1-based line number in the markdown document (kept synced for Reading View & recovery). */
  lineNumber: number;
  /** Reference horizontal edge ('left' = content left edge, 'right' = content right edge). */
  horizontalAnchor: HorizontalAnchor;
  /** Constant pixel offset from resolved reference point to item top-left origin. */
  offsetX: number;
  /** Constant pixel offset from resolved reference point to item top-left origin. */
  offsetY: number;
  /** Links multi-stroke handwriting clusters, inline blocks, and image-overlay strokes. */
  clusterId: string;
  /** For 'embed-image' anchors: target image alt/src/filename token inside that line. */
  embedTarget?: string;
  /** Last measured content-relative char X for 'char' anchors (fallback in Reading View). */
  lastRefX?: number;
  /** Last known content-relative origin (safe fallback if anchor is unmounted). */
  fallbackX: number;
  fallbackY: number;
  /** Content fingerprint enabling zero-drift recovery after external edits. */
  fingerprint: AnchorFingerprint;
}

export interface StrokePoint {
  /** Local X relative to stroke bounding-box top-left (minX = 0). */
  x: number;
  /** Local Y relative to stroke bounding-box top-left (minY = 0). */
  y: number;
  /** Normalized stylus pressure in [0.05, 1.0]. */
  p: number;
  /** Relative timestamp delta in ms from stroke start. */
  t: number;
}

export interface StrokeItem {
  id: string;
  type: "stroke";
  tool: "pen" | "highlighter";
  color: string;
  width: number;
  opacity: number;
  pressureEnabled: boolean;
  points: StrokePoint[];
  localWidth: number;
  localHeight: number;
  anchor: FlowAnchor;
  createdAt: number;
}

export interface ShapeItem {
  id: string;
  type: "shape";
  shape: ShapeKind;
  color: string;
  fillColor: string | null;
  width: number;
  opacity: number;
  dashed: boolean;
  /** Start/end coordinates in local space relative to bounding-box top-left (0, 0). */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  localWidth: number;
  localHeight: number;
  rotation: number;
  anchor: FlowAnchor;
  createdAt: number;
}

export interface OverlayImageItem {
  id: string;
  type: "overlay-image";
  imagePath: string;
  widthPx: number;
  heightPx: number;
  naturalWidth: number;
  naturalHeight: number;
  rotation: number;
  opacity: number;
  crop: CropRect | null;
  locked: boolean;
  anchor: FlowAnchor;
  createdAt: number;
}

export interface InlineBlockItem {
  id: string;
  type: "writing-space" | "inline-image";
  anchor: FlowAnchor;
  heightPx: number;
  /** Writing space properties */
  pattern?: SpacerPattern;
  bgColor?: string | null;
  /** Inline push-text image properties */
  imagePath?: string;
  widthPx?: number;
  naturalWidth?: number;
  naturalHeight?: number;
  align?: ImageAlign;
  crop?: CropRect | null;
  caption?: string;
  locked?: boolean;
  createdAt: number;
}

export type CanvasAnnotationItem = StrokeItem | ShapeItem | OverlayImageItem;

export interface NoteMargins {
  uniform: boolean;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface NotePageStyle {
  paperColor: string | null;
  paperPattern: PaperPattern | null;
  lineSpacing: number | null;
  fontScale: number | null;
  headingColor: string | null;
  mathColor: string | null;
  margins: NoteMargins | null;
  virtualPageBreaks: boolean | null;
}

export interface NoteAnnotationDoc {
  version: number;
  notePath: string;
  updatedAt: number;
  strokes: StrokeItem[];
  shapes: ShapeItem[];
  overlayImages: OverlayImageItem[];
  inlineBlocks: InlineBlockItem[];
  pageStyle: NotePageStyle;
}

export type TextAlignValue = "left" | "center" | "right" | "justify";

/**
 * Customizable persistent text style preset (ported from XNotes MD Phase 10).
 * Any `null` property means "Default" (leave that attribute untouched on apply).
 */
export interface TextStylePreset {
  id: string;
  name: string;
  sizePt: number | null;
  textColor: string | null;
  backgroundColor: string | null;
  align: TextAlignValue | null;
  bold: boolean | null;
  italic: boolean | null;
}

export interface XNotesSettings {
  // Input & S Pen
  activeTool: ToolId;
  activeShape: ShapeKind;
  eraserMode: EraserMode;
  eraserRadiusPx: number;
  fingerDraws: boolean;
  sideButtonAction: SideButtonAction;
  sideButtonHoverErase: boolean;
  palmRejectionHoverMs: number;
  pressureSensitivity: boolean;

  // Brush presets
  penColor: string;
  penWidth: number;
  penColors: string[];
  highlighterColor: string;
  highlighterWidth: number;
  highlighterOpacity: number;
  highlighterColors: string[];
  highlighterStraightSnap: boolean;
  shapeColor: string;
  shapeFillColor: string | null;
  shapeWidth: number;
  shapeDashed: boolean;

  // Anchoring
  anchorAnnotationsToText: boolean;
  showAnchorIndicators: boolean;
  clusterTimeMs: number;
  clusterDistPx: number;
  defaultImageMode: ImagePlacementMode;
  defaultSpacerHeightPx: number;
  defaultSpacerPattern: SpacerPattern;

  // AI Markdown & Formatting
  autoNormalizeAiPaste: boolean;
  showTextFormatBar: boolean;
  showTextPresetsBar: boolean;
  textStylePresets: TextStylePreset[];

  // Page Style & Navigation
  globalPaperColor: string | null;
  globalPaperPattern: PaperPattern;
  globalLineSpacing: number;
  globalFontScale: number;
  globalHeadingColor: string | null;
  globalMathColor: string | null;
  globalMargins: NoteMargins;
  virtualPageBreaks: boolean;
  virtualPageHeightPx: number;
  showFloatingPageIndicator: boolean;
  customPaperSwatches: string[];

  // UI & Storage
  toolbarVisible: boolean;
  toolbarCollapsed: boolean;
  toolbarDock: ToolbarDock;
  toolbarFloatingX: number;
  toolbarFloatingY: number;
  storageLocation: StorageLocation;
  sidecarFolder: string;
  enableInReadingView: boolean;
}

export function createEmptyPageStyle(): NotePageStyle {
  return {
    paperColor: null,
    paperPattern: null,
    lineSpacing: null,
    fontScale: null,
    headingColor: null,
    mathColor: null,
    margins: null,
    virtualPageBreaks: null,
  };
}

export function createEmptyAnnotationDoc(notePath: string): NoteAnnotationDoc {
  return {
    version: 1,
    notePath,
    updatedAt: Date.now(),
    strokes: [],
    shapes: [],
    overlayImages: [],
    inlineBlocks: [],
    pageStyle: createEmptyPageStyle(),
  };
}

export function generateId(prefix = "xn"): string {
  const rand = Math.random().toString(36).slice(2, 9);
  const ts = Date.now().toString(36).slice(-5);
  return `${prefix}_${ts}${rand}`;
}

export function cloneDoc(doc: NoteAnnotationDoc): NoteAnnotationDoc {
  return JSON.parse(JSON.stringify(doc)) as NoteAnnotationDoc;
}

export function isDocEmpty(doc: NoteAnnotationDoc): boolean {
  const ps = doc.pageStyle;
  const hasStyle =
    ps.paperColor !== null ||
    ps.paperPattern !== null ||
    ps.lineSpacing !== null ||
    ps.fontScale !== null ||
    ps.headingColor !== null ||
    ps.mathColor !== null ||
    ps.margins !== null ||
    ps.virtualPageBreaks !== null;
  return (
    doc.strokes.length === 0 &&
    doc.shapes.length === 0 &&
    doc.overlayImages.length === 0 &&
    doc.inlineBlocks.length === 0 &&
    !hasStyle
  );
}
