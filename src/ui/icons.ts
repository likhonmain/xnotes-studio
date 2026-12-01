import { setIcon } from "obsidian";

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Pure DOM fallback SVG paths (Lucide 24x24 stroke icons, zero innerHTML)
 * so icons NEVER disappear on older/newer Obsidian Mobile Android WebViews.
 */
const FALLBACK_PATHS: Record<string, string[]> = {
  type: ["M4 7V4h16v3", "M9 20h6", "M12 4v16"],
  "pen-tool": [
    "M12 19l7-7 3 3-7 7-3-3z",
    "M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z",
    "M2 2l7.586 7.586",
  ],
  highlighter: [
    "M9 11l-6 6v3h9l3-3",
    "M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4",
  ],
  shapes: [
    "M8.3 10a.7.7 0 0 1-.626-1.079L11.4 3a.7.7 0 0 1 1.198-.043L16.3 8.9a.7.7 0 0 1-.572 1.1Z",
    "M3 14h7v7H3z",
    "M17.5 14a3.5 3.5 0 1 0 0 7 3.5 3.5 0 1 0 0-7z",
  ],
  eraser: [
    "M7 21h10",
    "M5.5 13.5L14 5a2.12 2.12 0 0 1 3 0l3 3a2.12 2.12 0 0 1 0 3l-8.5 8.5a2 2 0 0 1-1.41.59H7.41a2 2 0 0 1-1.41-.59L2.5 16a2.12 2.12 0 0 1 0-3Z",
  ],
  lasso: [
    "M7 22a5 5 0 0 1-2-4",
    "M3.3 14A6.8 6.8 0 0 1 2 10c0-4.4 4.5-8 10-8s10 3.6 10 8-4.5 8-10 8a12 12 0 0 1-5-1",
    "M5 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  ],
  "wand-2": [
    "M15 4V2",
    "M15 16v-2",
    "M8 9h2",
    "M20 9h2",
    "M17.8 11.8L19 13",
    "M15 9h.01",
    "M17.8 6.2L19 5",
    "M3 21l9-9",
    "M12.2 6.2L11 5",
  ],
  "undo-2": ["M9 14L4 9l5-5", "M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"],
  "redo-2": ["M15 14l5-5-5-5", "M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13"],
  "plus-circle": ["M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20z", "M8 12h8", "M12 8v8"],
  "file-sliders": [
    "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z",
    "M14 2v4a2 2 0 0 0 2 2h4",
    "M8 12h8",
    "M10 11v2",
    "M8 17h8",
    "M14 16v2",
  ],
  download: ["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "M7 10l5 5 5-5", "M12 15V3"],
  "minimize-2": ["M4 14h6v6", "M20 10h-6V4", "M14 10l7-7", "M3 21l7-7"],
  "maximize-2": ["M15 3h6v6", "M9 21H3v-6", "M21 3l-7 7", "M3 21l7-7"],
  x: ["M18 6L6 18", "M6 6l12 12"],
  plus: ["M12 5v14", "M5 12h14"],
  pencil: ["M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"],
  "clipboard-paste": [
    "M15 2H9a1 1 0 0 0-1 1v2c0 .6.4 1 1 1h6c.6 0 1-.4 1-1V3c0-.6-.4-1-1-1Z",
    "M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2M16 4h2a2 2 0 0 1 2 2v2",
    "M11 14h10",
    "M17 10l4 4-4 4",
  ],
  "between-horizontal-start": [
    "M4 8l4 4-4 4",
    "M10 4h10v5H10z",
    "M10 15h10v5H10z",
  ],
  "image-plus": [
    "M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7",
    "M16 5h6",
    "M19 2v6",
    "M9 9a1.5 1.5 0 1 0 0 .01",
    "M21 15l-3.1-3.1a2 2 0 0 0-2.8 0L6 21",
  ],
  layers: ["M12 2L2 7l10 5 10-5-10-5z", "M2 17l10 5 10-5", "M2 12l10 5 10-5"],
  "text-select": [
    "M5 3a2 2 0 0 0-2 2",
    "M19 3a2 2 0 0 1 2 2",
    "M21 19a2 2 0 0 1-2 2",
    "M5 21a2 2 0 0 1-2-2",
    "M9 3h6",
    "M9 21h6",
    "M3 9v6",
    "M21 9v6",
    "M7 9h10",
    "M7 13h10",
    "M7 17h6",
  ],
  copy: ["M8 8h12v12H8z", "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"],
  "sliders-horizontal": [
    "M21 4h-7",
    "M10 4H3",
    "M21 12h-9",
    "M8 12H3",
    "M21 20h-5",
    "M12 20H3",
    "M14 2v4",
    "M8 10v4",
    "M16 18v4",
  ],
  code: ["M16 18l6-6-6-6", "M8 6l-6 6 6 6"],
  palette: [
    "M12 2a10 10 0 0 0 0 20c1.5 0 2.5-1 2.5-2.3 0-.6-.2-1.1-.6-1.5-.4-.4-.6-.9-.6-1.5 0-1.1.9-2 2-2H17a5 5 0 0 0 5-5c0-4.4-4.5-7.7-10-7.7Z",
  ],
  "paint-bucket": [
    "M19 11l-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z",
    "M5 2l5 5",
    "M2 13h15",
    "M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z",
  ],
  "align-left": ["M21 6H3", "M15 12H3", "M17 18H3"],
  "align-center": ["M21 6H3", "M17 12H7", "M19 18H5"],
  "align-right": ["M21 6H3", "M21 12H9", "M21 18H7"],
  list: ["M8 6h13", "M8 12h13", "M8 18h13", "M3 6h.01", "M3 12h.01", "M3 18h.01"],
  pin: ["M12 17v5", "M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h14v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1h1V4H7v2h1a1 1 0 0 1 1 1z"],
  "pin-off": ["M2 2l20 20", "M12 17v5", "M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16h11"],
  crop: ["M6 2v14a2 2 0 0 0 2 2h14", "M18 22V8a2 2 0 0 0-2-2H2"],
  "trash-2": ["M3 6h18", "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6", "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"],
  "rotate-cw": ["M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8", "M21 3v5h-5"],
  "grip-horizontal": ["M12 9h.01", "M19 9h.01", "M5 9h.01", "M12 15h.01", "M19 15h.01", "M5 15h.01"],
  grid: ["M3 3h18v18H3z", "M3 9h18", "M3 15h18", "M9 3v18", "M15 3v18"],
  "clipboard-plus": ["M8 2h8v4H8z", "M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2", "M9 14h6", "M12 11v6"],
  "folder-search": ["M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"],
  "list-tree": ["M21 12h-8", "M21 6H8", "M21 18h-8", "M3 6v4c0 1.1.9 2 2 2h3", "M3 10v6c0 1.1.9 2 2 2h3"],
  "chevron-up": ["M18 15l-6-6-6 6"],
  "chevron-down": ["M6 9l6 6 6-6"],
  "align-vertical-distribute-center": ["M22 17h-3", "M22 7h-5", "M5 17H2", "M7 7H2", "M7 5h10v4H7z", "M5 15h14v4H5z"],
};

/**
 * Sets an Obsidian Lucide icon safely, falling back to an inline DOM-constructed
 * SVG if the current Obsidian Mobile/Desktop bundle lacks that icon name.
 */
export function setSafeIcon(el: HTMLElement, iconId: string): void {
  try {
    setIcon(el, iconId);
  } catch {
    // Ignore and fall back below
  }
  const existing = el.querySelector("svg");
  if (existing) {
    existing.setAttribute("width", "18");
    existing.setAttribute("height", "18");
    return;
  }

  const paths = FALLBACK_PATHS[iconId] ?? FALLBACK_PATHS["pen-tool"];
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.classList.add("svg-icon", "xnotes-fallback-svg");

  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  el.appendChild(svg);
}
