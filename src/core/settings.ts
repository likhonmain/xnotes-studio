import { TextStylePreset, XNotesSettings } from "./types";

export const DEFAULT_PEN_COLORS: string[] = [
  "#1c1c1c", // Deep Charcoal
  "#1d4ed8", // Cobalt Blue
  "#dc2626", // Crimson Red
  "#15803d", // Emerald Green
  "#7c3aed", // Royal Violet
  "#ea580c", // Tangelo Orange
  "#ffffff", // Pure White (for dark paper)
];

export const DEFAULT_HIGHLIGHTER_COLORS: string[] = [
  "#fde047", // Sunny Yellow
  "#86efac", // Mint Green
  "#7dd3fc", // Sky Blue
  "#f9a8d4", // Rose Pink
  "#fdba74", // Apricot Orange
];

export const DEFAULT_PAPER_SWATCHES: string[] = [
  "#ffffff", // Pure White
  "#faf6ec", // Warm Cream
  "#f3ead8", // Soft Sepia
  "#eef6f0", // Study Mint
  "#1e222a", // Slate Dark
  "#0d0f12", // OLED Dark
];

export const DEFAULT_TEXT_STYLE_PRESETS: TextStylePreset[] = [
  {
    id: "preset_red",
    name: "Red",
    sizePt: null,
    textColor: "#d32f2f",
    backgroundColor: null,
    align: null,
    bold: null,
    italic: null,
  },
  {
    id: "preset_blue",
    name: "Blue",
    sizePt: null,
    textColor: "#1976d2",
    backgroundColor: null,
    align: null,
    bold: null,
    italic: null,
  },
  {
    id: "preset_highlight",
    name: "Highlight",
    sizePt: null,
    textColor: null,
    backgroundColor: "#fff176",
    align: null,
    bold: null,
    italic: null,
  },
  {
    id: "preset_title",
    name: "Title",
    sizePt: 18,
    textColor: null,
    backgroundColor: null,
    align: "center",
    bold: true,
    italic: null,
  },
  {
    id: "preset_center",
    name: "Center",
    sizePt: null,
    textColor: null,
    backgroundColor: null,
    align: "center",
    bold: null,
    italic: null,
  },
  {
    id: "preset_small",
    name: "Small",
    sizePt: 10,
    textColor: null,
    backgroundColor: null,
    align: null,
    bold: null,
    italic: null,
  },
];

export const DEFAULT_SETTINGS: XNotesSettings = {
  // Input & S Pen
  activeTool: "text",
  activeShape: "arrow",
  eraserMode: "stroke",
  eraserRadiusPx: 14,
  fingerDraws: false,
  sideButtonAction: "eraser-hold",
  sideButtonHoverErase: false,
  palmRejectionHoverMs: 320,
  pressureSensitivity: true,

  // Brush presets
  penColor: "#1d4ed8",
  penWidth: 2.4,
  penColors: [...DEFAULT_PEN_COLORS],
  highlighterColor: "#fde047",
  highlighterWidth: 18,
  highlighterOpacity: 0.36,
  highlighterColors: [...DEFAULT_HIGHLIGHTER_COLORS],
  highlighterStraightSnap: false,
  shapeColor: "#dc2626",
  shapeFillColor: null,
  shapeWidth: 2.5,
  shapeDashed: false,

  // Anchoring
  anchorAnnotationsToText: true,
  showAnchorIndicators: false,
  clusterTimeMs: 2500,
  clusterDistPx: 140,
  defaultImageMode: "inline",
  defaultSpacerHeightPx: 240,
  defaultSpacerPattern: "ruled",

  // AI Markdown & Formatting
  autoNormalizeAiPaste: true,
  showTextFormatBar: true,
  showTextPresetsBar: true,
  textStylePresets: DEFAULT_TEXT_STYLE_PRESETS.map((p) => ({ ...p })),

  // Page Style & Navigation
  globalPaperColor: null,
  globalPaperPattern: "none",
  globalLineSpacing: 1.5,
  globalFontScale: 1.0,
  globalHeadingColor: null,
  globalMathColor: null,
  globalMargins: {
    uniform: true,
    left: 24,
    right: 24,
    top: 24,
    bottom: 24,
  },
  virtualPageBreaks: true,
  virtualPageHeightPx: 1056, // Standard A4 / Letter visual page height (~11 in @ 96 dpi)
  showFloatingPageIndicator: true,
  customPaperSwatches: [...DEFAULT_PAPER_SWATCHES],

  // UI & Storage
  toolbarVisible: true,
  toolbarCollapsed: false,
  toolbarDock: "top",
  toolbarFloatingX: 16,
  toolbarFloatingY: 56,
  storageLocation: "hidden-folder",
  sidecarFolder: ".xnotes-studio",
  enableInReadingView: true,
};

export function mergeSettings(
  loaded: Partial<XNotesSettings> | null | undefined
): XNotesSettings {
  if (!loaded || typeof loaded !== "object") {
    return {
      ...DEFAULT_SETTINGS,
      penColors: [...DEFAULT_SETTINGS.penColors],
      highlighterColors: [...DEFAULT_SETTINGS.highlighterColors],
      customPaperSwatches: [...DEFAULT_SETTINGS.customPaperSwatches],
      globalMargins: { ...DEFAULT_SETTINGS.globalMargins },
      textStylePresets: DEFAULT_TEXT_STYLE_PRESETS.map((p) => ({ ...p })),
    };
  }
  const merged: XNotesSettings = {
    ...DEFAULT_SETTINGS,
    ...loaded,
    penColors:
      Array.isArray(loaded.penColors) && loaded.penColors.length > 0
        ? [...loaded.penColors]
        : [...DEFAULT_SETTINGS.penColors],
    highlighterColors:
      Array.isArray(loaded.highlighterColors) &&
      loaded.highlighterColors.length > 0
        ? [...loaded.highlighterColors]
        : [...DEFAULT_SETTINGS.highlighterColors],
    customPaperSwatches:
      Array.isArray(loaded.customPaperSwatches) &&
      loaded.customPaperSwatches.length > 0
        ? [...loaded.customPaperSwatches]
        : [...DEFAULT_SETTINGS.customPaperSwatches],
    globalMargins: {
      ...DEFAULT_SETTINGS.globalMargins,
      ...(loaded.globalMargins ?? {}),
    },
    // Respect explicit empty preset list when user intentionally deleted all presets!
    textStylePresets: Array.isArray(loaded.textStylePresets)
      ? loaded.textStylePresets.map((p) => ({ ...p }))
      : DEFAULT_TEXT_STYLE_PRESETS.map((p) => ({ ...p })),
  };
  return merged;
}
