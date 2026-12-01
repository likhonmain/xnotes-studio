import {
  EraserMode,
  ImageAlign,
  NoteAnnotationDoc,
  NoteMargins,
  PaperPattern,
  ShapeKind,
  SpacerPattern,
  ToolId,
  XNotesSettings,
} from "../core/types";
import { setSafeIcon } from "./icons";
import { resolveEffectivePageStyle } from "./PageStyleManager";

export interface FloatingToolbarHost {
  getSettings: () => XNotesSettings;
  getDoc: () => NoteAnnotationDoc | null;
  canUndo: () => boolean;
  canRedo: () => boolean;
  isSideButtonEraserActive: () => boolean;
  onSelectTool: (tool: ToolId) => void;
  onUpdateSettings: (patch: Partial<XNotesSettings>) => void;
  onUpdateNotePageStyle: (
    scope: "note" | "global",
    patch: {
      paperColor?: string | null;
      paperPattern?: PaperPattern | null;
      lineSpacing?: number | null;
      fontScale?: number | null;
      headingColor?: string | null;
      mathColor?: string | null;
      margins?: NoteMargins | null;
      virtualPageBreaks?: boolean | null;
    }
  ) => void;
  onUndo: () => void;
  onRedo: () => void;
  onInsertWritingSpace: (pattern?: SpacerPattern) => void;
  onInsertImageDevice: (mode: "inline" | "overlay") => void;
  onInsertImageClipboard: (mode: "inline" | "overlay") => void;
  onInsertImageVault: (mode: "inline" | "overlay") => void;
  onPasteAiMarkdown: () => void;
  onOpenToc: () => void;
  onOpenExport: () => void;
  onClearAllInk: () => void;
}

export interface SelectionBarState {
  visible: boolean;
  screenX: number;
  screenY: number;
  count: number;
  isPinned: boolean;
  hasStrokesOrShapes: boolean;
  singleImageMode: "inline" | "overlay" | null;
  singleImageAlign: ImageAlign | null;
}

export interface SelectionBarCallbacks {
  onTogglePin: () => void;
  onRecolor: (color: string) => void;
  onDuplicate: () => void;
  onToggleImageMode: () => void;
  onSetImageAlign: (align: ImageAlign) => void;
  onCropImage: () => void;
  onDelete: () => void;
}

const SELECTION_COLORS = [
  "#1c1c1c",
  "#1d4ed8",
  "#dc2626",
  "#15803d",
  "#7c3aed",
  "#ea580c",
  "#fde047",
];

/**
 * Master XNotes Studio Floating Toolbar — designed specifically for Samsung Galaxy Tab S9
 * (large 36px+ touch targets, keyboard-safe `pointerdown` prevention, collapsible FAB,
 * instant Pen/Highlighter/Shapes/Eraser/Lasso/Text switching, Paper/Margins/Typography
 * popover, and contextual Selection Action Bar).
 */
export class FloatingToolbar {
  readonly el: HTMLElement;
  private pillEl: HTMLElement;
  private popoverEl: HTMLElement | null = null;
  private activePopover: string | null = null;
  private paperScope: "note" | "global" = "note";

  // Selection action bar
  readonly selectionBarEl: HTMLElement;
  private selCallbacks: SelectionBarCallbacks;

  constructor(
    parent: HTMLElement,
    private readonly host: FloatingToolbarHost,
    selCallbacks: SelectionBarCallbacks
  ) {
    this.selCallbacks = selCallbacks;
    this.el = parent.createDiv({ cls: "xnotes-toolbar-host" });
    this.pillEl = this.el.createDiv({ cls: "xnotes-toolbar-pill" });
    this.pillEl.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    this.selectionBarEl = parent.createDiv({
      cls: "xnotes-selection-bar is-hidden",
    });
    this.selectionBarEl.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    this.render();
  }

  render(): void {
    const s = this.host.getSettings();
    this.el.toggleClass("is-hidden", !s.toolbarVisible);
    this.el.toggleClass("is-dock-bottom", s.toolbarDock === "bottom");
    this.el.toggleClass("is-collapsed", s.toolbarCollapsed);

    this.pillEl.empty();

    if (!s.toolbarVisible) {
      this.closePopover();
      return;
    }

    if (s.toolbarCollapsed) {
      this.closePopover();
      const fab = this.pillEl.createEl("button", {
        cls: "clickable-icon xnotes-tb-btn xnotes-tb-fab",
        attr: {
          type: "button",
          title: "Reopen XNotes Studio toolbar",
          "aria-label": "Reopen XNotes Studio toolbar",
        },
      });
      const ic = fab.createSpan({ cls: "xnotes-fab-icon" });
      setSafeIcon(ic, "pen-tool");
      fab.createSpan({ cls: "xnotes-fab-label", text: "XNotes" });
      fab.addEventListener("pointerdown", (e) => e.preventDefault());
      fab.addEventListener("click", (e) => {
        e.stopPropagation();
        this.host.onUpdateSettings({ toolbarCollapsed: false });
      });
      return;
    }

    const sideEraser = this.host.isSideButtonEraserActive();
    const scrollStrip = this.pillEl.createDiv({ cls: "xnotes-tb-scroll" });

    // --- Tool group ---
    this.toolBtn(scrollStrip, "text", "type", "Text & Markdown Mode", s.activeTool === "text");
    this.toolBtn(scrollStrip, "pen", "pen-tool", "Pen (S Pen)", s.activeTool === "pen", () =>
      this.togglePopover("pen")
    );
    this.toolBtn(
      scrollStrip,
      "highlighter",
      "highlighter",
      "Highlighter",
      s.activeTool === "highlighter",
      () => this.togglePopover("highlighter")
    );
    this.toolBtn(
      scrollStrip,
      "shape",
      "shapes",
      "Shapes (Line/Arrow/Rect/Ellipse)",
      s.activeTool === "shape",
      () => this.togglePopover("shape")
    );
    this.toolBtn(
      scrollStrip,
      "eraser",
      "eraser",
      sideEraser ? "Eraser (S Pen button active)" : "Eraser",
      s.activeTool === "eraser" || sideEraser,
      () => this.togglePopover("eraser")
    );
    this.toolBtn(
      scrollStrip,
      "lasso",
      "lasso",
      "Lasso Select (S Pen selects ink, Finger edits text/images)",
      s.activeTool === "lasso"
    );
    this.toolBtn(
      scrollStrip,
      "laser",
      "wand-2",
      "Laser Pointer",
      s.activeTool === "laser"
    );

    scrollStrip.createDiv({ cls: "xnotes-bar-sep" });

    // --- Quick color dots for active drawing tool ---
    if (s.activeTool === "highlighter") {
      for (const hex of s.highlighterColors.slice(0, 4)) {
        this.colorDot(
          scrollStrip,
          hex,
          s.highlighterColor.toLowerCase() === hex.toLowerCase(),
          () => this.host.onUpdateSettings({ highlighterColor: hex })
        );
      }
    } else if (s.activeTool === "shape") {
      for (const hex of s.penColors.slice(0, 4)) {
        this.colorDot(
          scrollStrip,
          hex,
          s.shapeColor.toLowerCase() === hex.toLowerCase(),
          () => this.host.onUpdateSettings({ shapeColor: hex })
        );
      }
    } else {
      for (const hex of s.penColors.slice(0, 5)) {
        this.colorDot(
          scrollStrip,
          hex,
          s.penColor.toLowerCase() === hex.toLowerCase(),
          () => {
            if (s.activeTool === "text" || s.activeTool === "eraser") {
              this.host.onSelectTool("pen");
            }
            this.host.onUpdateSettings({ penColor: hex });
          }
        );
      }
    }

    scrollStrip.createDiv({ cls: "xnotes-bar-sep" });

    // --- Undo / Redo ---
    const undoBtn = this.iconBtn(scrollStrip, "undo-2", "Undo annotation", () =>
      this.host.onUndo()
    );
    undoBtn.disabled = !this.host.canUndo();
    const redoBtn = this.iconBtn(scrollStrip, "redo-2", "Redo annotation", () =>
      this.host.onRedo()
    );
    redoBtn.disabled = !this.host.canRedo();

    scrollStrip.createDiv({ cls: "xnotes-bar-sep" });

    // --- Insert (Writing Space / Image Push-Text / Image Overlay / Paste AI MD / TOC) ---
    const insertBtn = this.iconBtn(scrollStrip, "plus-circle", "Insert space, image, or AI Markdown", () =>
      this.togglePopover("insert")
    );
    insertBtn.toggleClass("is-active", this.activePopover === "insert");

    // --- Paper Color, Margins & Study Typography ---
    const paperBtn = this.iconBtn(scrollStrip, "file-sliders", "Paper color, margins & study typography", () =>
      this.togglePopover("paper")
    );
    paperBtn.toggleClass("is-active", this.activePopover === "paper");

    // --- Selective Export ---
    this.iconBtn(scrollStrip, "download", "Export annotated note (PDF/Print or PNG)", () => {
      this.closePopover();
      this.host.onOpenExport();
    });

    // --- ALWAYS-PINNED Minimize & Close Controls (never scrolled off-screen!) ---
    const pinnedControls = this.pillEl.createDiv({ cls: "xnotes-tb-pinned" });
    pinnedControls.createDiv({ cls: "xnotes-bar-sep" });
    this.iconBtn(pinnedControls, "minimize-2", "Minimize toolbar to floating reopen button", () => {
      this.closePopover();
      this.host.onUpdateSettings({ toolbarCollapsed: true });
    });
    const closeBtn = this.iconBtn(pinnedControls, "x", "Close floating toolbar (reopen anytime via top-right pen icon)", () => {
      this.closePopover();
      this.host.onUpdateSettings({
        toolbarVisible: false,
        toolbarCollapsed: false,
        activeTool: "text",
      });
    });
    closeBtn.addClass("xnotes-tb-close");

    if (this.activePopover) {
      this.renderActivePopover();
    }
  }

  openPaperStylePopover(): void {
    this.activePopover = "paper";
    this.render();
  }

  closePopover(): void {
    this.activePopover = null;
    if (this.popoverEl) {
      this.popoverEl.remove();
      this.popoverEl = null;
    }
  }

  private togglePopover(name: string): void {
    if (this.activePopover === name) {
      this.closePopover();
    } else {
      this.activePopover = name;
      this.renderActivePopover();
    }
  }

  private toolBtn(
    parent: HTMLElement,
    tool: ToolId,
    icon: string,
    title: string,
    active: boolean,
    onSecondTap?: () => void
  ): void {
    const btn = parent.createEl("button", {
      cls: `clickable-icon xnotes-tb-btn ${active ? "is-active" : ""}`,
      attr: { type: "button", title, "aria-label": title },
    });
    setSafeIcon(btn, icon);
    btn.addEventListener("pointerdown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const s = this.host.getSettings();
      if (s.activeTool === tool && onSecondTap) {
        onSecondTap();
      } else {
        this.closePopover();
        this.host.onSelectTool(tool);
      }
    });
  }

  private iconBtn(
    parent: HTMLElement,
    icon: string,
    title: string,
    onClick: () => void
  ): HTMLButtonElement {
    const btn = parent.createEl("button", {
      cls: "clickable-icon xnotes-tb-btn",
      attr: { type: "button", title, "aria-label": title },
    });
    setSafeIcon(btn, icon);
    btn.addEventListener("pointerdown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  private colorDot(
    parent: HTMLElement,
    hex: string,
    active: boolean,
    onClick: () => void
  ): void {
    const dot = parent.createEl("button", {
      cls: `clickable-icon xnotes-color-dot ${active ? "is-active" : ""}`,
      attr: { type: "button", title: hex, "aria-label": `Color ${hex}` },
    });
    dot.style.setProperty("background-color", hex, "important");
    dot.addEventListener("pointerdown", (e) => e.preventDefault());
    dot.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick();
    });
  }

  private renderActivePopover(): void {
    if (this.popoverEl) {
      this.popoverEl.remove();
      this.popoverEl = null;
    }
    if (!this.activePopover) return;

    const pop = this.el.createDiv({ cls: "xnotes-tb-popover" });
    pop.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
    });
    this.popoverEl = pop;

    const s = this.host.getSettings();

    if (this.activePopover === "pen") {
      pop.createDiv({ cls: "xnotes-pop-title", text: "Pen Settings" });
      this.renderSlider(
        pop,
        `Width: ${s.penWidth.toFixed(1)} px`,
        0.8,
        12,
        0.2,
        s.penWidth,
        (v) => this.host.onUpdateSettings({ penWidth: v })
      );
      this.renderColorPaletteRow(pop, s.penColors, s.penColor, (c) =>
        this.host.onUpdateSettings({ penColor: c })
      );
      this.renderToggleRow(
        pop,
        "S Pen Pressure Sensitivity",
        s.pressureSensitivity,
        (v) => this.host.onUpdateSettings({ pressureSensitivity: v })
      );
      this.renderToggleRow(
        pop,
        "Finger Draws (off = finger scrolls)",
        s.fingerDraws,
        (v) => this.host.onUpdateSettings({ fingerDraws: v })
      );
      this.renderToggleRow(
        pop,
        "Flow-Anchor Ink to Text",
        s.anchorAnnotationsToText,
        (v) => this.host.onUpdateSettings({ anchorAnnotationsToText: v })
      );
      return;
    }

    if (this.activePopover === "highlighter") {
      pop.createDiv({ cls: "xnotes-pop-title", text: "Highlighter Settings" });
      this.renderSlider(
        pop,
        `Width: ${Math.round(s.highlighterWidth)} px`,
        6,
        42,
        1,
        s.highlighterWidth,
        (v) => this.host.onUpdateSettings({ highlighterWidth: v })
      );
      this.renderSlider(
        pop,
        `Opacity: ${Math.round(s.highlighterOpacity * 100)}%`,
        0.12,
        0.7,
        0.02,
        s.highlighterOpacity,
        (v) => this.host.onUpdateSettings({ highlighterOpacity: v })
      );
      this.renderColorPaletteRow(
        pop,
        s.highlighterColors,
        s.highlighterColor,
        (c) => this.host.onUpdateSettings({ highlighterColor: c })
      );
      this.renderToggleRow(
        pop,
        "Snap Straight Horizontal Lines",
        s.highlighterStraightSnap,
        (v) => this.host.onUpdateSettings({ highlighterStraightSnap: v })
      );
      return;
    }

    if (this.activePopover === "shape") {
      pop.createDiv({ cls: "xnotes-pop-title", text: "Shape Tool" });
      const shapeRow = pop.createDiv({ cls: "xnotes-chip-row" });
      const kinds: Array<{ id: ShapeKind; label: string }> = [
        { id: "line", label: "Line" },
        { id: "arrow", label: "Arrow" },
        { id: "rect", label: "Rect" },
        { id: "ellipse", label: "Circle" },
      ];
      for (const k of kinds) {
        const b = shapeRow.createEl("button", {
          cls: `clickable-icon xnotes-chip ${s.activeShape === k.id ? "is-active" : ""}`,
          text: k.label,
          attr: { type: "button" },
        });
        b.addEventListener("click", () => {
          this.host.onUpdateSettings({ activeShape: k.id });
          this.renderActivePopover();
        });
      }
      this.renderSlider(
        pop,
        `Stroke: ${s.shapeWidth.toFixed(1)} px`,
        1,
        10,
        0.5,
        s.shapeWidth,
        (v) => this.host.onUpdateSettings({ shapeWidth: v })
      );
      this.renderColorPaletteRow(pop, s.penColors, s.shapeColor, (c) =>
        this.host.onUpdateSettings({ shapeColor: c })
      );
      this.renderToggleRow(pop, "Dashed stroke", s.shapeDashed, (v) =>
        this.host.onUpdateSettings({ shapeDashed: v })
      );
      return;
    }

    if (this.activePopover === "eraser") {
      pop.createDiv({ cls: "xnotes-pop-title", text: "Eraser" });
      const modeRow = pop.createDiv({ cls: "xnotes-chip-row" });
      const modes: Array<{ id: EraserMode; label: string }> = [
        { id: "stroke", label: "Whole Stroke" },
        { id: "point", label: "Precision Point" },
      ];
      for (const m of modes) {
        const b = modeRow.createEl("button", {
          cls: `clickable-icon xnotes-chip ${s.eraserMode === m.id ? "is-active" : ""}`,
          text: m.label,
          attr: { type: "button" },
        });
        b.addEventListener("click", () => {
          this.host.onUpdateSettings({ eraserMode: m.id });
          this.renderActivePopover();
        });
      }
      this.renderSlider(
        pop,
        `Radius: ${Math.round(s.eraserRadiusPx)} px`,
        6,
        44,
        1,
        s.eraserRadiusPx,
        (v) => this.host.onUpdateSettings({ eraserRadiusPx: v })
      );
      this.renderToggleRow(
        pop,
        "S Pen button erases while hovering",
        s.sideButtonHoverErase,
        (v) => this.host.onUpdateSettings({ sideButtonHoverErase: v })
      );
      const clearBtn = pop.createEl("button", {
        cls: "clickable-icon xnotes-pop-danger-btn",
        text: "Clear all ink in this note",
        attr: { type: "button" },
      });
      clearBtn.addEventListener("click", () => {
        this.closePopover();
        this.host.onClearAllInk();
      });
      return;
    }

    if (this.activePopover === "insert") {
      pop.createDiv({ cls: "xnotes-pop-title", text: "Insert & Study Tools" });
      const list = pop.createDiv({ cls: "xnotes-pop-menu" });

      this.menuAction(
        list,
        "between-horizontal-start",
        "Insert Writing Space (Ruled)",
        () => {
          this.closePopover();
          this.host.onInsertWritingSpace("ruled");
        }
      );
      this.menuAction(
        list,
        "grid",
        "Insert Writing Space (Grid)",
        () => {
          this.closePopover();
          this.host.onInsertWritingSpace("grid");
        }
      );
      this.menuAction(
        list,
        "image-plus",
        "Insert Image — Push Text (Device / Gallery)",
        () => {
          this.closePopover();
          this.host.onInsertImageDevice("inline");
        }
      );
      this.menuAction(
        list,
        "layers",
        "Insert Image — Overlay (Device / Gallery)",
        () => {
          this.closePopover();
          this.host.onInsertImageDevice("overlay");
        }
      );
      this.menuAction(
        list,
        "clipboard-plus",
        "Paste Image from Clipboard (Push Text)",
        () => {
          this.closePopover();
          this.host.onInsertImageClipboard("inline");
        }
      );
      this.menuAction(
        list,
        "folder-search",
        "Pick Image from Vault (Push Text)",
        () => {
          this.closePopover();
          this.host.onInsertImageVault("inline");
        }
      );
      this.menuAction(
        list,
        "clipboard-paste",
        "Paste & Normalize AI Markdown / LaTeX",
        () => {
          this.closePopover();
          this.host.onPasteAiMarkdown();
        }
      );
      this.menuAction(list, "list-tree", "Table of Contents (Headings)", () => {
        this.closePopover();
        this.host.onOpenToc();
      });
      return;
    }

    if (this.activePopover === "paper") {
      this.renderPaperStylePopover(pop);
    }
  }

  private renderPaperStylePopover(pop: HTMLElement): void {
    const s = this.host.getSettings();
    const doc = this.host.getDoc();
    const eff = resolveEffectivePageStyle(doc, s);

    pop.createDiv({
      cls: "xnotes-pop-title",
      text: "Paper, Margins & Study Typography",
    });

    // This Note / All Notes segmented toggle (exact XNotes MD Phase 7!)
    const seg = pop.createDiv({ cls: "xnotes-segmented" });
    const noteBtn = seg.createEl("button", {
      cls: `clickable-icon xnotes-seg-btn ${this.paperScope === "note" ? "is-active" : ""}`,
      text: "This Note",
      attr: { type: "button" },
    });
    const allBtn = seg.createEl("button", {
      cls: `clickable-icon xnotes-seg-btn ${this.paperScope === "global" ? "is-active" : ""}`,
      text: "All Notes",
      attr: { type: "button" },
    });
    noteBtn.addEventListener("click", () => {
      this.paperScope = "note";
      this.renderActivePopover();
    });
    allBtn.addEventListener("click", () => {
      this.paperScope = "global";
      this.renderActivePopover();
    });

    // Paper Color Swatches
    pop.createDiv({ cls: "xnotes-field-label", text: "Paper Color" });
    const paperRow = pop.createDiv({ cls: "xnotes-chip-row" });
    const defPaper = paperRow.createEl("button", {
      cls: `clickable-icon xnotes-chip ${eff.paperColor === null ? "is-active" : ""}`,
      text: "Theme",
      attr: { type: "button" },
    });
    defPaper.addEventListener("click", () => {
      this.host.onUpdateNotePageStyle(this.paperScope, { paperColor: null });
      this.renderActivePopover();
    });
    for (const hex of s.customPaperSwatches) {
      const sw = paperRow.createEl("button", {
        cls: `clickable-icon xnotes-swatch-btn ${eff.paperColor?.toLowerCase() === hex.toLowerCase() ? "is-active" : ""}`,
        attr: { type: "button", title: hex },
      });
      sw.style.setProperty("background-color", hex, "important");
      sw.addEventListener("click", () => {
        this.host.onUpdateNotePageStyle(this.paperScope, { paperColor: hex });
        this.renderActivePopover();
      });
    }
    const customPaper = paperRow.createEl("input", {
      type: "color",
      cls: "xnotes-color-input",
      value: eff.paperColor || "#ffffff",
      attr: { title: "Custom paper color" },
    });
    customPaper.addEventListener("change", () => {
      this.host.onUpdateNotePageStyle(this.paperScope, {
        paperColor: customPaper.value,
      });
      this.renderActivePopover();
    });

    // Paper Pattern
    pop.createDiv({ cls: "xnotes-field-label", text: "Paper Pattern" });
    const patRow = pop.createDiv({ cls: "xnotes-chip-row" });
    const patterns: Array<{ id: PaperPattern; label: string }> = [
      { id: "none", label: "Plain" },
      { id: "ruled", label: "Ruled" },
      { id: "grid", label: "Grid" },
      { id: "dots", label: "Dots" },
    ];
    for (const p of patterns) {
      const b = patRow.createEl("button", {
        cls: `clickable-icon xnotes-chip ${eff.paperPattern === p.id ? "is-active" : ""}`,
        text: p.label,
        attr: { type: "button" },
      });
      b.addEventListener("click", () => {
        this.host.onUpdateNotePageStyle(this.paperScope, {
          paperPattern: p.id,
        });
        this.renderActivePopover();
      });
    }

    // Line Spacing (1x .. 2x)
    pop.createDiv({ cls: "xnotes-field-label", text: "Line Spacing" });
    const lsRow = pop.createDiv({ cls: "xnotes-chip-row" });
    for (const ls of [1.0, 1.25, 1.5, 1.75, 2.0]) {
      const b = lsRow.createEl("button", {
        cls: `clickable-icon xnotes-chip ${Math.abs(eff.lineSpacing - ls) < 0.03 ? "is-active" : ""}`,
        text: `${ls}×`,
        attr: { type: "button" },
      });
      b.addEventListener("click", () => {
        this.host.onUpdateNotePageStyle(this.paperScope, { lineSpacing: ls });
        this.renderActivePopover();
      });
    }

    // Margins quick presets + sliders (exact XNotes MD Phase 4/5!)
    pop.createDiv({ cls: "xnotes-field-label", text: "Page Margins" });
    const mRow = pop.createDiv({ cls: "xnotes-chip-row" });
    const mPresets = [
      { label: "Tight", px: 10 },
      { label: "Normal", px: 24 },
      { label: "Wide", px: 48 },
      { label: "Study", px: 76 },
    ];
    for (const mp of mPresets) {
      const b = mRow.createEl("button", {
        cls: `clickable-icon xnotes-chip ${eff.margins.uniform && eff.margins.left === mp.px ? "is-active" : ""}`,
        text: mp.label,
        attr: { type: "button" },
      });
      b.addEventListener("click", () => {
        this.host.onUpdateNotePageStyle(this.paperScope, {
          margins: {
            uniform: true,
            left: mp.px,
            right: mp.px,
            top: mp.px,
            bottom: mp.px,
          },
        });
        this.renderActivePopover();
      });
    }
    this.renderSlider(
      pop,
      `Left/Right Margin: ${eff.margins.left} px`,
      0,
      140,
      4,
      eff.margins.left,
      (v) =>
        this.host.onUpdateNotePageStyle(this.paperScope, {
          margins: {
            ...eff.margins,
            uniform: true,
            left: v,
            right: v,
            top: v,
            bottom: v,
          },
        })
    );

    // Heading & Equation colors
    pop.createDiv({
      cls: "xnotes-field-label",
      text: "Heading & Equation Colors",
    });
    const hmRow = pop.createDiv({ cls: "xnotes-hm-row" });

    const hWrap = hmRow.createDiv({ cls: "xnotes-hm-item" });
    hWrap.createSpan({ text: "Heading:" });
    const hDef = hWrap.createEl("button", {
      cls: `clickable-icon xnotes-chip ${eff.headingColor === null ? "is-active" : ""}`,
      text: "Auto",
      attr: { type: "button" },
    });
    hDef.addEventListener("click", () => {
      this.host.onUpdateNotePageStyle(this.paperScope, { headingColor: null });
      this.renderActivePopover();
    });
    const hInput = hWrap.createEl("input", {
      type: "color",
      cls: "xnotes-color-input",
      value: eff.headingColor || "#1d4ed8",
    });
    hInput.addEventListener("change", () => {
      this.host.onUpdateNotePageStyle(this.paperScope, {
        headingColor: hInput.value,
      });
      this.renderActivePopover();
    });

    const mWrap = hmRow.createDiv({ cls: "xnotes-hm-item" });
    mWrap.createSpan({ text: "Math:" });
    const mDef = mWrap.createEl("button", {
      cls: `clickable-icon xnotes-chip ${eff.mathColor === null ? "is-active" : ""}`,
      text: "Auto",
      attr: { type: "button" },
    });
    mDef.addEventListener("click", () => {
      this.host.onUpdateNotePageStyle(this.paperScope, { mathColor: null });
      this.renderActivePopover();
    });
    const mInput = mWrap.createEl("input", {
      type: "color",
      cls: "xnotes-color-input",
      value: eff.mathColor || "#7c3aed",
    });
    mInput.addEventListener("change", () => {
      this.host.onUpdateNotePageStyle(this.paperScope, {
        mathColor: mInput.value,
      });
      this.renderActivePopover();
    });

    // Toggles
    this.renderToggleRow(
      pop,
      "Show Virtual Page Dividers",
      eff.virtualPageBreaks,
      (v) =>
        this.host.onUpdateNotePageStyle(this.paperScope, {
          virtualPageBreaks: v,
        })
    );
    this.renderToggleRow(
      pop,
      "Show Anchor Tether Indicators",
      s.showAnchorIndicators,
      (v) => this.host.onUpdateSettings({ showAnchorIndicators: v })
    );
  }

  private renderSlider(
    parent: HTMLElement,
    label: string,
    min: number,
    max: number,
    step: number,
    value: number,
    onChange: (val: number) => void
  ): void {
    const row = parent.createDiv({ cls: "xnotes-slider-row" });
    const lbl = row.createSpan({ cls: "xnotes-slider-label", text: label });
    const input = row.createEl("input", {
      type: "range",
      attr: {
        min: String(min),
        max: String(max),
        step: String(step),
        value: String(value),
      },
    });
    input.addEventListener("input", () => {
      const num = parseFloat(input.value);
      lbl.textContent = label.replace(/[\d.]+/, String(num));
      onChange(num);
    });
  }

  private renderColorPaletteRow(
    parent: HTMLElement,
    colors: string[],
    current: string,
    onPick: (hex: string) => void
  ): void {
    const row = parent.createDiv({ cls: "xnotes-chip-row" });
    for (const hex of colors) {
      const sw = row.createEl("button", {
        cls: `clickable-icon xnotes-swatch-btn ${current.toLowerCase() === hex.toLowerCase() ? "is-active" : ""}`,
        attr: { type: "button", title: hex },
      });
      sw.style.setProperty("background-color", hex, "important");
      sw.addEventListener("click", () => {
        onPick(hex);
        this.renderActivePopover();
      });
    }
    const custom = row.createEl("input", {
      type: "color",
      cls: "xnotes-color-input",
      value: current,
    });
    custom.addEventListener("change", () => {
      onPick(custom.value);
      this.renderActivePopover();
    });
  }

  private renderToggleRow(
    parent: HTMLElement,
    label: string,
    checked: boolean,
    onToggle: (val: boolean) => void
  ): void {
    const row = parent.createEl("label", { cls: "xnotes-toggle-row" });
    row.createSpan({ text: label });
    const input = row.createEl("input", { type: "checkbox" });
    input.checked = checked;
    input.addEventListener("change", () => onToggle(input.checked));
  }

  private menuAction(
    parent: HTMLElement,
    icon: string,
    label: string,
    onClick: () => void
  ): void {
    const btn = parent.createEl("button", {
      cls: "clickable-icon xnotes-pop-menu-item",
      attr: { type: "button" },
    });
    const ic = btn.createSpan({ cls: "xnotes-pop-menu-icon" });
    setSafeIcon(ic, icon);
    btn.createSpan({ text: label });
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick();
    });
  }

  /** Updates the contextual floating Selection Action Bar above selected ink/images. */
  updateSelectionBar(state: SelectionBarState): void {
    if (!state.visible || state.count === 0) {
      this.selectionBarEl.addClass("is-hidden");
      return;
    }

    this.selectionBarEl.removeClass("is-hidden");
    this.selectionBarEl.empty();
    const parentEl = this.selectionBarEl.parentElement;
    const maxX = parentEl ? Math.max(12, parentEl.clientWidth - 260) : 9999;
    const maxY = parentEl ? Math.max(54, parentEl.clientHeight - 96) : 9999;
    const clampedX = Math.max(12, Math.min(state.screenX, maxX));
    const clampedY = Math.max(54, Math.min(state.screenY, maxY));
    this.selectionBarEl.style.left = `${clampedX}px`;
    this.selectionBarEl.style.top = `${clampedY}px`;

    // Pin / Unpin to text
    const pinBtn = this.selectionBarEl.createEl("button", {
      cls: `clickable-icon xnotes-sel-btn ${state.isPinned ? "is-active" : ""}`,
      attr: {
        type: "button",
        title: state.isPinned ? "Unpin from text (make fixed)" : "Pin to text",
      },
    });
    setSafeIcon(pinBtn, state.isPinned ? "pin" : "pin-off");
    pinBtn.createSpan({ text: state.isPinned ? "Pinned" : "Pin" });
    pinBtn.addEventListener("click", () => this.selCallbacks.onTogglePin());

    // Image-specific actions (Push-Text <-> Overlay, Align, Crop)
    if (state.singleImageMode) {
      const modeBtn = this.selectionBarEl.createEl("button", {
        cls: "clickable-icon xnotes-sel-btn",
        attr: {
          type: "button",
          title:
            state.singleImageMode === "inline"
              ? "Convert to Overlay (floating)"
              : "Convert to Push-Text (inline block)",
        },
      });
      setSafeIcon(
        modeBtn,
        state.singleImageMode === "inline" ? "layers" : "align-vertical-distribute-center"
      );
      modeBtn.createSpan({
        text: state.singleImageMode === "inline" ? "Overlay" : "Push Text",
      });
      modeBtn.addEventListener("click", () =>
        this.selCallbacks.onToggleImageMode()
      );

      if (state.singleImageMode === "inline") {
        const aligns: Array<{ id: ImageAlign; icon: string }> = [
          { id: "left", icon: "align-left" },
          { id: "center", icon: "align-center" },
          { id: "right", icon: "align-right" },
        ];
        for (const a of aligns) {
          const ab = this.selectionBarEl.createEl("button", {
            cls: `clickable-icon xnotes-sel-icon-btn ${state.singleImageAlign === a.id ? "is-active" : ""}`,
            attr: { type: "button", title: `Align ${a.id}` },
          });
          setSafeIcon(ab, a.icon);
          ab.addEventListener("click", () =>
            this.selCallbacks.onSetImageAlign(a.id)
          );
        }
      }

      const cropBtn = this.selectionBarEl.createEl("button", {
        cls: "clickable-icon xnotes-sel-icon-btn",
        attr: { type: "button", title: "Crop image" },
      });
      setSafeIcon(cropBtn, "crop");
      cropBtn.addEventListener("click", () => this.selCallbacks.onCropImage());
    }

    // Recolor dots for strokes/shapes
    if (state.hasStrokesOrShapes) {
      for (const hex of SELECTION_COLORS.slice(0, 5)) {
        const dot = this.selectionBarEl.createEl("button", {
          cls: "clickable-icon xnotes-color-dot xnotes-sel-dot",
          attr: { type: "button", title: `Recolor ${hex}` },
        });
        dot.style.setProperty("background-color", hex, "important");
        dot.addEventListener("click", () => this.selCallbacks.onRecolor(hex));
      }
    }

    // Duplicate
    const dupBtn = this.selectionBarEl.createEl("button", {
      cls: "clickable-icon xnotes-sel-icon-btn",
      attr: { type: "button", title: "Duplicate selection" },
    });
    setSafeIcon(dupBtn, "copy");
    dupBtn.addEventListener("click", () => this.selCallbacks.onDuplicate());

    // Delete
    const delBtn = this.selectionBarEl.createEl("button", {
      cls: "clickable-icon xnotes-sel-icon-btn is-danger",
      attr: { type: "button", title: "Delete selection" },
    });
    setSafeIcon(delBtn, "trash-2");
    delBtn.addEventListener("click", () => this.selCallbacks.onDelete());
  }

  destroy(): void {
    this.closePopover();
    this.selectionBarEl.remove();
    this.el.remove();
  }
}
