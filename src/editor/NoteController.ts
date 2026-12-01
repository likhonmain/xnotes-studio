import { Prec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { App, MarkdownView, Notice, TFile } from "obsidian";
import {
  AnchorLayoutProvider,
  carryInlineBlockChildren,
  ClusterTracker,
  computeAnchorForItem,
  createClusterTracker,
  createInlineBlockAnchor,
  DEFAULT_SPACER_HEIGHT_PX,
  fnv1aHex,
  mapDocAnchorsThroughChanges,
  reconcileDocAnchors,
  resetClusterTracker,
  resolveAnchorRefPoint,
  resolveItemBounds,
  resolveItemOrigin,
} from "../anchor/AnchorEngine";
import {
  CM6LayoutProvider,
  ReadingViewLayoutProvider,
} from "../anchor/LayoutProviders";
import { AnnotationHistory } from "../core/history";
import { SidecarStore } from "../core/storage";
import {
  CanvasAnnotationItem,
  cloneDoc,
  createEmptyAnnotationDoc,
  FlowAnchor,
  generateId,
  ImageAlign,
  InlineBlockItem,
  NoteAnnotationDoc,
  NoteMargins,
  OverlayImageItem,
  PaperPattern,
  Pt,
  Rect,
  ShapeItem,
  SpacerPattern,
  StrokeItem,
  TextStylePreset,
  ToolId,
  XNotesSettings,
} from "../core/types";
import {
  buildShapePreview,
  eraseStrokeByPoints,
  hitTestShape,
  hitTestStroke,
  isRectInsideLasso,
  isStrokeInsideLasso,
  normalizeStrokePoints,
  RawStrokePoint,
  scaleShapeLocal,
  scaleStrokeLocal,
} from "../ink/geometry";
import {
  getSelectionHandleAt,
  renderBaseCanvas,
  renderLiveCanvas,
  RenderViewportTransform,
} from "../ink/renderer";
import {
  extractCoalescedEvents,
  isPenSideButtonRaw,
  isStylusEvent,
  STYLUS_BTN_MASK,
  StylusButtonLatch,
} from "../ink/stylus";
import {
  needsAiNormalization,
  normalizeAiMarkdown,
} from "../markdown/AiMarkdownNormalizer";
import {
  applyAlignmentToEditor,
  applyInlineStyleToEditor,
  applyTextStylePresetToEditor,
  setHeadingLevel,
  toggleDisplayMath,
  toggleInlineWrap,
  toggleListKind,
} from "../markdown/MarkdownFormatter";
import { ImageCropModal } from "../media/ImageCropModal";
import {
  fitImageSize,
  LoadedVaultImage,
  pasteImageFromClipboard,
  pickImageFromDevice,
  VaultImagePickerModal,
} from "../media/ImageHelper";
import { FloatingPageIndicator } from "../ui/FloatingPageIndicator";
import { FloatingToolbar } from "../ui/FloatingToolbar";
import { setSafeIcon } from "../ui/icons";
import {
  applyPageStyleToView,
  clearPageStyleFromView,
  resolveEffectivePageStyle,
} from "../ui/PageStyleManager";
import { SelectiveExportModal } from "../ui/SelectiveExportModal";
import { TextFormatBar } from "../ui/TextFormatBar";
import { TextPresetsBar } from "../ui/TextPresetsBar";
import { extractMarkdownHeadings, TocModal } from "../ui/TocModal";
import {
  buildInlineBlockElement,
  InlineBlockCallbacks,
  registerViewDocChangeHandler,
  setInlineBlocksEffect,
  xnotesEditableCompartment,
} from "./InlineBlockWidgets";
import { OverlayImageLayer } from "./OverlayImageLayer";

export interface PluginBridge {
  getSettings: () => XNotesSettings;
  updateSettings: (patch: Partial<XNotesSettings>) => Promise<void>;
  refreshAllViews: () => void;
}

/**
 * Master controller bound 1:1 to an open `MarkdownView` leaf.
 * Coordinates Live Preview (CM6), Reading View, dual low-latency ink canvases,
 * flow-anchored overlay/push-text images, writing spaces, S Pen vs finger routing,
 * Lasso selection, formatting bars, page styles, and undo/redo history.
 */
export class NoteController {
  private doc: NoteAnnotationDoc | null = null;
  private filePath: string | null = null;
  private history = new AnnotationHistory(80);
  private clusterTracker: ClusterTracker = createClusterTracker();
  private stylusLatch: StylusButtonLatch;

  // DOM layers
  private overlayRoot: HTMLElement;
  private baseCanvas: HTMLCanvasElement;
  private baseCtx: CanvasRenderingContext2D;
  private liveCanvas: HTMLCanvasElement;
  private liveCtx: CanvasRenderingContext2D;
  private overlayImages: OverlayImageLayer;

  // UI chrome
  private toolbar: FloatingToolbar;
  private formatBar: TextFormatBar;
  private presetsBar: TextPresetsBar;
  private pageIndicator: FloatingPageIndicator;
  private headerToggleEl: HTMLElement | null = null;

  // Selection state (covers strokes, shapes, overlay images, AND 1-tap inline images)
  private selectedIds = new Set<string>();
  private selectedInlineBlockId: string | null = null;

  // Active pointer interaction state
  private activePointerId: number | null = null;
  private activePointerIsStylus = false;
  private activeMode:
    | "draw"
    | "shape"
    | "erase"
    | "lasso-draw"
    | "lasso-move"
    | "lasso-resize"
    | "laser"
    | null = null;
  private activeStrokePoints: RawStrokePoint[] = [];
  private activeStrokeTool: "pen" | "highlighter" = "pen";
  private activeShapeStart: Pt | null = null;
  private activeShapeEnd: Pt | null = null;
  private lassoPolygon: Pt[] = [];
  private lassoDragStart: Pt | null = null;
  private lassoLastPt: Pt | null = null;
  private lassoResizeCorner: "nw" | "ne" | "se" | "sw" | null = null;
  private lassoResizeStartBounds: Rect | null = null;
  private lassoMoved = false;
  private eraserCursor: { x: number; y: number; r: number } | null = null;
  private erasePushedHistory = false;
  private fallbackErasing = false;
  private touchPtrs = new Set<number>();
  private lastPenClientX = 0;
  private lastPenClientY = 0;
  private hasPenXY = false;
  private lastSideEraseClientXY: { x: number; y: number; t: number } | null = null;
  private blackoutEraseStart: { x: number; y: number; t: number } | null = null;
  private laserTrail: Array<{ x: number; y: number; alpha: number; ts: number }> = [];
  private laserRaf = 0;

  // Hover palm-rejection & Markdown lock state
  private penHoverTimer = 0;
  private stylusNear = false;
  private lastStylusAt = 0;
  private lastEditorLocked: boolean | null = null;
  // Tap-to-select tracker for unselected overlay images (preserves native finger scroll!)
  private overlayTapCandidate: {
    id: string;
    pointerId: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null = null;

  // Layout & subscriptions
  private cmView: EditorView | null = null;
  private cmProvider: CM6LayoutProvider | null = null;
  private readingProvider: ReadingViewLayoutProvider | null = null;
  private unregisterCmChange: (() => void) | null = null;
  private unregisterStoreSub: (() => void) | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private readingMutationObserver: MutationObserver | null = null;
  private readingSyncTimer = 0;
  private scrollEl: HTMLElement | null = null;
  private rafId = 0;
  private destroyed = false;
  private dragImageSnapshotTaken = false;

  // Bound DOM listeners for deterministic cleanup
  private boundOnScroll: () => void;
  private boundOnWinPointer: (e: PointerEvent) => void;
  private boundOnPointerRawUpdate: (e: PointerEvent) => void;
  private boundOnWinMouseMove: (e: MouseEvent) => void;
  private boundOnWinContextMenu: (e: MouseEvent) => void;
  private boundOnWinBlur: () => void;
  private boundOnVisibilityChange: () => void;
  private boundOnPointerDown: (e: PointerEvent) => void;
  private boundOnPointerLeave: (e: PointerEvent) => void;
  private boundOnMouseDown: (e: MouseEvent) => void;
  private boundOnSuppressNative: (e: Event) => void;
  private boundOnTouchStart: (e: TouchEvent) => void;
  private boundOnTouchMove: (e: TouchEvent) => void;
  private boundOnTouchEnd: () => void;
  private boundOnLockedClick: (e: MouseEvent) => void;
  private boundOnFocusIn: (e: FocusEvent) => void;
  private boundOnBeforeInput: (e: InputEvent) => void;
  private boundOnSelectionChange: () => void;
  private boundOnContextMenu: (e: MouseEvent) => void;
  private boundOnKeyDown: (e: KeyboardEvent) => void;
  private boundOnKeyUp: (e: KeyboardEvent) => void;
  private boundOnPaste: (e: ClipboardEvent) => void;

  constructor(
    private readonly app: App,
    readonly view: MarkdownView,
    private readonly store: SidecarStore,
    private readonly bridge: PluginBridge
  ) {
    this.stylusLatch = new StylusButtonLatch(() => {
      this.syncStylusShield();
      if (!this.stylusLatch.held && this.activeMode !== "erase" && !this.fallbackErasing) {
        if (this.eraserCursor) {
          this.eraserCursor = null;
          this.scheduleRender();
        }
      }
      this.toolbar.render();
    });

    const contentHost = this.view.contentEl;
    contentHost.classList.add("xnotes-managed-view");

    // Mount viewport-pinned overlay container (pointer-events: none so finger scroll stays 100% native!)
    this.overlayRoot = contentHost.createDiv({ cls: "xnotes-overlay-stage" });

    this.overlayImages = new OverlayImageLayer(this.overlayRoot, {
      resolveImageUrl: (p) => this.store.resolveImageUrl(p),
      isSelected: (id) => this.selectedIds.has(id),
      onSelect: (id) => this.selectSingleOverlayImage(id),
      onMove: (id, dx, dy, commit) => this.moveOverlayImage(id, dx, dy, commit),
      onResize: (id, w, h, commit) =>
        this.resizeOverlayImage(id, w, h, commit),
      onRotate: (id, rad, commit) => this.rotateOverlayImage(id, rad, commit),
    });

    this.baseCanvas = this.overlayRoot.createEl("canvas", {
      cls: "xnotes-ink-canvas xnotes-base-canvas",
    });
    this.liveCanvas = this.overlayRoot.createEl("canvas", {
      cls: "xnotes-ink-canvas xnotes-live-canvas",
    });

    const bCtx = this.baseCanvas.getContext("2d");
    // Request low-latency desynchronized hint where supported on Android WebView
    const lCtx =
      this.liveCanvas.getContext("2d", { desynchronized: true }) ??
      this.liveCanvas.getContext("2d");
    if (!bCtx || !lCtx) {
      throw new Error("[XNotes Studio] Unable to acquire 2D canvas context");
    }
    this.baseCtx = bCtx;
    this.liveCtx = lCtx;

    // Floating Master Toolbar + Selection Action Bar
    this.toolbar = new FloatingToolbar(
      contentHost,
      {
        getSettings: () => this.bridge.getSettings(),
        getDoc: () => this.doc,
        canUndo: () => this.history.canUndo,
        canRedo: () => this.history.canRedo,
        isSideButtonEraserActive: () =>
          this.stylusLatch.held || this.stylusLatch.toggled,
        onSelectTool: (tool) => this.selectTool(tool),
        onUpdateSettings: (patch) => {
          void this.bridge.updateSettings(patch);
        },
        onUpdateNotePageStyle: (scope, patch) =>
          this.updatePageStyle(scope, patch),
        onUndo: () => this.undo(),
        onRedo: () => this.redo(),
        onInsertWritingSpace: (pattern) => this.insertWritingSpace(pattern),
        onInsertImageDevice: (mode) => void this.insertImageFromDevice(mode),
        onInsertImageClipboard: (mode) =>
          void this.insertImageFromClipboard(mode),
        onInsertImageVault: (mode) => this.insertImageFromVault(mode),
        onPasteAiMarkdown: () => void this.pasteAiMarkdown(),
        onOpenToc: () => this.openTocModal(),
        onOpenExport: () => this.openSelectiveExportModal(),
        onClearAllInk: () => this.clearAllInk(),
      },
      {
        onTogglePin: () => this.toggleSelectionPin(),
        onRecolor: (hex) => this.recolorSelection(hex),
        onDuplicate: () => this.duplicateSelection(),
        onToggleImageMode: () => this.toggleSelectedImagePlacementMode(),
        onSetImageAlign: (align) => this.setSelectedInlineImageAlign(align),
        onCropImage: () => this.openCropForSelectedImage(),
        onDelete: () => this.deleteSelection(),
      }
    );

    // Floating Text Style Presets Bar (top strip in Text mode)
    this.presetsBar = new TextPresetsBar(contentHost, this.app, {
      getPresets: () => this.bridge.getSettings().textStylePresets,
      onApplyPreset: (preset) => this.applyStylePreset(preset),
      onUpdatePresets: (next) => {
        void this.bridge.updateSettings({ textStylePresets: next });
      },
    });

    // Keyboard-safe Floating Text Format Bar (bottom strip in Text mode)
    this.formatBar = new TextFormatBar(contentHost, {
      onBold: () => this.withEditor((ed) => toggleInlineWrap(ed, "**")),
      onItalic: () => this.withEditor((ed) => toggleInlineWrap(ed, "*")),
      onUnderline: () =>
        this.withEditor((ed) => toggleInlineWrap(ed, "<u>", "</u>")),
      onStrike: () => this.withEditor((ed) => toggleInlineWrap(ed, "~~")),
      onHighlight: () => this.withEditor((ed) => toggleInlineWrap(ed, "==")),
      onInlineCode: () => this.withEditor((ed) => toggleInlineWrap(ed, "`")),
      onInlineMath: () => this.withEditor((ed) => toggleInlineWrap(ed, "$")),
      onDisplayMath: () => this.withEditor((ed) => toggleDisplayMath(ed)),
      onHeading: (lvl) => this.withEditor((ed) => setHeadingLevel(ed, lvl)),
      onTextColor: (c) =>
        this.withEditor((ed) => applyInlineStyleToEditor(ed, { color: c })),
      onBgColor: (c) =>
        this.withEditor((ed) =>
          applyInlineStyleToEditor(ed, { backgroundColor: c })
        ),
      onAlign: (a) => this.withEditor((ed) => applyAlignmentToEditor(ed, a)),
      onList: (k) => this.withEditor((ed) => toggleListKind(ed, k)),
      onScaleStep: (delta) => this.stepNoteFontScale(delta),
      onPasteAiMarkdown: () => void this.pasteAiMarkdown(),
      onInsertWritingSpace: () => this.insertWritingSpace(),
      onInsertImage: (mode) => void this.insertImageFromDevice(mode),
      onSelectAll: () => this.selectAllMarkdown(),
      onCopyMarkdown: () => void this.copySelectionAsMarkdown(),
      onToggleStylePopover: () => this.toolbar.openPaperStylePopover(),
    });

    // Floating Page-Jump & Scale Pill (bottom-left)
    this.pageIndicator = new FloatingPageIndicator(contentHost, this.app, {
      onJumpToPage: (page) => this.jumpToPage(page),
      onResetZoom: () => this.resetFontScale(),
    });

    // Native Obsidian Note Header Toggle Icon (sits right next to Reading View icon to close/reopen anytime!)
    try {
      const actionEl = this.view.addAction(
        "pen-tool",
        "Toggle XNotes Studio toolbar",
        () => {
          const cur = this.bridge.getSettings();
          if (!cur.toolbarVisible) {
            void this.bridge.updateSettings({
              toolbarVisible: true,
              toolbarCollapsed: false,
            });
          } else if (cur.toolbarCollapsed) {
            void this.bridge.updateSettings({ toolbarCollapsed: false });
          } else {
            void this.bridge.updateSettings({
              toolbarVisible: false,
              toolbarCollapsed: false,
              activeTool: "text",
            });
          }
        }
      );
      if (!actionEl.querySelector("svg")) {
        setSafeIcon(actionEl, "pen-tool");
      }
      actionEl.addClass("xnotes-header-toggle");
      this.headerToggleEl = actionEl;
    } catch {
      this.headerToggleEl = null;
    }

    // Bind event listeners (full Samsung Galaxy Tab S9 One UI / Android WebView S Pen stack)
    this.boundOnScroll = () => this.scheduleRender();
    this.boundOnWinPointer = (e) => this.handleWindowPointer(e);
    this.boundOnPointerRawUpdate = (e) => this.handlePointerRawUpdate(e);
    this.boundOnWinMouseMove = (e) => this.handleWindowMouseMove(e);
    this.boundOnWinContextMenu = (e) => this.handleWindowContextMenu(e);
    this.boundOnWinBlur = () => this.resetTransientStylusState();
    this.boundOnVisibilityChange = () => {
      if (document.hidden) this.resetTransientStylusState();
    };
    this.boundOnPointerDown = (e) => this.handlePointerDown(e);
    this.boundOnPointerLeave = (e) => this.handlePointerLeave(e);
    this.boundOnMouseDown = (e) => this.handleMouseDown(e);
    this.boundOnSuppressNative = (e) => this.handleSuppressNative(e);
    this.boundOnTouchStart = (e) => this.handleTouchStart(e);
    this.boundOnTouchMove = (e) => this.handleTouchMove(e);
    this.boundOnTouchEnd = () => this.commitFallbackEraseIfNeeded();
    this.boundOnLockedClick = (e) => {
      if (this.isMarkdownLocked() && !this.isClickingPluginUi(e.target)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    this.boundOnFocusIn = (e) => this.handleLockedFocusIn(e);
    this.boundOnBeforeInput = (e) => this.handleLockedBeforeInput(e);
    this.boundOnSelectionChange = () => this.handleLockedSelectionChange();
    this.boundOnContextMenu = (e) => this.handleContextMenu(e);
    this.boundOnKeyDown = (e) => this.handleKeyDown(e);
    this.boundOnKeyUp = (e) => this.handleKeyUp(e);
    this.boundOnPaste = (e) => this.handlePaste(e);

    // Observe stylus button state across the entire window (never feed pointerrawupdate into latch!)
    for (const ev of ["pointerdown", "pointermove", "pointerup", "pointercancel", "pointerout"] as const) {
      window.addEventListener(ev, this.boundOnWinPointer as EventListener, {
        capture: true,
        passive: false,
      });
    }
    window.addEventListener(
      "pointerrawupdate",
      this.boundOnPointerRawUpdate as EventListener,
      { capture: true, passive: false }
    );
    window.addEventListener("mousemove", this.boundOnWinMouseMove, { capture: true });
    window.addEventListener("contextmenu", this.boundOnWinContextMenu, { capture: true });
    window.addEventListener("keydown", this.boundOnKeyDown, { capture: true });
    window.addEventListener("keyup", this.boundOnKeyUp, { capture: true });
    window.addEventListener("blur", this.boundOnWinBlur);
    document.addEventListener("visibilitychange", this.boundOnVisibilityChange);

    contentHost.addEventListener("pointerdown", this.boundOnPointerDown, {
      capture: true,
      passive: false,
    });
    contentHost.addEventListener("pointerleave", this.boundOnPointerLeave);
    contentHost.addEventListener("mousedown", this.boundOnMouseDown, { capture: true });
    contentHost.addEventListener("auxclick", this.boundOnSuppressNative, { capture: true });
    contentHost.addEventListener("dragstart", this.boundOnSuppressNative, { capture: true });
    contentHost.addEventListener("selectstart", this.boundOnSuppressNative, { capture: true });
    contentHost.addEventListener("touchstart", this.boundOnTouchStart, {
      capture: true,
      passive: false,
    });
    contentHost.addEventListener("touchmove", this.boundOnTouchMove, {
      capture: true,
      passive: false,
    });
    contentHost.addEventListener("touchend", this.boundOnTouchEnd, { capture: true });
    contentHost.addEventListener("touchcancel", this.boundOnTouchEnd, { capture: true });
    contentHost.addEventListener("click", this.boundOnLockedClick, { capture: true });
    contentHost.addEventListener("focusin", this.boundOnFocusIn, { capture: true });
    contentHost.addEventListener("beforeinput", this.boundOnBeforeInput as EventListener, {
      capture: true,
    });
    document.addEventListener("selectionchange", this.boundOnSelectionChange);
    contentHost.addEventListener("contextmenu", this.boundOnContextMenu, {
      capture: true,
    });
    contentHost.addEventListener("paste", this.boundOnPaste, { capture: true });

    this.resizeObserver = new ResizeObserver(() => {
      this.scheduleRender();
    });
    this.resizeObserver.observe(contentHost);

    this.attachToCurrentViewMode();
    void this.loadForFile(this.view.file);
  }

  get currentFile(): TFile | null {
    return this.view.file;
  }

  get isReadingMode(): boolean {
    return this.view.getMode() === "preview";
  }

  private getEditorView(): EditorView | null {
    // Standard Obsidian CM6 accessor
    const ed = this.view.editor as unknown as { cm?: EditorView } | null;
    return ed?.cm ?? null;
  }

  private isCM6ActiveAndVisible(cm: EditorView | null): boolean {
    if (!cm || !cm.dom.isConnected) return false;
    if (!this.isReadingMode) return true;
    // Obsidian 1.15+ renders Reading View inside CM6 (.markdown-source-view stays visible),
    // whereas Obsidian 1.5–1.14 hides .markdown-source-view and mounts .markdown-preview-sizer.
    const cmRect = cm.dom.getBoundingClientRect();
    const sizer = this.getReadingSizer();
    const legacyActive = Boolean(
      sizer &&
        sizer.children.length > 2 &&
        sizer.getBoundingClientRect().height > 20
    );
    return cmRect.height > 20 && !legacyActive;
  }

  /** Re-binds DOM scroll containers & CM6 bridge whenever file or view mode changes. */
  attachToCurrentViewMode(): void {
    if (this.destroyed) return;

    // Detach previous scroll listener
    if (this.scrollEl) {
      this.scrollEl.removeEventListener("scroll", this.boundOnScroll);
      this.scrollEl.classList.remove("xnotes-pen-hover", "xnotes-ink-active");
      this.scrollEl = null;
    }
    if (this.unregisterCmChange) {
      this.unregisterCmChange();
      this.unregisterCmChange = null;
    }
    if (this.readingMutationObserver) {
      this.readingMutationObserver.disconnect();
      this.readingMutationObserver = null;
    }
    window.clearTimeout(this.readingSyncTimer);

    const cm = this.getEditorView();
    if (cm && this.isCM6ActiveAndVisible(cm)) {
      this.cmView = cm;
      this.cmProvider = new CM6LayoutProvider(cm);
      this.readingProvider = null;
      this.scrollEl = cm.scrollDOM;
      this.scrollEl.addEventListener("scroll", this.boundOnScroll, {
        passive: true,
      });

      this.unregisterCmChange = registerViewDocChangeHandler(
        cm,
        (changes, oldDoc, newDoc) => {
          if (!this.doc || !this.filePath) return;
          const parts: string[] = [`${oldDoc.length}->${newDoc.length}:${newDoc.lines}`];
          let replacedSpanA = 0;
          changes.iterChangedRanges((fromA, toA, fromB, toB) => {
            replacedSpanA += toA - fromA;
            parts.push(`${fromA}-${toA}>${fromB}-${toB}`);
          });
          const sig = parts.join("|");
          if (this.store.claimDocMapping(this.filePath, sig)) {
            // Detect whole-document external replacement (e.g. AI agent / Obsidian Sync editing
            // the .md file on disk while open) and run TextFingerprint reconciliation so drawings
            // & images snap cleanly to their exact paragraphs instead of collapsing to pos 0!
            const isBulkExternalReplace =
              oldDoc.length > 40 && replacedSpanA >= oldDoc.length * 0.75;
            const changed = isBulkExternalReplace
              ? reconcileDocAnchors(this.doc, newDoc.toString())
              : mapDocAnchorsThroughChanges(this.doc, changes, oldDoc, newDoc);
            if (changed) {
              this.store.scheduleSave(this.filePath);
              if (isBulkExternalReplace) {
                this.pushInlineBlocksToCM6();
              }
            }
          }
          this.scheduleRender();
        }
      );

      this.lastEditorLocked = null;
      this.syncEditorLock();
      this.pushInlineBlocksToCM6();
    } else {
      this.cmView = null;
      this.cmProvider = null;
      const pm = this.view.previewMode as unknown as {
        renderer?: { previewEl?: HTMLElement; sizerEl?: HTMLElement };
      } | null;
      const previewView =
        pm?.renderer?.previewEl ??
        this.view.contentEl.querySelector<HTMLElement>(
          ".markdown-reading-view .markdown-preview-view"
        );
      const sizer =
        pm?.renderer?.sizerEl ??
        this.view.contentEl.querySelector<HTMLElement>(
          ".markdown-reading-view .markdown-preview-sizer"
        );
      if (previewView && sizer) {
        this.scrollEl = previewView;
        this.scrollEl.addEventListener("scroll", this.boundOnScroll, {
          passive: true,
        });
        const rawText = this.view.data ?? "";
        this.readingProvider = new ReadingViewLayoutProvider(sizer, rawText);
        this.injectReadingViewInlineBlocks(sizer);
        // Watch Obsidian's lazy Reading View section mounting as the user scrolls long notes!
        this.readingMutationObserver = new MutationObserver((mutations) => {
          const relevant = mutations.some((m) =>
            Array.from(m.addedNodes).some(
              (n) =>
                n instanceof HTMLElement &&
                !n.classList.contains("xnotes-reading-inline-host") &&
                !n.closest(".xnotes-reading-inline-host")
            )
          );
          if (!relevant) return;
          window.clearTimeout(this.readingSyncTimer);
          this.readingSyncTimer = window.setTimeout(() => {
            if (!this.destroyed && this.isReadingMode) {
              this.injectReadingViewInlineBlocks(sizer);
              this.scheduleRender();
            }
          }, 60);
        });
        this.readingMutationObserver.observe(sizer, {
          childList: true,
          subtree: false,
        });
      }
    }

    this.syncChromeVisibility();
    this.scheduleRender();
  }

  async loadForFile(file: TFile | null): Promise<void> {
    if (this.destroyed) return;
    const nextPath = file?.path ?? null;

    if (this.filePath && this.filePath !== nextPath) {
      await this.store.saveNow(this.filePath);
    }
    if (this.unregisterStoreSub) {
      this.unregisterStoreSub();
      this.unregisterStoreSub = null;
    }

    this.filePath = nextPath;
    this.selectedIds.clear();
    this.selectedInlineBlockId = null;
    this.history.clear();
    resetClusterTracker(this.clusterTracker);

    if (!file) {
      this.doc = null;
      clearPageStyleFromView(this.view.contentEl);
      this.scheduleRender();
      return;
    }

    const loaded = await this.store.load(file.path);
    if (this.destroyed || this.filePath !== file.path) return;
    this.doc = loaded;

    // Reconcile anchors against current markdown text (recovers from external edits!)
    const liveText =
      this.cmView?.state.doc.toString() ??
      this.view.data ??
      (await this.app.vault.cachedRead(file));
    if (reconcileDocAnchors(this.doc, liveText)) {
      this.store.scheduleSave(file.path);
    }
    const lineCount = liveText.split("\n").length;
    const initSig = `${lineCount}:${liveText.length}:${fnv1aHex(liveText.slice(0, 160) + liveText.slice(Math.max(0, liveText.length - 160)))}`;
    this.store.setMappedSig(file.path, initSig);

    this.unregisterStoreSub = this.store.subscribe(file.path, (updated) => {
      if (updated !== this.doc) {
        this.doc = updated;
      }
      this.applyViewStyles();
      this.pushInlineBlocksToCM6();
      this.refreshReadingViewBlocks();
      this.scheduleRender();
    });

    this.applyViewStyles();
    this.pushInlineBlocksToCM6();
    this.refreshReadingViewBlocks();
    this.toolbar.render();
    this.syncChromeVisibility();
    this.scheduleRender();
    // Re-sync page counter once CM6 finishes async height measurement on long notes
    window.setTimeout(() => {
      if (!this.destroyed) this.scheduleRender();
    }, 220);
    window.setTimeout(() => {
      if (!this.destroyed) this.scheduleRender();
    }, 650);
  }

  refreshSettings(): void {
    if (this.destroyed) return;
    this.applyViewStyles();
    this.toolbar.render();
    this.presetsBar.render();
    this.syncChromeVisibility();
    this.scheduleRender();
  }

  onCMGeometryChanged(): void {
    this.scheduleRender();
  }

  onReadingViewPostProcessed(): void {
    if (this.isReadingMode) {
      this.refreshReadingViewBlocks();
      this.scheduleRender();
    }
  }

  private getActiveProvider(): AnchorLayoutProvider | null {
    if (this.cmProvider) return this.cmProvider;
    if (this.readingProvider) {
      this.readingProvider.updateText(this.view.data ?? "");
      return this.readingProvider;
    }
    return null;
  }

  private applyViewStyles(): void {
    const settings = this.bridge.getSettings();
    applyPageStyleToView(this.view.contentEl, this.doc, settings);
  }

  private isMarkdownLocked(): boolean {
    const s = this.bridge.getSettings();
    return s.activeTool !== "text";
  }

  /**
   * Locks CodeMirror 6 & Reading View completely against hand/pen text editing,
   * selection, keyboard popup, and Samsung S Pen Text Selection whenever any
   * annotation/eraser tool is active (ONLY `text` mode allows editing Markdown!).
   */
  private syncEditorLock(): void {
    const s = this.bridge.getSettings();
    const locked = s.activeTool !== "text";
    const host = this.view.contentEl;
    host.toggleClass("xnotes-ink-locked", locked);
    host.toggleClass("xnotes-tool-lasso", s.activeTool === "lasso");
    host.toggleClass(
      "xnotes-finger-draws",
      locked && s.activeTool !== "lasso" && s.fingerDraws
    );

    if (this.cmView) {
      if (this.lastEditorLocked !== locked) {
        this.lastEditorLocked = locked;
        try {
          this.cmView.dispatch({
            effects: xnotesEditableCompartment.reconfigure(
              locked
                ? [
                    Prec.highest(EditorView.editable.of(false)),
                    EditorView.contentAttributes.of({
                      contenteditable: "false",
                      inputmode: "none",
                    }),
                  ]
                : [Prec.highest(EditorView.editable.of(true))]
            ),
          });
        } catch {
          // CM6 view may be detaching
        }
      }
      // Mirror directly onto CM6 contentDOM so Android WebView IME / Samsung S Pen Text Select
      // never sees contenteditable="true" in any annotation mode
      if (locked) {
        if (this.cmView.contentDOM.getAttribute("contenteditable") !== "false") {
          this.cmView.contentDOM.setAttribute("contenteditable", "false");
        }
        this.cmView.contentDOM.setAttribute("inputmode", "none");
      } else {
        if (this.cmView.contentDOM.getAttribute("contenteditable") !== "true") {
          this.cmView.contentDOM.setAttribute("contenteditable", "true");
        }
        this.cmView.contentDOM.removeAttribute("inputmode");
      }
    }

    if (locked) {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        host.contains(active) &&
        !this.isClickingPluginUi(active)
      ) {
        active.blur();
      }
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && sel.anchorNode && host.contains(sel.anchorNode)) {
        sel.removeAllRanges();
      }
    }
  }

  /**
   * Keeps `.xnotes-live-canvas` as a non-selectable `pointer-events: auto; touch-action: none`
   * hit-target shield while S Pen hovers/inks or side button is held, and clears it immediately
   * for fingers so `.cm-scroller` stays at native 120Hz GPU scrolling!
   */
  private syncStylusShield(): void {
    const s = this.bridge.getSettings();
    const host = this.view.contentEl;
    const shieldOn =
      (this.stylusNear || this.stylusLatch.held || this.activePointerIsStylus) &&
      (s.activeTool !== "text" || this.stylusLatch.held);
    const activeOn = this.activePointerId !== null && this.activeMode !== null;

    host.toggleClass("xnotes-pen-hover", shieldOn);
    host.toggleClass("xnotes-ink-active", activeOn);
    this.scrollEl?.classList.toggle("xnotes-pen-hover", shieldOn);
    this.scrollEl?.classList.toggle("xnotes-ink-active", activeOn);
  }

  private handleLockedFocusIn(e: FocusEvent): void {
    if (!this.isMarkdownLocked()) return;
    const target = e.target;
    if (
      target instanceof HTMLElement &&
      this.view.contentEl.contains(target) &&
      !this.isClickingPluginUi(target)
    ) {
      target.blur();
      window.getSelection()?.removeAllRanges();
    }
  }

  private handleLockedBeforeInput(e: InputEvent): void {
    if (!this.isMarkdownLocked()) return;
    if (!this.isClickingPluginUi(e.target)) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  private handleLockedSelectionChange(): void {
    if (!this.isMarkdownLocked()) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.anchorNode) return;
    if (!this.view.contentEl.contains(sel.anchorNode)) return;
    const anchorEl =
      sel.anchorNode instanceof HTMLElement
        ? sel.anchorNode
        : sel.anchorNode.parentElement;
    if (anchorEl && this.isClickingPluginUi(anchorEl)) return;
    sel.removeAllRanges();
  }

  private syncChromeVisibility(): void {
    const s = this.bridge.getSettings();
    const toolbarOpen = s.toolbarVisible && !s.toolbarCollapsed;
    const inTextMode = s.activeTool === "text" && !this.isReadingMode;
    const showTextBars = toolbarOpen && inTextMode;

    const showFormat = s.showTextFormatBar && showTextBars;
    const showPresets = s.showTextPresetsBar && showTextBars;
    this.formatBar.setVisible(showFormat);
    this.presetsBar.setVisible(showPresets);
    this.view.contentEl.toggleClass(
      "xnotes-has-toolbar",
      toolbarOpen && s.toolbarDock !== "bottom"
    );
    this.view.contentEl.toggleClass("xnotes-has-presets-bar", showPresets);
    this.pageIndicator.setVisible(s.showFloatingPageIndicator && s.toolbarVisible);
    this.headerToggleEl?.toggleClass("is-active", s.toolbarVisible);
    this.syncEditorLock();
    this.syncStylusShield();
    if (!s.toolbarVisible && (this.selectedIds.size > 0 || this.selectedInlineBlockId !== null)) {
      this.clearSelection();
    }

    // Lift page indicator cleanly above floating format bar or bottom-docked toolbar
    let bottomPx = 16;
    if (showFormat) bottomPx += 54;
    if (toolbarOpen && s.toolbarDock === "bottom") {
      bottomPx += 56;
    }
    this.pageIndicator.setBottomOffset(bottomPx);

    const hideReading = this.isReadingMode && !s.enableInReadingView;
    this.overlayRoot.toggleClass("is-hidden", hideReading);
  }

  private isEditorFocused(): boolean {
    if (!this.cmView) return false;
    return this.cmView.hasFocus;
  }

  private getInlineBlockCallbacks(): InlineBlockCallbacks {
    return {
      resolveImageUrl: (p) => this.store.resolveImageUrl(p),
      isSelected: (id) => this.selectedInlineBlockId === id,
      onSelectBlock: (id) => this.selectSingleInlineBlock(id),
      onResizeSpacer: (id, h, commit) => this.resizeInlineSpacer(id, h, commit),
      onResizeImage: (id, w, h, commit) =>
        this.resizeInlineImage(id, w, h, commit),
      onDragImageToY: (id, clientY) => this.moveInlineImageToY(id, clientY),
      onDeleteBlock: (id) => this.deleteInlineBlock(id),
    };
  }

  private pushInlineBlocksToCM6(): void {
    if (!this.cmView || !this.doc) return;
    try {
      this.cmView.dispatch({
        effects: setInlineBlocksEffect.of({
          blocks: this.doc.inlineBlocks.map((b) => ({
            ...b,
            anchor: { ...b.anchor },
          })),
          selectedId: this.selectedInlineBlockId,
          callbacks: this.getInlineBlockCallbacks(),
        }),
      });
    } catch (err) {
      console.warn("[XNotes Studio] Failed to sync CM6 inline blocks:", err);
    }
  }

  private getReadingSizer(): HTMLElement | null {
    const pm = this.view.previewMode as unknown as {
      renderer?: { sizerEl?: HTMLElement };
    } | null;
    return (
      pm?.renderer?.sizerEl ??
      this.view.contentEl.querySelector<HTMLElement>(
        ".markdown-reading-view .markdown-preview-sizer"
      )
    );
  }

  private refreshReadingViewBlocks(): void {
    if (!this.isReadingMode) return;
    const sizer = this.getReadingSizer();
    if (!sizer) return;
    this.injectReadingViewInlineBlocks(sizer);
  }

  private stampReadingViewRendererSections(): void {
    const previewMode = this.view.previewMode as unknown as {
      renderer?: {
        sections?: Array<{
          el?: HTMLElement;
          lineStart?: number;
          lineEnd?: number;
          start?: number;
          end?: number;
        }>;
        rendered?: Array<{
          el?: HTMLElement;
          lineStart?: number;
          lineEnd?: number;
          start?: number;
          end?: number;
        }>;
      };
    } | null;
    const lists = [
      previewMode?.renderer?.sections,
      previewMode?.renderer?.rendered,
    ];
    for (const sections of lists) {
      if (!Array.isArray(sections)) continue;
      for (const sec of sections) {
        const lineStart =
          typeof sec.lineStart === "number"
            ? sec.lineStart
            : typeof sec.start === "number"
              ? sec.start
              : null;
        const lineEnd =
          typeof sec.lineEnd === "number"
            ? sec.lineEnd
            : typeof sec.end === "number"
              ? sec.end
              : lineStart;
        if (sec.el && lineStart !== null) {
          sec.el.dataset.xnotesLineStart = String(lineStart);
          sec.el.dataset.xnotesLineEnd = String(lineEnd ?? lineStart);
        }
      }
    }
  }

  private injectReadingViewInlineBlocks(sizer: HTMLElement): void {
    this.stampReadingViewRendererSections();
    sizer
      .querySelectorAll(".xnotes-reading-inline-host")
      .forEach((el) => el.remove());
    if (!this.doc || this.doc.inlineBlocks.length === 0) return;

    const sections = Array.from(
      sizer.querySelectorAll<HTMLElement>("[data-xnotes-line-start]")
    ).filter((el) => el.isConnected && el.getBoundingClientRect().height > 0);
    if (sections.length === 0) return;

    const callbacks = this.getInlineBlockCallbacks();
    for (const blk of this.doc.inlineBlocks) {
      const targetZero = Math.max(0, blk.anchor.lineNumber - 1);
      // Only mount blocks whose target section is currently rendered in the virtualized Reading View
      let targetSec: HTMLElement | null = null;
      for (const sec of sections) {
        const s = Number(sec.dataset.xnotesLineStart);
        const e = Number(sec.dataset.xnotesLineEnd ?? s);
        if (targetZero >= s && targetZero <= e) {
          targetSec = sec;
          break;
        }
      }
      if (!targetSec) continue;
      const host = document.createElement("div");
      host.className = "xnotes-reading-inline-host";
      host.appendChild(
        buildInlineBlockElement(
          blk,
          this.selectedInlineBlockId === blk.id,
          callbacks
        )
      );
      targetSec.insertAdjacentElement("afterend", host);
    }
  }

  // =========================================================================
  // RENDERING PIPELINE (Viewport-Sized Dual Canvas + Overlay Images)
  // =========================================================================

  scheduleRender(): void {
    if (this.destroyed || this.rafId !== 0) return;
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = 0;
      this.renderNow();
    });
  }

  private computeViewportTransform(): RenderViewportTransform | null {
    const scrollHost = this.scrollEl ?? this.view.contentEl;
    const scrollRect = scrollHost.getBoundingClientRect();
    if (scrollRect.width < 10 || scrollRect.height < 10) return null;

    // Align overlayRoot cleanly to scrollHost inside view.contentEl
    const viewRect = this.view.contentEl.getBoundingClientRect();
    const relLeft = scrollRect.left - viewRect.left;
    const relTop = scrollRect.top - viewRect.top;
    this.overlayRoot.style.left = `${relLeft}px`;
    this.overlayRoot.style.top = `${relTop}px`;
    this.overlayRoot.style.width = `${scrollRect.width}px`;
    this.overlayRoot.style.height = `${scrollRect.height}px`;

    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const targetW = Math.round(scrollRect.width * dpr);
    const targetH = Math.round(scrollRect.height * dpr);
    if (this.baseCanvas.width !== targetW || this.baseCanvas.height !== targetH) {
      this.baseCanvas.width = targetW;
      this.baseCanvas.height = targetH;
      this.liveCanvas.width = targetW;
      this.liveCanvas.height = targetH;
    }

    let contentLeft = scrollRect.left;
    let contentTop = scrollRect.top;
    if (this.cmProvider) {
      const origin = this.cmProvider.getContentOriginViewport();
      contentLeft = origin.left;
      contentTop = origin.top;
    } else if (this.readingProvider) {
      const origin = this.readingProvider.getContentOriginViewport();
      contentLeft = origin.left;
      contentTop = origin.top;
    }

    return {
      offsetX: contentLeft - scrollRect.left,
      offsetY: contentTop - scrollRect.top,
      canvasWidth: scrollRect.width,
      canvasHeight: scrollRect.height,
      dpr,
    };
  }

  private clientToContentPt(clientX: number, clientY: number): Pt | null {
    const provider = this.getActiveProvider();
    if (!provider) return null;
    if (this.cmProvider) {
      const o = this.cmProvider.getContentOriginViewport();
      return { x: clientX - o.left, y: clientY - o.top };
    }
    if (this.readingProvider) {
      const o = this.readingProvider.getContentOriginViewport();
      return { x: clientX - o.left, y: clientY - o.top };
    }
    return null;
  }

  private renderNow(): void {
    if (this.destroyed) return;
    const provider = this.getActiveProvider();
    const vp = this.computeViewportTransform();
    if (!provider || !vp) return;

    const doc = this.doc;
    const settings = this.bridge.getSettings();

    // Update virtual page counter pill
    this.updatePageIndicator(settings);

    if (!doc) {
      this.baseCtx.setTransform(vp.dpr, 0, 0, vp.dpr, 0, 0);
      this.baseCtx.clearRect(0, 0, vp.canvasWidth, vp.canvasHeight);
      this.liveCtx.setTransform(vp.dpr, 0, 0, vp.dpr, 0, 0);
      this.liveCtx.clearRect(0, 0, vp.canvasWidth, vp.canvasHeight);
      this.overlayImages.clear();
      return;
    }

    if (this.isReadingMode && this.readingProvider) {
      this.stampReadingViewRendererSections();
      const sizer = this.getReadingSizer();
      if (sizer && doc && doc.inlineBlocks.length > 0) {
        // Ensure any visible inline block whose section just mounted gets injected
        const missing = doc.inlineBlocks.some((b) => {
          const already = sizer.querySelector(
            `[data-xnotes-block-id="${CSS.escape(b.id)}"]`
          );
          if (already) return false;
          const targetZero = Math.max(0, b.anchor.lineNumber - 1);
          const secs = sizer.querySelectorAll<HTMLElement>("[data-xnotes-line-start]");
          for (let i = 0; i < secs.length; i++) {
            const s = Number(secs[i].dataset.xnotesLineStart);
            const e = Number(secs[i].dataset.xnotesLineEnd ?? s);
            if (targetZero >= s && targetZero <= e) return true;
          }
          return false;
        });
        if (missing) {
          this.injectReadingViewInlineBlocks(sizer);
        }
      }
    }

    // Sync floating overlay images
    this.overlayImages.sync(
      doc,
      provider,
      vp.offsetX,
      vp.offsetY,
      vp.canvasHeight
    );

    const selBounds = this.computeSelectionBounds(doc, provider);

    // Base Ink Canvas (committed strokes, shapes, anchor tethers, selection box)
    renderBaseCanvas(this.baseCtx, doc, provider, vp, {
      selectedIds: this.selectedIds,
      selectionBounds: selBounds,
      lassoPolygon: null,
      eraserCursor: null,
      showAnchorIndicators: settings.showAnchorIndicators,
      laserTrail: [],
    });

    // Live Top Canvas (active stroke, shape preview, lasso loop, eraser ring, laser)
    this.renderLiveLayer(vp, settings);

    // Sync Selection Floating Action Bar
    this.syncSelectionBar(doc, provider, vp, selBounds);
  }

  private renderLiveLayer(
    vp: RenderViewportTransform,
    settings: XNotesSettings
  ): void {
    const activeStroke =
      this.activeMode === "draw" && this.activeStrokePoints.length > 0
        ? {
            points: this.activeStrokePoints,
            tool: this.activeStrokeTool,
            color:
              this.activeStrokeTool === "highlighter"
                ? settings.highlighterColor
                : settings.penColor,
            width:
              this.activeStrokeTool === "highlighter"
                ? settings.highlighterWidth
                : settings.penWidth,
            opacity:
              this.activeStrokeTool === "highlighter"
                ? settings.highlighterOpacity
                : 1,
            pressureEnabled:
              this.activeStrokeTool === "pen" && settings.pressureSensitivity,
          }
        : null;

    const activeShape =
      this.activeMode === "shape" &&
      this.activeShapeStart &&
      this.activeShapeEnd
        ? buildShapePreview(
            settings.activeShape,
            this.activeShapeStart,
            this.activeShapeEnd,
            settings.shapeColor,
            settings.shapeFillColor,
            settings.shapeWidth,
            settings.shapeDashed
          )
        : null;

    renderLiveCanvas(this.liveCtx, vp, {
      activeStroke,
      activeShape,
      lassoPolygon:
        this.activeMode === "lasso-draw" && this.lassoPolygon.length > 1
          ? this.lassoPolygon
          : null,
      eraserCursor: this.eraserCursor,
      laserTrail: this.laserTrail,
    });
  }

  private updatePageIndicator(settings: XNotesSettings): void {
    const scroller = this.scrollEl;
    if (!scroller) return;
    const pageH = Math.max(480, settings.virtualPageHeightPx);
    const totalH = Math.max(pageH, scroller.scrollHeight);
    const totalPages = Math.max(1, Math.ceil(totalH / pageH));
    const currentPage = Math.max(
      1,
      Math.min(
        totalPages,
        Math.floor((scroller.scrollTop + scroller.clientHeight * 0.25) / pageH) +
          1
      )
    );
    const eff = resolveEffectivePageStyle(this.doc, settings);
    this.pageIndicator.update(currentPage, totalPages, eff.fontScale);
  }

  // =========================================================================
  // S PEN vs FINGER POINTER ROUTER (Galaxy Tab S9 + Desktop)
  // =========================================================================

  private isClickingPluginUi(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    return Boolean(
      target.closest(
        ".xnotes-toolbar-host, .xnotes-selection-bar, .xnotes-format-bar, .xnotes-presets-bar, .xnotes-page-pill, .xnotes-ws-resize-grip, .xnotes-ws-delete-btn, .xnotes-img-handle, .xnotes-img-move-pill, .xnotes-img-rotate-handle, .modal-container"
      )
    );
  }

  private armPenHoverPalmRejection(settings: XNotesSettings): void {
    this.stylusNear = true;
    this.syncStylusShield();
    window.clearTimeout(this.penHoverTimer);
    this.penHoverTimer = window.setTimeout(() => {
      this.penHoverTimer = 0;
      if (!this.activePointerIsStylus && !this.stylusLatch.held) {
        this.stylusNear = false;
        this.syncStylusShield();
      }
    }, Math.max(150, settings.palmRejectionHoverMs));
  }

  private effectiveToolForEvent(
    e: PointerEvent,
    settings: XNotesSettings
  ): ToolId {
    const override = this.stylusLatch.effectiveOverride(
      e,
      settings.sideButtonAction
    );
    if (override) return override;
    return settings.activeTool;
  }

  private shouldInterceptPointer(
    e: PointerEvent,
    tool: ToolId,
    settings: XNotesSettings
  ): boolean {
    if (tool === "text") return false;
    if (this.isReadingMode && !settings.enableInReadingView) return false;
    if (this.isClickingPluginUi(e.target)) return false;

    const stylus = isStylusEvent(e);
    if (stylus) return true;

    if (e.pointerType === "mouse") {
      // Allow primary button drawing/erasing/lassoing on desktop PC for testing & desktop use!
      if (e.button === 0) return true;
      // Right-click drag erases when sideButtonAction is enabled
      if (e.button === 2 && settings.sideButtonAction !== "none") return true;
      return false;
    }

    if (e.pointerType === "touch") {
      // XNotes MD philosophy: in Lasso mode, finger NEVER grabs drawings (edits text / taps images / scrolls).
      if (tool === "lasso") return false;
      return settings.fingerDraws;
    }

    return false;
  }

  private isViewVisibleOnScreen(): boolean {
    if (this.destroyed || !this.view.contentEl.isConnected) return false;
    const rect = this.view.contentEl.getBoundingClientRect();
    return rect.width > 20 && rect.height > 20;
  }

  private isPointInContentHost(
    clientX: number,
    clientY: number,
    target: EventTarget | null
  ): boolean {
    if (!this.isViewVisibleOnScreen()) return false;
    if (this.isClickingPluginUi(target)) return false;
    const rect = this.view.contentEl.getBoundingClientRect();
    return (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    );
  }

  private resetTransientStylusState(): void {
    this.stylusLatch.reset();
    this.stylusNear = false;
    this.touchPtrs.clear();
    this.lastSideEraseClientXY = null;
    this.blackoutEraseStart = null;
    this.commitFallbackEraseIfNeeded();
    this.syncStylusShield();
    if (this.eraserCursor && this.activeMode !== "erase") {
      this.eraserCursor = null;
      this.scheduleRender();
    }
  }

  private commitFallbackEraseIfNeeded(): void {
    if (!this.fallbackErasing && !this.erasePushedHistory) return;
    if (this.activePointerId !== null && this.activeMode === "erase") return;
    this.fallbackErasing = false;
    this.lastSideEraseClientXY = null;
    this.eraserCursor = null;
    if (this.erasePushedHistory && this.doc && this.filePath) {
      this.store.setDoc(this.filePath, this.doc, true);
      this.toolbar.render();
    }
    this.erasePushedHistory = false;
    this.scheduleRender();
  }

  private handleWindowPointer(e: PointerEvent): void {
    if (this.destroyed || !this.doc) return;
    const settings = this.bridge.getSettings();

    if (e.pointerType === "touch") {
      if (e.type === "pointerdown") {
        this.touchPtrs.add(e.pointerId);
        // Release lingering hover shield immediately when a finger starts scrolling after pen lift
        if (
          this.stylusNear &&
          !this.activePointerIsStylus &&
          !this.stylusLatch.held &&
          !settings.fingerDraws &&
          performance.now() - this.lastStylusAt > 60
        ) {
          this.stylusNear = false;
          this.syncStylusShield();
        }
      } else if (e.type === "pointerup" || e.type === "pointercancel") {
        this.touchPtrs.delete(e.pointerId);
      }
    }

    const stylus = isStylusEvent(e);
    if (stylus) {
      this.lastStylusAt = performance.now();
      if (
        e.type === "pointerout" &&
        !e.relatedTarget &&
        !this.activePointerIsStylus &&
        e.buttons === 0
      ) {
        this.stylusLatch.reset();
        this.stylusNear = false;
        this.hasPenXY = false;
        this.commitFallbackEraseIfNeeded();
        this.syncStylusShield();
        if (this.eraserCursor && this.activeMode !== "erase") {
          this.eraserCursor = null;
          this.scheduleRender();
        }
        return;
      }
    }

    if (e.pointerType !== "touch" || this.stylusLatch.held) {
      if (e.type === "pointermove" || e.type === "pointerdown") {
        this.lastPenClientX = e.clientX;
        this.lastPenClientY = e.clientY;
        this.hasPenXY = true;
      } else if (e.type === "pointerout" && !e.relatedTarget) {
        this.hasPenXY = false;
      }
    }

    // Feed all standard pointer lifecycle events (never pointerrawupdate!) into StylusButtonLatch
    this.stylusLatch.onPointer(e, settings.sideButtonAction);

    // Preemptively raise the non-selectable `<canvas>` touch-shield whenever S Pen approaches
    // the note (so Samsung One UI WebView NEVER hits `.cm-content` when the pen touches glass!)
    if (stylus) {
      const overNote = this.isPointInContentHost(e.clientX, e.clientY, e.target);
      const effNow = this.effectiveToolForEvent(e, settings);
      if (overNote && (effNow !== "text" || this.stylusLatch.held)) {
        this.armPenHoverPalmRejection(settings);
      } else if (!overNote && !this.activePointerIsStylus && !this.stylusLatch.held) {
        this.stylusNear = false;
        this.syncStylusShield();
      } else {
        this.syncStylusShield();
      }
    }

    // Live hover eraser ring preview whenever S Pen side button (or Eraser tool) hovers over this note
    if (
      this.activePointerId === null &&
      stylus &&
      this.hasPenXY &&
      (!this.isReadingMode || settings.enableInReadingView)
    ) {
      const eff = this.effectiveToolForEvent(e, settings);
      if (
        eff === "eraser" &&
        this.isPointInContentHost(this.lastPenClientX, this.lastPenClientY, e.target)
      ) {
        const pt = this.clientToContentPt(this.lastPenClientX, this.lastPenClientY);
        if (pt) {
          this.eraserCursor = { x: pt.x, y: pt.y, r: settings.eraserRadiusPx };
          const vp = this.computeViewportTransform();
          if (vp) this.renderLiveLayer(vp, settings);
        }
      } else if (this.eraserCursor && !this.fallbackErasing) {
        this.eraserCursor = null;
        const vp = this.computeViewportTransform();
        if (vp) this.renderLiveLayer(vp, settings);
      }
    }

    if (e.type === "pointermove") {
      this.handlePointerMove(e);
    } else if (e.type === "pointerup" || e.type === "pointercancel") {
      this.handlePointerUp(e);
    }
  }

  private handlePointerRawUpdate(e: PointerEvent): void {
    // Only harvest ultra-high-frequency 240Hz samples while actively drawing strokes;
    // NEVER feed pointerrawupdate into StylusButtonLatch (its rapid hover frames trip zeroMoveCount!).
    if (
      this.destroyed ||
      !this.doc ||
      this.activeMode !== "draw" ||
      this.activePointerId === null ||
      e.pointerId !== this.activePointerId
    ) {
      return;
    }
    const settings = this.bridge.getSettings();
    const events = extractCoalescedEvents(e);
    for (const ev of events) {
      const pt = this.clientToContentPt(ev.clientX, ev.clientY);
      if (!pt) continue;
      let finalY = pt.y;
      if (
        this.activeStrokeTool === "highlighter" &&
        settings.highlighterStraightSnap &&
        this.activeStrokePoints.length > 0
      ) {
        finalY = this.activeStrokePoints[0].y;
      }
      this.activeStrokePoints.push({
        x: pt.x,
        y: finalY,
        p: ev.pressure > 0 ? ev.pressure : 0.5,
        t: performance.now(),
      });
    }
    const vp = this.computeViewportTransform();
    if (vp) this.renderLiveLayer(vp, settings);
  }

  /**
   * Samsung Galaxy Tab S9 One UI Fallback A:
   * Some Android WebView builds emit legacy `mousemove` (dropping `pointermove`) while
   * dragging the S Pen on glass with `BUTTON_STYLUS_PRIMARY` held.
   */
  private handleWindowMouseMove(e: MouseEvent): void {
    if (this.destroyed || !this.doc) return;
    const settings = this.bridge.getSettings();
    if (settings.sideButtonAction !== "eraser-hold") return;
    if (!this.stylusLatch.held && (e.buttons & STYLUS_BTN_MASK) === 0) return;
    if (this.isReadingMode && !settings.enableInReadingView) return;
    if (!this.isPointInContentHost(e.clientX, e.clientY, e.target)) return;

    this.lastPenClientX = e.clientX;
    this.lastPenClientY = e.clientY;
    this.hasPenXY = true;

    const now = performance.now();
    if (
      this.lastSideEraseClientXY &&
      now - this.lastSideEraseClientXY.t < 16 &&
      Math.hypot(
        e.clientX - this.lastSideEraseClientXY.x,
        e.clientY - this.lastSideEraseClientXY.y
      ) < 2
    ) {
      return;
    }

    this.fallbackErasing = true;
    this.sweepEraseClient(e.clientX, e.clientY, settings);
  }

  /**
   * Samsung Galaxy Tab S9 One UI Fallback C:
   * On One UI builds that tag S-Pen-button contact with proprietary action codes (211/213/212),
   * Android's ViewGroup swallows the drag and emits a single `contextmenu` (often at 0,0) on lift,
   * followed ~15ms later by `pointermove` at the lift XY. Capture the start XY so that lift
   * `pointermove` sweeps the entire drag line cleanly!
   */
  private handleWindowContextMenu(e: MouseEvent): void {
    if (this.destroyed || !this.doc || !this.isViewVisibleOnScreen()) return;
    const settings = this.bridge.getSettings();
    if (settings.sideButtonAction === "eraser-hold") {
      const now = performance.now();
      if (this.lastSideEraseClientXY && now - this.lastSideEraseClientXY.t < 3500) {
        this.blackoutEraseStart = {
          x: this.lastSideEraseClientXY.x,
          y: this.lastSideEraseClientXY.y,
          t: now,
        };
      } else if (this.hasPenXY && this.stylusLatch.held) {
        this.blackoutEraseStart = {
          x: this.lastPenClientX,
          y: this.lastPenClientY,
          t: now,
        };
      }
    }
    if (
      this.stylusLatch.held ||
      this.activePointerIsStylus ||
      (this.activePointerId !== null && this.activeMode !== null)
    ) {
      if (!this.isClickingPluginUi(e.target)) {
        e.preventDefault();
      }
    }
  }

  private handlePointerLeave(e: PointerEvent): void {
    if (isStylusEvent(e) && !this.activePointerIsStylus) {
      if (e.buttons === 0) {
        this.stylusLatch.reset();
        this.commitFallbackEraseIfNeeded();
      }
      if (!this.stylusLatch.held && this.eraserCursor && this.activeMode !== "erase") {
        this.eraserCursor = null;
        this.scheduleRender();
      }
    }
  }

  private handleMouseDown(e: MouseEvent): void {
    if (this.destroyed || !this.doc) return;
    const settings = this.bridge.getSettings();
    if (
      (settings.activeTool !== "text" || this.stylusLatch.held) &&
      !this.isClickingPluginUi(e.target) &&
      this.isPointInContentHost(e.clientX, e.clientY, e.target)
    ) {
      e.preventDefault();
    }
  }

  private handleSuppressNative(e: Event): void {
    if (this.destroyed) return;
    const settings = this.bridge.getSettings();
    if (
      (settings.activeTool !== "text" ||
        this.stylusLatch.held ||
        this.activePointerIsStylus) &&
      !this.isClickingPluginUi(e.target)
    ) {
      e.preventDefault();
    }
  }

  private handleTouchStart(e: TouchEvent): void {
    if (this.destroyed || !this.doc) return;
    const settings = this.bridge.getSettings();
    // Samsung One UI Fallback B: S Pen side-button contact emitted as TouchEvent (with 0 fingers down)
    if (
      settings.sideButtonAction === "eraser-hold" &&
      this.stylusLatch.held &&
      this.touchPtrs.size === 0 &&
      !this.isClickingPluginUi(e.target)
    ) {
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      if (e.touches.length >= 1) {
        const t = e.touches[0];
        if (this.isPointInContentHost(t.clientX, t.clientY, t.target)) {
          this.lastPenClientX = t.clientX;
          this.lastPenClientY = t.clientY;
          this.hasPenXY = true;
          this.fallbackErasing = true;
          this.sweepEraseClient(t.clientX, t.clientY, settings);
        }
      }
      return;
    }

    // Active palm rejection: suppress accidental palm touches while S Pen is actively writing!
    if (
      this.activePointerIsStylus ||
      (this.activePointerId !== null && this.activeMode !== null)
    ) {
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
    }
  }

  private handleTouchMove(e: TouchEvent): void {
    if (this.destroyed || !this.doc) return;
    const settings = this.bridge.getSettings();
    // Samsung One UI Fallback B: S Pen side-button drag emitted as touchmove
    if (
      settings.sideButtonAction === "eraser-hold" &&
      this.stylusLatch.held &&
      this.touchPtrs.size === 0 &&
      !this.isClickingPluginUi(e.target)
    ) {
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      if (e.touches.length >= 1) {
        const t = e.touches[0];
        if (this.isPointInContentHost(t.clientX, t.clientY, t.target)) {
          this.lastPenClientX = t.clientX;
          this.lastPenClientY = t.clientY;
          this.hasPenXY = true;
          this.fallbackErasing = true;
          this.sweepEraseClient(t.clientX, t.clientY, settings);
        }
      }
      return;
    }

    if (
      this.activePointerIsStylus ||
      (e.touches.length < 2 &&
        this.activePointerId !== null &&
        this.activeMode !== null)
    ) {
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
    }
  }

  private handleContextMenu(e: MouseEvent): void {
    const settings = this.bridge.getSettings();
    if (
      this.stylusLatch.held ||
      this.activePointerIsStylus ||
      (this.activePointerId !== null && this.activeMode !== null) ||
      (settings.activeTool !== "text" &&
        settings.sideButtonAction !== "none" &&
        !this.isClickingPluginUi(e.target))
    ) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const settings = this.bridge.getSettings();
    if (this.stylusLatch.onKey(e, true, settings.sideButtonAction)) {
      e.preventDefault();
      return;
    }
    if (
      (e.key === "Delete" || e.key === "Backspace") &&
      (this.selectedIds.size > 0 || this.selectedInlineBlockId) &&
      !this.isEditorFocused()
    ) {
      e.preventDefault();
      this.deleteSelection();
    }
    if (e.key === "Escape") {
      this.clearSelection();
      this.toolbar.closePopover();
      this.formatBar.closePopover();
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.stylusLatch.onKey(e, false, this.bridge.getSettings().sideButtonAction);
    if (!this.stylusLatch.held) {
      this.commitFallbackEraseIfNeeded();
    }
  }

  private handlePointerDown(e: PointerEvent): void {
    if (this.destroyed || !this.doc) return;
    const settings = this.bridge.getSettings();
    this.stylusLatch.onPointer(e, settings.sideButtonAction);

    // Clicking outside selection in Text mode clears image/lasso selection cleanly
    if (
      !this.isClickingPluginUi(e.target) &&
      !(e.target instanceof HTMLElement &&
        e.target.closest(".xnotes-inline-image-box, .xnotes-overlay-img-box"))
    ) {
      if (settings.activeTool === "text") {
        this.clearSelection();
      }
      this.toolbar.closePopover();
    }

    const tool = this.effectiveToolForEvent(e, settings);
    const stylus = isStylusEvent(e);

    // Hovering in air (`pressure === 0`):
    // - By default (`sideButtonHoverErase === false`), holding the S Pen side button previews
    //   the eraser ring cursor and raises the non-selectable `<canvas>` shield WITHOUT grabbing
    //   `activePointerId` or accidentally erasing in mid-air — so touching glass starts a fresh,
    //   uninterrupted contact erase without freezing!
    // - When `sideButtonHoverErase === true`, allow erasing directly while hovering too.
    const allowHoverErase =
      stylus &&
      e.pressure === 0 &&
      settings.sideButtonAction === "eraser-hold" &&
      settings.sideButtonHoverErase &&
      isPenSideButtonRaw(e);

    if (stylus && e.pressure === 0 && e.pointerType !== "eraser" && !allowHoverErase) {
      if (tool !== "text" || this.stylusLatch.held) {
        this.armPenHoverPalmRejection(settings);
      }
      if (isPenSideButtonRaw(e) && !this.isClickingPluginUi(e.target)) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }

    // Palm rejection: ignore finger touches while an S Pen stroke/erase is underway
    if (e.pointerType === "touch" && this.activePointerIsStylus && this.activePointerId !== null) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    // If stylus was already active (e.g. air-hover erase transitioning to glass contact with
    // a new pointerId), cleanly hand off without resetting StylusButtonLatch!
    if (this.activePointerId !== null && stylus) {
      if (e.pointerId !== this.activePointerId) {
        this.finishActivePointer(e, true, false);
      } else if (this.activeMode === "erase" && tool === "eraser") {
        e.preventDefault();
        e.stopPropagation();
        this.sweepEraseClient(e.clientX, e.clientY, settings);
        return;
      }
    }

    if (!this.shouldInterceptPointer(e, tool, settings)) {
      // Only allow tapping unselected overlay images in Text or Lasso mode; in Pen/Eraser/etc.
      // modes keep finger taps strictly scroll-only with zero Markdown or image interference!
      if (
        (tool === "text" || tool === "lasso") &&
        !this.isClickingPluginUi(e.target)
      ) {
        const provider = this.getActiveProvider();
        const tapPt = this.clientToContentPt(e.clientX, e.clientY);
        if (provider && tapPt) {
          const hitOv = this.hitTestOverlayImageAt(tapPt, provider);
          if (hitOv && !this.selectedIds.has(hitOv.id)) {
            this.overlayTapCandidate = {
              id: hitOv.id,
              pointerId: e.pointerId,
              startX: e.clientX,
              startY: e.clientY,
              moved: false,
            };
          }
        }
      }
      if (tool === "text") {
        window.setTimeout(() => this.syncChromeVisibility(), 30);
      }
      return;
    }

    const pt = this.clientToContentPt(e.clientX, e.clientY);
    if (!pt) return;

    e.preventDefault();
    e.stopPropagation();

    this.activePointerId = e.pointerId;
    this.activePointerIsStylus = stylus;
    if (stylus && this.scrollEl) {
      // Immediately halt any momentum scroll so stylus contact lands on a still page
      this.scrollEl.scrollTop = this.scrollEl.scrollTop;
    }
    this.syncStylusShield();

    if (tool === "pen" || tool === "highlighter") {
      this.clearSelection();
      this.activeMode = "draw";
      this.activeStrokeTool = tool;
      this.activeStrokePoints = [
        {
          x: pt.x,
          y: pt.y,
          p: e.pressure > 0 ? e.pressure : 0.5,
          t: performance.now(),
        },
      ];
      this.scheduleRender();
      return;
    }

    if (tool === "shape") {
      this.clearSelection();
      this.activeMode = "shape";
      this.activeShapeStart = pt;
      this.activeShapeEnd = pt;
      this.scheduleRender();
      return;
    }

    if (tool === "eraser") {
      this.clearSelection();
      this.activeMode = "erase";
      this.erasePushedHistory = false;
      this.sweepEraseClient(e.clientX, e.clientY, settings);
      return;
    }

    if (tool === "laser") {
      this.activeMode = "laser";
      this.pushLaserPoint(pt);
      return;
    }

    if (tool === "lasso") {
      const provider = this.getActiveProvider();
      if (!provider) return;

      // 1. Check if grabbing an active selection box handle or interior
      const selBounds = this.computeSelectionBounds(this.doc, provider);
      if (selBounds && this.selectedIds.size > 0) {
        const hit = getSelectionHandleAt(selBounds, pt, 18);
        if (hit === "move") {
          this.activeMode = "lasso-move";
          this.lassoDragStart = pt;
          this.lassoLastPt = pt;
          this.lassoMoved = false;
          this.history.push(this.doc, "Move selection");
          return;
        }
        if (hit) {
          this.activeMode = "lasso-resize";
          this.lassoResizeCorner = hit;
          this.lassoResizeStartBounds = { ...selBounds };
          this.lassoDragStart = pt;
          this.history.push(this.doc, "Resize selection");
          return;
        }
      }

      // 2. Check 1-tap hit on an overlay image or inline image (XNotes MD Phase 5!)
      const tappedOverlay = this.hitTestOverlayImageAt(pt, provider);
      if (tappedOverlay) {
        this.selectSingleOverlayImage(tappedOverlay.id);
        this.activeMode = "lasso-move";
        this.lassoDragStart = pt;
        this.lassoLastPt = pt;
        this.lassoMoved = false;
        this.history.push(this.doc, "Move image");
        return;
      }

      // 3. Begin freehand Lasso loop
      this.clearSelection();
      this.activeMode = "lasso-draw";
      this.lassoPolygon = [pt];
      this.scheduleRender();
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    if (this.destroyed || !this.doc) return;
    const settings = this.bridge.getSettings();
    const stylus = isStylusEvent(e);

    // 1. Samsung One UI 211/213/212 blackout recovery:
    // If One UI swallowed a button-held drag and fired `contextmenu` on lift, the very first
    // `pointermove` after lift arrives here with the lift XY -> sweep-erase the full line!
    if (this.blackoutEraseStart && stylus) {
      const start = this.blackoutEraseStart;
      this.blackoutEraseStart = null;
      if (
        performance.now() - start.t < 2500 &&
        this.isPointInContentHost(e.clientX, e.clientY, e.target)
      ) {
        this.eraseClientSegment(start.x, start.y, e.clientX, e.clientY, settings);
        if (this.erasePushedHistory && this.filePath) {
          this.store.setDoc(this.filePath, this.doc, true);
          this.toolbar.render();
          this.erasePushedHistory = false;
        }
        if (e.pressure === 0 && !isPenSideButtonRaw(e)) {
          this.lastSideEraseClientXY = null;
          this.fallbackErasing = false;
          if (this.activePointerId !== null) {
            this.finishActivePointer(e, false);
          } else {
            this.eraserCursor = null;
            this.scheduleRender();
          }
          this.stylusLatch.reset();
          return;
        }
      }
    }

    // Track tap vs drag on unselected overlay images
    if (
      this.overlayTapCandidate &&
      e.pointerId === this.overlayTapCandidate.pointerId
    ) {
      if (
        Math.hypot(
          e.clientX - this.overlayTapCandidate.startX,
          e.clientY - this.overlayTapCandidate.startY
        ) > 10
      ) {
        this.overlayTapCandidate.moved = true;
      }
    }

    // 2. Start erasing/drawing directly on `pointermove` when physical contact (`pressure > 0`)
    // begins without a fresh `pointerdown` (e.g. Samsung One UI air-hover -> glass contact!),
    // or during hover when `sideButtonHoverErase` is explicitly enabled!
    if (this.activePointerId === null && stylus) {
      const allowHoverErase =
        settings.sideButtonAction === "eraser-hold" &&
        settings.sideButtonHoverErase &&
        isPenSideButtonRaw(e);
      if (e.pressure > 0 || allowHoverErase) {
        const moveTool = this.effectiveToolForEvent(e, settings);
        if (
          moveTool !== "text" &&
          this.isPointInContentHost(e.clientX, e.clientY, e.target)
        ) {
          this.handlePointerDown(e);
          return;
        }
      }
      // Air hover -> raise non-selectable `<canvas>` shield BEFORE pen touches glass!
      if (e.pressure === 0) {
        const hoverTool = this.effectiveToolForEvent(e, settings);
        if (hoverTool !== "text" || this.stylusLatch.held) {
          this.armPenHoverPalmRejection(settings);
        }
      }
      return;
    }

    if (this.activePointerId === null) {
      return;
    }

    // 3. Seamless handoff across Samsung One UI 200ms split segments (new pointerId mid-drag)
    if (e.pointerId !== this.activePointerId) {
      if (stylus && (e.pressure > 0 || isPenSideButtonRaw(e))) {
        this.activePointerId = e.pointerId;
        this.activePointerIsStylus = true;
      } else {
        return;
      }
    }

    // 4. End active stylus gesture cleanly when pen lifts into idle hover (even if pointerup dropped)
    if (
      this.activePointerIsStylus &&
      e.pressure === 0 &&
      !isPenSideButtonRaw(e) &&
      !this.stylusLatch.held
    ) {
      this.finishActivePointer(e, false);
      return;
    }

    e.preventDefault();

    // 5. Mid-stroke S Pen side-button press/release switches dynamically between Draw <-> Erase!
    if (stylus) {
      const liveTool = this.effectiveToolForEvent(e, settings);
      if (this.activeMode === "draw" && liveTool === "eraser") {
        // Commit stroke if substantial, discard accidental 1-tap dot (< 3px)
        const pts = this.activeStrokePoints;
        this.activeStrokePoints = [];
        const provider = this.getActiveProvider();
        if (pts.length >= 2 && provider) {
          const span = Math.hypot(
            pts[pts.length - 1].x - pts[0].x,
            pts[pts.length - 1].y - pts[0].y
          );
          if (span >= 3) {
            this.commitDrawnStroke(pts, this.activeStrokeTool, settings, provider);
          }
        }
        this.activeMode = "erase";
        this.erasePushedHistory = false;
        this.lastSideEraseClientXY = null;
      } else if (
        this.activeMode === "erase" &&
        liveTool !== "eraser" &&
        e.pressure > 0
      ) {
        if (this.erasePushedHistory && this.filePath) {
          this.store.setDoc(this.filePath, this.doc, true);
          this.toolbar.render();
        }
        this.erasePushedHistory = false;
        this.lastSideEraseClientXY = null;
        this.eraserCursor = null;
        if (liveTool === "pen" || liveTool === "highlighter") {
          const startPt = this.clientToContentPt(e.clientX, e.clientY);
          if (startPt) {
            this.activeMode = "draw";
            this.activeStrokeTool = liveTool;
            this.activeStrokePoints = [
              {
                x: startPt.x,
                y: startPt.y,
                p: e.pressure > 0 ? e.pressure : 0.5,
                t: performance.now(),
              },
            ];
            this.scheduleRender();
            return;
          }
        }
      }
    }

    const events = extractCoalescedEvents(e);

    if (this.activeMode === "draw") {
      for (const ev of events) {
        const pt = this.clientToContentPt(ev.clientX, ev.clientY);
        if (!pt) continue;
        let finalY = pt.y;
        if (
          this.activeStrokeTool === "highlighter" &&
          settings.highlighterStraightSnap &&
          this.activeStrokePoints.length > 0
        ) {
          finalY = this.activeStrokePoints[0].y;
        }
        this.activeStrokePoints.push({
          x: pt.x,
          y: finalY,
          p: ev.pressure > 0 ? ev.pressure : 0.5,
          t: performance.now(),
        });
      }
      const vp = this.computeViewportTransform();
      if (vp) this.renderLiveLayer(vp, settings);
      return;
    }

    if (this.activeMode === "erase") {
      for (const ev of events) {
        this.sweepEraseClient(ev.clientX, ev.clientY, settings);
      }
      return;
    }

    const pt = this.clientToContentPt(e.clientX, e.clientY);
    if (!pt) return;

    if (this.activeMode === "shape") {
      this.activeShapeEnd = pt;
      const vp = this.computeViewportTransform();
      if (vp) this.renderLiveLayer(vp, settings);
      return;
    }

    if (this.activeMode === "laser") {
      this.pushLaserPoint(pt);
      return;
    }

    if (this.activeMode === "lasso-draw") {
      const last = this.lassoPolygon[this.lassoPolygon.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 4) {
        this.lassoPolygon.push(pt);
      }
      const vp = this.computeViewportTransform();
      if (vp) this.renderLiveLayer(vp, settings);
      return;
    }

    if (this.activeMode === "lasso-move" && this.lassoLastPt) {
      const dx = pt.x - this.lassoLastPt.x;
      const dy = pt.y - this.lassoLastPt.y;
      if (Math.abs(dx) > 0.1 || Math.abs(dy) > 0.1) {
        this.lassoMoved = true;
        this.translateSelectedItems(dx, dy);
        this.lassoLastPt = pt;
        this.scheduleRender();
      }
      return;
    }

    if (
      this.activeMode === "lasso-resize" &&
      this.lassoResizeStartBounds &&
      this.lassoResizeCorner &&
      this.lassoDragStart
    ) {
      this.resizeSelectedItemsInteractive(pt);
      this.scheduleRender();
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    if (this.destroyed) return;

    if (
      this.overlayTapCandidate &&
      e.pointerId === this.overlayTapCandidate.pointerId
    ) {
      const cand = this.overlayTapCandidate;
      this.overlayTapCandidate = null;
      if (
        !cand.moved &&
        e.type === "pointerup" &&
        Math.hypot(e.clientX - cand.startX, e.clientY - cand.startY) <= 10
      ) {
        this.selectSingleOverlayImage(cand.id);
      }
    }

    if (this.activePointerId === null || e.pointerId !== this.activePointerId) {
      if (this.fallbackErasing && !this.stylusLatch.held) {
        this.commitFallbackEraseIfNeeded();
      }
      return;
    }

    // If Samsung One UI cancelled an active stylus erase (e.g. proprietary 211/213/212 handoff),
    // save the start XY so the next pointermove sweeps the erased path instead of freezing!
    if (
      e.type === "pointercancel" &&
      this.activePointerIsStylus &&
      this.activeMode === "erase"
    ) {
      const now = performance.now();
      if (this.lastSideEraseClientXY) {
        this.blackoutEraseStart = {
          x: this.lastSideEraseClientXY.x,
          y: this.lastSideEraseClientXY.y,
          t: now,
        };
      } else if (this.hasPenXY) {
        this.blackoutEraseStart = {
          x: this.lastPenClientX,
          y: this.lastPenClientY,
          t: now,
        };
      }
    }

    const stillHoverBtn =
      isStylusEvent(e) && (e.buttons & STYLUS_BTN_MASK) !== 0;
    this.finishActivePointer(e, stillHoverBtn);
  }

  private finishActivePointer(
    _e: PointerEvent,
    keepHoverBtn: boolean,
    notifyLatchEndContact = true
  ): void {
    const settings = this.bridge.getSettings();
    const mode = this.activeMode;
    const wasStylus = this.activePointerIsStylus;
    this.activePointerId = null;
    this.activePointerIsStylus = false;
    this.activeMode = null;
    this.lastSideEraseClientXY = null;
    this.fallbackErasing = false;
    this.syncStylusShield();

    if (wasStylus && notifyLatchEndContact) {
      this.stylusLatch.endContact(keepHoverBtn);
    }

    if (!this.doc) return;
    const provider = this.getActiveProvider();

    if (mode === "draw") {
      const pts = this.activeStrokePoints;
      this.activeStrokePoints = [];
      if (pts.length > 0 && provider) {
        this.commitDrawnStroke(pts, this.activeStrokeTool, settings, provider);
      }
      this.scheduleRender();
      return;
    }

    if (mode === "shape") {
      const start = this.activeShapeStart;
      const end = this.activeShapeEnd;
      this.activeShapeStart = null;
      this.activeShapeEnd = null;
      if (start && end && provider && Math.hypot(end.x - start.x, end.y - start.y) >= 4) {
        this.commitDrawnShape(start, end, settings, provider);
      }
      this.scheduleRender();
      return;
    }

    if (mode === "erase") {
      if (!keepHoverBtn && !this.stylusLatch.held) {
        this.eraserCursor = null;
      }
      if (this.erasePushedHistory && this.filePath) {
        this.store.setDoc(this.filePath, this.doc, true);
        this.toolbar.render();
      }
      this.erasePushedHistory = false;
      this.scheduleRender();
      return;
    }

    if (mode === "lasso-draw") {
      const poly = this.lassoPolygon;
      this.lassoPolygon = [];
      if (provider) {
        this.finalizeLassoSelection(poly, provider);
      }
      this.scheduleRender();
      return;
    }

    if (mode === "lasso-move") {
      if (this.lassoMoved && provider) {
        this.rebindSelectedItemsAfterMove(provider);
        if (this.filePath) this.store.setDoc(this.filePath, this.doc, true);
        this.toolbar.render();
      }
      this.lassoDragStart = null;
      this.lassoLastPt = null;
      this.lassoMoved = false;
      this.scheduleRender();
      return;
    }

    if (mode === "lasso-resize") {
      this.lassoResizeStartBounds = null;
      this.lassoResizeCorner = null;
      this.lassoDragStart = null;
      if (this.filePath) this.store.setDoc(this.filePath, this.doc, true);
      this.toolbar.render();
      this.scheduleRender();
    }
  }

  /** Sweeps eraser along client coordinates (interpolating every ~6px so fast moves & One UI blackouts never skip strokes). */
  private sweepEraseClient(
    clientX: number,
    clientY: number,
    settings: XNotesSettings
  ): void {
    const now = performance.now();
    if (this.lastSideEraseClientXY && now - this.lastSideEraseClientXY.t < 400) {
      this.eraseClientSegment(
        this.lastSideEraseClientXY.x,
        this.lastSideEraseClientXY.y,
        clientX,
        clientY,
        settings
      );
    } else {
      const pt = this.clientToContentPt(clientX, clientY);
      if (pt) {
        this.eraserCursor = { x: pt.x, y: pt.y, r: settings.eraserRadiusPx };
        this.performEraseAt(pt, settings);
      }
    }
    this.lastSideEraseClientXY = { x: clientX, y: clientY, t: now };
    const endPt = this.clientToContentPt(clientX, clientY);
    if (endPt) {
      this.eraserCursor = { x: endPt.x, y: endPt.y, r: settings.eraserRadiusPx };
    }
    this.scheduleRender();
  }

  private eraseClientSegment(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    settings: XNotesSettings
  ): void {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.min(100, Math.max(1, Math.ceil(dist / 6)));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const sx = x0 + (x1 - x0) * t;
      const sy = y0 + (y1 - y0) * t;
      const pt = this.clientToContentPt(sx, sy);
      if (pt) this.performEraseAt(pt, settings);
    }
  }

  // =========================================================================
  // STROKE, SHAPE, ERASER, LASSO & LASER OPERATIONS
  // =========================================================================

  private commitDrawnStroke(
    rawPoints: RawStrokePoint[],
    tool: "pen" | "highlighter",
    settings: XNotesSettings,
    provider: AnchorLayoutProvider
  ): void {
    if (!this.doc || !this.filePath) return;
    const norm = normalizeStrokePoints(rawPoints, 1.2);
    if (norm.points.length === 0) return;

    this.history.push(this.doc, tool === "highlighter" ? "Highlight" : "Pen stroke");

    const nowMs = Date.now();
    const anchor = computeAnchorForItem({
      itemType: "stroke",
      origin: norm.origin,
      bounds: norm.bounds,
      doc: this.doc,
      provider,
      autoAnchor: settings.anchorAnnotationsToText,
      isMove: false,
      tracker: this.clusterTracker,
      nowMs,
      clusterTimeMs: settings.clusterTimeMs,
      clusterDistPx: settings.clusterDistPx,
    });

    const stroke: StrokeItem = {
      id: generateId("st"),
      type: "stroke",
      tool,
      color: tool === "highlighter" ? settings.highlighterColor : settings.penColor,
      width: tool === "highlighter" ? settings.highlighterWidth : settings.penWidth,
      opacity: tool === "highlighter" ? settings.highlighterOpacity : 1,
      pressureEnabled: tool === "pen" && settings.pressureSensitivity,
      points: norm.points,
      localWidth: norm.localWidth,
      localHeight: norm.localHeight,
      anchor,
      createdAt: nowMs,
    };

    this.doc.strokes.push(stroke);
    this.clusterTracker.lastTimeMs = nowMs;
    this.clusterTracker.lastBounds = norm.bounds;
    this.clusterTracker.lastAnchor = anchor;

    this.store.setDoc(this.filePath, this.doc, true);
    this.toolbar.render();
  }

  private commitDrawnShape(
    start: Pt,
    end: Pt,
    settings: XNotesSettings,
    provider: AnchorLayoutProvider
  ): void {
    if (!this.doc || !this.filePath) return;
    const preview = buildShapePreview(
      settings.activeShape,
      start,
      end,
      settings.shapeColor,
      settings.shapeFillColor,
      settings.shapeWidth,
      settings.shapeDashed
    );
    const bounds: Rect = {
      left: preview.origin.x,
      top: preview.origin.y,
      right: preview.origin.x + preview.localWidth,
      bottom: preview.origin.y + preview.localHeight,
    };

    this.history.push(this.doc, "Shape");

    const anchor = computeAnchorForItem({
      itemType: "shape",
      origin: preview.origin,
      bounds,
      doc: this.doc,
      provider,
      autoAnchor: settings.anchorAnnotationsToText,
      isMove: false,
    });

    const shape: ShapeItem = {
      id: generateId("sh"),
      type: "shape",
      shape: preview.shape,
      color: preview.color,
      fillColor: preview.fillColor,
      width: preview.width,
      opacity: preview.opacity,
      dashed: preview.dashed,
      x1: preview.x1,
      y1: preview.y1,
      x2: preview.x2,
      y2: preview.y2,
      localWidth: preview.localWidth,
      localHeight: preview.localHeight,
      rotation: 0,
      anchor,
      createdAt: Date.now(),
    };

    this.doc.shapes.push(shape);
    this.store.setDoc(this.filePath, this.doc, true);
    this.toolbar.render();
  }

  private performEraseAt(pt: Pt, settings: XNotesSettings): void {
    if (!this.doc) return;
    const provider = this.getActiveProvider();
    if (!provider) return;
    const r = settings.eraserRadiusPx;
    let mutated = false;

    if (settings.eraserMode === "stroke") {
      const keepStrokes: StrokeItem[] = [];
      for (const s of this.doc.strokes) {
        const origin = resolveItemOrigin(s, provider, this.doc);
        if (hitTestStroke(s, origin, pt.x, pt.y, r)) {
          if (!this.erasePushedHistory) {
            this.history.push(this.doc, "Erase");
            this.erasePushedHistory = true;
          }
          mutated = true;
        } else {
          keepStrokes.push(s);
        }
      }
      if (mutated) this.doc.strokes = keepStrokes;
    } else {
      const nextStrokes: StrokeItem[] = [];
      for (const s of this.doc.strokes) {
        const origin = resolveItemOrigin(s, provider, this.doc);
        const res = eraseStrokeByPoints(s, origin, pt.x, pt.y, r);
        if (res.hit) {
          if (!this.erasePushedHistory) {
            this.history.push(this.doc, "Point erase");
            this.erasePushedHistory = true;
          }
          mutated = true;
          nextStrokes.push(...res.remaining);
        } else {
          nextStrokes.push(s);
        }
      }
      if (mutated) this.doc.strokes = nextStrokes;
    }

    // Also erase shapes touched by eraser
    const keepShapes: ShapeItem[] = [];
    let shapeMutated = false;
    for (const sh of this.doc.shapes) {
      const origin = resolveItemOrigin(sh, provider, this.doc);
      if (hitTestShape(sh, origin, pt.x, pt.y, r)) {
        if (!this.erasePushedHistory) {
          this.history.push(this.doc, "Erase shape");
          this.erasePushedHistory = true;
        }
        shapeMutated = true;
      } else {
        keepShapes.push(sh);
      }
    }
    if (shapeMutated) this.doc.shapes = keepShapes;
  }

  private pushLaserPoint(pt: Pt): void {
    this.laserTrail.push({ x: pt.x, y: pt.y, alpha: 1, ts: performance.now() });
    if (this.laserTrail.length > 40) this.laserTrail.shift();
    if (!this.laserRaf) {
      const tick = () => {
        if (this.destroyed) return;
        const now = performance.now();
        this.laserTrail = this.laserTrail
          .map((p) => ({ ...p, alpha: Math.max(0, 1 - (now - p.ts) / 650) }))
          .filter((p) => p.alpha > 0.02);
        const vp = this.computeViewportTransform();
        if (vp) this.renderLiveLayer(vp, this.bridge.getSettings());
        if (this.laserTrail.length > 0) {
          this.laserRaf = window.requestAnimationFrame(tick);
        } else {
          this.laserRaf = 0;
        }
      };
      this.laserRaf = window.requestAnimationFrame(tick);
    }
  }

  private finalizeLassoSelection(
    polygon: Pt[],
    provider: AnchorLayoutProvider
  ): void {
    if (!this.doc) return;
    this.selectedIds.clear();
    this.selectedInlineBlockId = null;

    // Single tap (< 14px span): tap-select nearest stroke, shape, or image!
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const p of polygon) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    if (polygon.length < 3 || Math.hypot(maxX - minX, maxY - minY) < 14) {
      const tap = polygon[0];
      if (!tap) return;
      // Check overlay images first, then inline images, then shapes, then strokes
      const ov = this.hitTestOverlayImageAt(tap, provider);
      if (ov) {
        this.selectedIds.add(ov.id);
        return;
      }
      for (const m of provider.getAllInlineBlockMetrics()) {
        if (
          m.type === "inline-image" &&
          m.imageRect &&
          tap.x >= m.imageRect.left &&
          tap.x <= m.imageRect.right &&
          tap.y >= m.imageRect.top &&
          tap.y <= m.imageRect.bottom
        ) {
          this.selectSingleInlineBlock(m.blockId);
          return;
        }
      }
      for (let i = this.doc.shapes.length - 1; i >= 0; i--) {
        const sh = this.doc.shapes[i];
        const o = resolveItemOrigin(sh, provider, this.doc);
        if (hitTestShape(sh, o, tap.x, tap.y, 12)) {
          this.selectedIds.add(sh.id);
          return;
        }
      }
      for (let i = this.doc.strokes.length - 1; i >= 0; i--) {
        const s = this.doc.strokes[i];
        const o = resolveItemOrigin(s, provider, this.doc);
        if (hitTestStroke(s, o, tap.x, tap.y, 12)) {
          this.selectedIds.add(s.id);
          return;
        }
      }
      return;
    }

    // Polygon lasso selection
    for (const s of this.doc.strokes) {
      const o = resolveItemOrigin(s, provider, this.doc);
      if (isStrokeInsideLasso(s, o, polygon)) this.selectedIds.add(s.id);
    }
    for (const sh of this.doc.shapes) {
      const b = resolveItemBounds(sh, provider, this.doc);
      if (isRectInsideLasso(b, polygon)) this.selectedIds.add(sh.id);
    }
    for (const img of this.doc.overlayImages) {
      const b = resolveItemBounds(img, provider, this.doc);
      if (isRectInsideLasso(b, polygon)) this.selectedIds.add(img.id);
    }
  }

  private hitTestOverlayImageAt(
    pt: Pt,
    provider: AnchorLayoutProvider
  ): OverlayImageItem | null {
    if (!this.doc) return null;
    for (let i = this.doc.overlayImages.length - 1; i >= 0; i--) {
      const img = this.doc.overlayImages[i];
      if (img.locked) continue;
      const b = resolveItemBounds(img, provider, this.doc);
      if (
        pt.x >= b.left &&
        pt.x <= b.right &&
        pt.y >= b.top &&
        pt.y <= b.bottom
      ) {
        return img;
      }
    }
    return null;
  }

  private getSelectedCanvasItems(): CanvasAnnotationItem[] {
    if (!this.doc || this.selectedIds.size === 0) return [];
    const out: CanvasAnnotationItem[] = [];
    for (const s of this.doc.strokes) {
      if (this.selectedIds.has(s.id)) out.push(s);
    }
    for (const sh of this.doc.shapes) {
      if (this.selectedIds.has(sh.id)) out.push(sh);
    }
    for (const img of this.doc.overlayImages) {
      if (this.selectedIds.has(img.id)) out.push(img);
    }
    return out;
  }

  private computeSelectionBounds(
    doc: NoteAnnotationDoc,
    provider: AnchorLayoutProvider
  ): Rect | null {
    const items = this.getSelectedCanvasItems();
    if (items.length === 0) return null;
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity;
    for (const item of items) {
      const b = resolveItemBounds(item, provider, doc);
      if (b.left < left) left = b.left;
      if (b.top < top) top = b.top;
      if (b.right > right) right = b.right;
      if (b.bottom > bottom) bottom = b.bottom;
    }
    if (!Number.isFinite(left)) return null;
    return { left, top, right, bottom };
  }

  private translateSelectedItems(dx: number, dy: number): void {
    for (const item of this.getSelectedCanvasItems()) {
      item.anchor.offsetX += dx;
      item.anchor.offsetY += dy;
      item.anchor.fallbackX += dx;
      item.anchor.fallbackY += dy;
    }
  }

  private resizeSelectedItemsInteractive(pt: Pt): void {
    if (!this.doc || !this.lassoResizeStartBounds || !this.lassoResizeCorner) {
      return;
    }
    const provider = this.getActiveProvider();
    if (!provider) return;
    const curBounds = this.computeSelectionBounds(this.doc, provider);
    if (!curBounds) return;

    const curW = Math.max(12, curBounds.right - curBounds.left);
    const curH = Math.max(12, curBounds.bottom - curBounds.top);
    const corner = this.lassoResizeCorner;

    let anchorX = curBounds.left;
    let anchorY = curBounds.top;
    let targetW = curW;
    let targetH = curH;

    if (corner === "se") {
      targetW = Math.max(20, pt.x - curBounds.left);
      targetH = Math.max(20, pt.y - curBounds.top);
    } else if (corner === "ne") {
      anchorY = curBounds.bottom;
      targetW = Math.max(20, pt.x - curBounds.left);
      targetH = Math.max(20, curBounds.bottom - pt.y);
    } else if (corner === "sw") {
      anchorX = curBounds.right;
      targetW = Math.max(20, curBounds.right - pt.x);
      targetH = Math.max(20, pt.y - curBounds.top);
    } else if (corner === "nw") {
      anchorX = curBounds.right;
      anchorY = curBounds.bottom;
      targetW = Math.max(20, curBounds.right - pt.x);
      targetH = Math.max(20, curBounds.bottom - pt.y);
    }

    // Uniform proportional scaling keeps handwriting & images crisp
    const scale = Math.max(0.5, Math.min(2.0, (targetW / curW + targetH / curH) / 2));
    if (Math.abs(scale - 1) < 0.005) return;

    for (const item of this.getSelectedCanvasItems()) {
      const o = resolveItemOrigin(item, provider, this.doc);
      const newOx = anchorX + (o.x - anchorX) * scale;
      const newOy = anchorY + (o.y - anchorY) * scale;
      item.anchor.offsetX += newOx - o.x;
      item.anchor.offsetY += newOy - o.y;
      item.anchor.fallbackX = newOx;
      item.anchor.fallbackY = newOy;

      if (item.type === "stroke") {
        scaleStrokeLocal(item, scale, scale);
      } else if (item.type === "shape") {
        scaleShapeLocal(item, scale, scale);
      } else {
        item.widthPx = Math.max(36, Math.round(item.widthPx * scale));
        item.heightPx = Math.max(28, Math.round(item.heightPx * scale));
      }
    }
  }

  private rebindSelectedItemsAfterMove(provider: AnchorLayoutProvider): void {
    if (!this.doc) return;
    const items = this.getSelectedCanvasItems();
    if (items.length === 0) return;

    const autoAnchor = this.bridge.getSettings().anchorAnnotationsToText;
    let sharedAnchor: FlowAnchor | null = null;
    let sharedRef: Pt | null = null;

    for (const item of items) {
      const origin = resolveItemOrigin(item, provider, this.doc);
      const bounds = resolveItemBounds(item, provider, this.doc);
      const wasPinned = item.anchor.kind !== "fixed";
      const nextAnchor = computeAnchorForItem({
        itemType: item.type,
        origin,
        bounds,
        doc: this.doc,
        provider,
        autoAnchor: autoAnchor || wasPinned,
        isMove: true,
        forcePin: wasPinned,
        sharedAnchor: items.length > 1 ? sharedAnchor : null,
        sharedRef: items.length > 1 ? sharedRef : null,
      });
      item.anchor = nextAnchor;
      if (!sharedAnchor) {
        sharedAnchor = nextAnchor;
        sharedRef = resolveAnchorRefPoint(nextAnchor, provider, this.doc);
      }
    }
  }

  private syncSelectionBar(
    doc: NoteAnnotationDoc,
    provider: AnchorLayoutProvider,
    vp: RenderViewportTransform,
    selBounds: Rect | null
  ): void {
    if (this.selectedInlineBlockId) {
      const blk = doc.inlineBlocks.find(
        (b) => b.id === this.selectedInlineBlockId
      );
      const m = blk ? provider.getInlineBlockMetric(blk.id) : null;
      if (blk && blk.type === "inline-image" && m) {
        const box = m.imageRect ?? m.rect;
        const viewRect = this.view.contentEl.getBoundingClientRect();
        const scrollRect = (this.scrollEl ?? this.view.contentEl).getBoundingClientRect();
        const screenX =
          scrollRect.left - viewRect.left + vp.offsetX + box.left;
        const screenY =
          scrollRect.top - viewRect.top + vp.offsetY + box.top - 46;
        this.toolbar.updateSelectionBar({
          visible: true,
          screenX,
          screenY,
          count: 1,
          isPinned: true,
          hasStrokesOrShapes: false,
          singleImageMode: "inline",
          singleImageAlign: blk.align ?? "center",
        });
        return;
      }
    }

    const items = this.getSelectedCanvasItems();
    if (items.length === 0 || !selBounds) {
      this.toolbar.updateSelectionBar({
        visible: false,
        screenX: 0,
        screenY: 0,
        count: 0,
        isPinned: false,
        hasStrokesOrShapes: false,
        singleImageMode: null,
        singleImageAlign: null,
      });
      return;
    }

    const viewRect = this.view.contentEl.getBoundingClientRect();
    const scrollRect = (this.scrollEl ?? this.view.contentEl).getBoundingClientRect();
    const screenX = scrollRect.left - viewRect.left + vp.offsetX + selBounds.left;
    const screenY =
      scrollRect.top - viewRect.top + vp.offsetY + selBounds.top - 48;

    const isPinned = items.some((it) => it.anchor.kind !== "fixed");
    const hasStrokesOrShapes = items.some(
      (it) => it.type === "stroke" || it.type === "shape"
    );
    const singleOverlay =
      items.length === 1 && items[0].type === "overlay-image" ? items[0] : null;

    this.toolbar.updateSelectionBar({
      visible: true,
      screenX,
      screenY,
      count: items.length,
      isPinned,
      hasStrokesOrShapes,
      singleImageMode: singleOverlay ? "overlay" : null,
      singleImageAlign: null,
    });
  }

  private clearSelection(): void {
    const hadInline = this.selectedInlineBlockId !== null;
    this.selectedIds.clear();
    this.selectedInlineBlockId = null;
    if (hadInline) {
      this.pushInlineBlocksToCM6();
      this.refreshReadingViewBlocks();
    }
    this.scheduleRender();
  }

  private selectSingleOverlayImage(id: string): void {
    this.selectedInlineBlockId = null;
    this.selectedIds.clear();
    this.selectedIds.add(id);
    this.pushInlineBlocksToCM6();
    this.refreshReadingViewBlocks();
    this.scheduleRender();
  }

  private selectSingleInlineBlock(id: string): void {
    this.selectedIds.clear();
    this.selectedInlineBlockId = id;
    this.pushInlineBlocksToCM6();
    this.refreshReadingViewBlocks();
    this.scheduleRender();
  }

  // =========================================================================
  // SELECTION ACTIONS (Pin/Unpin, Recolor, Duplicate, Convert Image Mode, Crop, Delete)
  // =========================================================================

  private toggleSelectionPin(): void {
    if (!this.doc || !this.filePath) return;
    const provider = this.getActiveProvider();
    if (!provider) return;
    const items = this.getSelectedCanvasItems();
    if (items.length === 0) return;

    this.history.push(this.doc, "Toggle pin");
    const anyPinned = items.some((it) => it.anchor.kind !== "fixed");

    for (const item of items) {
      const origin = resolveItemOrigin(item, provider, this.doc);
      if (anyPinned) {
        item.anchor = {
          ...item.anchor,
          kind: "fixed",
          offsetX: origin.x,
          offsetY: origin.y,
          fallbackX: origin.x,
          fallbackY: origin.y,
        };
      } else {
        const bounds = resolveItemBounds(item, provider, this.doc);
        item.anchor = computeAnchorForItem({
          itemType: item.type,
          origin,
          bounds,
          doc: this.doc,
          provider,
          autoAnchor: true,
          isMove: false,
          forcePin: true,
        });
      }
    }

    this.store.setDoc(this.filePath, this.doc, true);
    new Notice(anyPinned ? "Unpinned from text (fixed position)." : "Pinned to text (flow-anchored).");
    this.scheduleRender();
  }

  private recolorSelection(color: string): void {
    if (!this.doc || !this.filePath) return;
    const items = this.getSelectedCanvasItems().filter(
      (i) => i.type === "stroke" || i.type === "shape"
    );
    if (items.length === 0) return;

    this.history.push(this.doc, "Recolor");
    for (const item of items) {
      if (item.type === "stroke" || item.type === "shape") {
        item.color = color;
      }
    }
    this.store.setDoc(this.filePath, this.doc, true);
    this.scheduleRender();
  }

  private duplicateSelection(): void {
    if (!this.doc || !this.filePath) return;
    if (this.selectedInlineBlockId) {
      const blk = this.doc.inlineBlocks.find(
        (b) => b.id === this.selectedInlineBlockId
      );
      if (!blk) return;
      this.history.push(this.doc, "Duplicate image");
      const copy: InlineBlockItem = JSON.parse(JSON.stringify(blk));
      copy.id = generateId("blk");
      copy.anchor.clusterId = copy.id;
      copy.createdAt = Date.now();
      this.doc.inlineBlocks.push(copy);
      this.selectedInlineBlockId = copy.id;
      this.store.setDoc(this.filePath, this.doc, true);
      this.pushInlineBlocksToCM6();
      this.refreshReadingViewBlocks();
      return;
    }

    const items = this.getSelectedCanvasItems();
    if (items.length === 0) return;

    this.history.push(this.doc, "Duplicate");
    const newSel = new Set<string>();
    for (const item of items) {
      const copy = JSON.parse(JSON.stringify(item)) as CanvasAnnotationItem;
      copy.id = generateId(copy.type === "stroke" ? "st" : copy.type === "shape" ? "sh" : "img");
      copy.anchor.offsetX += 18;
      copy.anchor.offsetY += 18;
      copy.anchor.fallbackX += 18;
      copy.anchor.fallbackY += 18;
      copy.createdAt = Date.now();
      if (copy.type === "stroke") this.doc.strokes.push(copy);
      else if (copy.type === "shape") this.doc.shapes.push(copy);
      else this.doc.overlayImages.push(copy);
      newSel.add(copy.id);
    }
    this.selectedIds = newSel;
    this.store.setDoc(this.filePath, this.doc, true);
    this.scheduleRender();
  }

  private toggleSelectedImagePlacementMode(): void {
    if (!this.doc || !this.filePath) return;
    const provider = this.getActiveProvider();
    if (!provider) return;

    // Inline Push-Text Image -> Overlay Image
    if (this.selectedInlineBlockId) {
      const idx = this.doc.inlineBlocks.findIndex(
        (b) => b.id === this.selectedInlineBlockId && b.type === "inline-image"
      );
      if (idx === -1) return;
      const blk = this.doc.inlineBlocks[idx];
      const metric = provider.getInlineBlockMetric(blk.id);
      const box = metric?.imageRect ?? metric?.rect;
      const line =
        provider.getLineMetricByPos(blk.anchor.paraStartPos) ??
        provider.getLineMetricByNumber(blk.anchor.lineNumber);

      this.history.push(this.doc, "Convert to overlay image");
      this.doc.inlineBlocks.splice(idx, 1);

      const ox = box ? box.left : 20;
      const oy = box ? box.top : (line?.bottom ?? 20);
      const newImg: OverlayImageItem = {
        id: generateId("ovimg"),
        type: "overlay-image",
        imagePath: blk.imagePath ?? "",
        widthPx: blk.widthPx ?? 360,
        heightPx: blk.heightPx,
        naturalWidth: blk.naturalWidth ?? 400,
        naturalHeight: blk.naturalHeight ?? 300,
        rotation: 0,
        opacity: 1,
        crop: blk.crop ? { ...blk.crop } : null,
        locked: false,
        anchor: {
          ...blk.anchor,
          kind: "para",
          offsetX: ox,
          offsetY: line ? oy - line.top : 0,
          clusterId: generateId("cl"),
          fallbackX: ox,
          fallbackY: oy,
        },
        createdAt: Date.now(),
      };
      this.doc.overlayImages.push(newImg);

      // Carry overlay strokes that were anchored to the inline image along with it!
      for (const s of this.doc.strokes) {
        if (s.anchor.kind === "inline-block" && s.anchor.clusterId === blk.id) {
          s.anchor = {
            ...newImg.anchor,
            offsetX: newImg.anchor.offsetX + s.anchor.offsetX,
            offsetY: newImg.anchor.offsetY + s.anchor.offsetY,
          };
        }
      }

      this.selectedInlineBlockId = null;
      this.selectedIds.clear();
      this.selectedIds.add(newImg.id);
      this.store.setDoc(this.filePath, this.doc, true);
      this.pushInlineBlocksToCM6();
      this.refreshReadingViewBlocks();
      this.scheduleRender();
      new Notice("Converted to Overlay (floating) image.");
      return;
    }

    // Overlay Image -> Inline Push-Text Image
    const items = this.getSelectedCanvasItems();
    if (items.length !== 1 || items[0].type !== "overlay-image") return;
    const ov = items[0];
    const ovIdx = this.doc.overlayImages.findIndex((i) => i.id === ov.id);
    if (ovIdx === -1) return;

    this.history.push(this.doc, "Convert to push-text image");
    this.doc.overlayImages.splice(ovIdx, 1);

    const newId = generateId("blk");
    const lineMetric =
      provider.getLineMetricByPos(ov.anchor.paraStartPos) ??
      provider.getLineMetricByNumber(ov.anchor.lineNumber) ??
      provider.getVisibleLineMetrics()[0];
    const anchor = createInlineBlockAnchor(
      newId,
      lineMetric?.lineNumber ?? 1,
      lineMetric?.from ?? 0,
      lineMetric?.text ?? ""
    );

    const blk: InlineBlockItem = {
      id: newId,
      type: "inline-image",
      anchor,
      heightPx: ov.heightPx,
      widthPx: ov.widthPx,
      naturalWidth: ov.naturalWidth,
      naturalHeight: ov.naturalHeight,
      align: "center",
      imagePath: ov.imagePath,
      crop: ov.crop ? { ...ov.crop } : null,
      createdAt: Date.now(),
    };
    this.doc.inlineBlocks.push(blk);

    // Carry strokes that shared the overlay image's clusterId!
    for (const s of this.doc.strokes) {
      if (s.anchor.clusterId === ov.anchor.clusterId) {
        s.anchor = {
          ...anchor,
          offsetX: s.anchor.offsetX - ov.anchor.offsetX,
          offsetY: s.anchor.offsetY - ov.anchor.offsetY,
        };
      }
    }

    this.selectedIds.clear();
    this.selectedInlineBlockId = blk.id;
    this.store.setDoc(this.filePath, this.doc, true);
    this.pushInlineBlocksToCM6();
    this.refreshReadingViewBlocks();
    this.scheduleRender();
    new Notice("Converted to Push-Text (inline block) image.");
  }

  private setSelectedInlineImageAlign(align: ImageAlign): void {
    if (!this.doc || !this.filePath || !this.selectedInlineBlockId) return;
    const blk = this.doc.inlineBlocks.find(
      (b) => b.id === this.selectedInlineBlockId
    );
    if (!blk || blk.type !== "inline-image") return;
    this.history.push(this.doc, "Align image");
    blk.align = align;
    this.store.setDoc(this.filePath, this.doc, true);
    this.pushInlineBlocksToCM6();
    this.refreshReadingViewBlocks();
    this.scheduleRender();
  }

  private openCropForSelectedImage(): void {
    if (!this.doc || !this.filePath) return;

    if (this.selectedInlineBlockId) {
      const blk = this.doc.inlineBlocks.find(
        (b) => b.id === this.selectedInlineBlockId && b.type === "inline-image"
      );
      if (!blk || !blk.imagePath) return;
      const url = this.store.resolveImageUrl(blk.imagePath);
      if (!url) return;
      new ImageCropModal(this.app, url, blk.crop ?? null, (crop) => {
        if (!this.doc || !this.filePath) return;
        this.history.push(this.doc, "Crop image");
        blk.crop = crop;
        this.store.setDoc(this.filePath, this.doc, true);
        this.pushInlineBlocksToCM6();
        this.refreshReadingViewBlocks();
      }).open();
      return;
    }

    const items = this.getSelectedCanvasItems();
    if (items.length === 1 && items[0].type === "overlay-image") {
      const ov = items[0];
      const url = this.store.resolveImageUrl(ov.imagePath);
      if (!url) return;
      new ImageCropModal(this.app, url, ov.crop ?? null, (crop) => {
        if (!this.doc || !this.filePath) return;
        this.history.push(this.doc, "Crop overlay image");
        ov.crop = crop;
        this.store.setDoc(this.filePath, this.doc, true);
        this.scheduleRender();
      }).open();
    }
  }

  private deleteSelection(): void {
    if (!this.doc || !this.filePath) return;
    if (this.selectedInlineBlockId) {
      this.deleteInlineBlock(this.selectedInlineBlockId);
      return;
    }
    if (this.selectedIds.size === 0) return;

    this.history.push(this.doc, "Delete selection");
    this.doc.strokes = this.doc.strokes.filter(
      (s) => !this.selectedIds.has(s.id)
    );
    this.doc.shapes = this.doc.shapes.filter(
      (sh) => !this.selectedIds.has(sh.id)
    );
    this.doc.overlayImages = this.doc.overlayImages.filter(
      (img) => !this.selectedIds.has(img.id)
    );
    this.selectedIds.clear();
    this.store.setDoc(this.filePath, this.doc, true);
    this.toolbar.render();
    this.scheduleRender();
  }

  // =========================================================================
  // WRITING SPACES & IMAGES (PUSH-TEXT + OVERLAY)
  // =========================================================================

  insertWritingSpace(pattern?: SpacerPattern): void {
    if (!this.doc || !this.filePath) return;
    const targetLine = this.getCurrentCaretLineInfo();
    const settings = this.bridge.getSettings();
    this.history.push(this.doc, "Insert writing space");

    const id = generateId("ws");
    const anchor = createInlineBlockAnchor(
      id,
      targetLine.lineNumber,
      targetLine.from,
      targetLine.text
    );
    this.doc.inlineBlocks.push({
      id,
      type: "writing-space",
      anchor,
      heightPx: settings.defaultSpacerHeightPx || DEFAULT_SPACER_HEIGHT_PX,
      pattern: pattern ?? settings.defaultSpacerPattern,
      bgColor: null,
      createdAt: Date.now(),
    });

    this.store.setDoc(this.filePath, this.doc, true);
    this.pushInlineBlocksToCM6();
    this.refreshReadingViewBlocks();
    this.toolbar.render();
    this.scheduleRender();
    new Notice("Inserted anchored writing space — draw inside with S Pen.");
  }

  async insertImageFromDevice(mode: "inline" | "overlay"): Promise<void> {
    if (!this.filePath) return;
    const loaded = await pickImageFromDevice(this.store, this.filePath);
    if (loaded) this.insertLoadedImage(loaded, mode);
  }

  async insertImageFromClipboard(mode: "inline" | "overlay"): Promise<void> {
    if (!this.filePath) return;
    const loaded = await pasteImageFromClipboard(this.store, this.filePath);
    if (loaded) this.insertLoadedImage(loaded, mode);
  }

  insertImageFromVault(mode: "inline" | "overlay"): void {
    new VaultImagePickerModal(this.app, this.store, (loaded) => {
      this.insertLoadedImage(loaded, mode);
    }).open();
  }

  private insertLoadedImage(
    img: LoadedVaultImage,
    mode: "inline" | "overlay"
  ): void {
    if (!this.doc || !this.filePath) return;
    const provider = this.getActiveProvider();
    const colW = provider ? provider.getContentWidth() : 640;
    const fitted = fitImageSize(
      img.naturalWidth,
      img.naturalHeight,
      Math.max(200, Math.round(colW * 0.85))
    );
    const targetLine = this.getCurrentCaretLineInfo();

    this.history.push(
      this.doc,
      mode === "inline" ? "Insert push-text image" : "Insert overlay image"
    );

    if (mode === "inline") {
      const id = generateId("imgblk");
      const anchor = createInlineBlockAnchor(
        id,
        targetLine.lineNumber,
        targetLine.from,
        targetLine.text
      );
      this.doc.inlineBlocks.push({
        id,
        type: "inline-image",
        anchor,
        imagePath: img.imagePath,
        widthPx: fitted.width,
        heightPx: fitted.height,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        align: "center",
        crop: null,
        createdAt: Date.now(),
      });
      this.selectedIds.clear();
      this.selectedInlineBlockId = id;
      this.store.setDoc(this.filePath, this.doc, true);
      this.pushInlineBlocksToCM6();
      this.refreshReadingViewBlocks();
    } else {
      const id = generateId("ovimg");
      const lineMetric = provider?.getLineMetricByNumber(targetLine.lineNumber);
      const offsetX = Math.max(0, Math.round((colW - fitted.width) / 2));
      const offsetY = lineMetric ? Math.round(lineMetric.height + 6) : 24;
      const fallbackY = (lineMetric?.top ?? 40) + offsetY;

      this.doc.overlayImages.push({
        id,
        type: "overlay-image",
        imagePath: img.imagePath,
        widthPx: fitted.width,
        heightPx: fitted.height,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        rotation: 0,
        opacity: 1,
        crop: null,
        locked: false,
        anchor: {
          kind: this.bridge.getSettings().anchorAnnotationsToText
            ? "para"
            : "fixed",
          paraStartPos: targetLine.from,
          docPos: targetLine.from,
          charOffsetInPara: 0,
          lineNumber: targetLine.lineNumber,
          horizontalAnchor: "left",
          offsetX,
          offsetY,
          clusterId: generateId("cl"),
          fallbackX: offsetX,
          fallbackY,
          fingerprint: {
            lineHash: "",
            lineText: targetLine.text.slice(0, 160),
            prefix: "",
            match: targetLine.text.slice(0, 24),
            suffix: "",
          },
        },
        createdAt: Date.now(),
      });
      // Reconcile fresh fingerprint immediately
      const rawText = this.cmView?.state.doc.toString() ?? this.view.data ?? "";
      reconcileDocAnchors(this.doc, rawText);

      this.selectedInlineBlockId = null;
      this.selectedIds.clear();
      this.selectedIds.add(id);
      this.store.setDoc(this.filePath, this.doc, true);
    }

    this.toolbar.render();
    this.scheduleRender();
  }

  private resizeInlineSpacer(
    blockId: string,
    newHeightPx: number,
    commit: boolean
  ): void {
    if (!this.doc || !this.filePath) return;
    const blk = this.doc.inlineBlocks.find((b) => b.id === blockId);
    if (!blk) return;
    if (!this.dragImageSnapshotTaken) {
      this.history.push(this.doc, "Resize writing space");
      this.dragImageSnapshotTaken = true;
    }
    blk.heightPx = newHeightPx;
    if (commit) {
      this.dragImageSnapshotTaken = false;
      this.store.setDoc(this.filePath, this.doc, true);
      this.pushInlineBlocksToCM6();
      this.refreshReadingViewBlocks();
      this.toolbar.render();
    }
    this.scheduleRender();
  }

  private resizeInlineImage(
    blockId: string,
    newW: number,
    newH: number,
    commit: boolean
  ): void {
    if (!this.doc || !this.filePath) return;
    const blk = this.doc.inlineBlocks.find((b) => b.id === blockId);
    if (!blk) return;
    if (!this.dragImageSnapshotTaken) {
      this.history.push(this.doc, "Resize image");
      this.dragImageSnapshotTaken = true;
    }
    blk.widthPx = newW;
    blk.heightPx = newH;
    if (commit) {
      this.dragImageSnapshotTaken = false;
      this.store.setDoc(this.filePath, this.doc, true);
      this.pushInlineBlocksToCM6();
      this.refreshReadingViewBlocks();
      this.toolbar.render();
    }
    this.scheduleRender();
  }

  private moveInlineImageToY(blockId: string, clientY: number): void {
    if (!this.doc || !this.filePath) return;
    const blk = this.doc.inlineBlocks.find((b) => b.id === blockId);
    const provider = this.getActiveProvider();
    if (!blk || !provider) return;

    const pt = this.clientToContentPt(0, clientY);
    if (!pt) return;
    const lines = provider.getVisibleLineMetrics();
    if (lines.length === 0) return;

    // Pick last line whose top <= drop Y (exact XNotes MD behavior!)
    let target = lines[0];
    for (const l of lines) {
      if (l.top <= pt.y) target = l;
    }

    if (target.lineNumber === blk.anchor.lineNumber) return;

    this.history.push(this.doc, "Move push-text image");
    const nextAnchor = createInlineBlockAnchor(
      blk.id,
      target.lineNumber,
      target.from,
      target.text
    );
    blk.anchor = nextAnchor;
    carryInlineBlockChildren(this.doc, blk.id, nextAnchor);

    this.store.setDoc(this.filePath, this.doc, true);
    this.pushInlineBlocksToCM6();
    this.refreshReadingViewBlocks();
    this.toolbar.render();
    this.scheduleRender();
  }

  private deleteInlineBlock(blockId: string): void {
    if (!this.doc || !this.filePath) return;
    const idx = this.doc.inlineBlocks.findIndex((b) => b.id === blockId);
    if (idx === -1) return;
    this.history.push(this.doc, "Remove block");
    this.doc.inlineBlocks.splice(idx, 1);
    if (this.selectedInlineBlockId === blockId) {
      this.selectedInlineBlockId = null;
    }
    this.store.setDoc(this.filePath, this.doc, true);
    this.pushInlineBlocksToCM6();
    this.refreshReadingViewBlocks();
    this.toolbar.render();
    this.scheduleRender();
  }

  private moveOverlayImage(
    id: string,
    dx: number,
    dy: number,
    commit: boolean
  ): void {
    if (!this.doc || !this.filePath) return;
    const img = this.doc.overlayImages.find((i) => i.id === id);
    const provider = this.getActiveProvider();
    if (!img || !provider) return;

    if (!this.dragImageSnapshotTaken) {
      this.history.push(this.doc, "Move overlay image");
      this.dragImageSnapshotTaken = true;
    }

    if (dx !== 0 || dy !== 0) {
      img.anchor.offsetX += dx;
      img.anchor.offsetY += dy;
      img.anchor.fallbackX += dx;
      img.anchor.fallbackY += dy;
      // Carry any overlay strokes drawn on top of this image!
      for (const s of this.doc.strokes) {
        if (s.anchor.clusterId === img.anchor.clusterId) {
          s.anchor.offsetX += dx;
          s.anchor.offsetY += dy;
          s.anchor.fallbackX += dx;
          s.anchor.fallbackY += dy;
        }
      }
    }

    if (commit) {
      this.dragImageSnapshotTaken = false;
      const wasPinned = img.anchor.kind !== "fixed";
      if (wasPinned || this.bridge.getSettings().anchorAnnotationsToText) {
        const oldCluster = img.anchor.clusterId;
        const origin = resolveItemOrigin(img, provider, this.doc);
        const bounds = resolveItemBounds(img, provider, this.doc);
        const nextAnchor = computeAnchorForItem({
          itemType: "overlay-image",
          origin,
          bounds,
          doc: this.doc,
          provider,
          autoAnchor: true,
          isMove: true,
          forcePin: wasPinned,
        });
        nextAnchor.clusterId = oldCluster;
        const nextRef = resolveAnchorRefPoint(nextAnchor, provider, this.doc);
        if (nextRef) {
          for (const s of this.doc.strokes) {
            if (s.anchor.clusterId === oldCluster) {
              const sOrigin = resolveItemOrigin(s, provider, this.doc);
              s.anchor = {
                ...nextAnchor,
                offsetX: sOrigin.x - nextRef.x,
                offsetY: sOrigin.y - nextRef.y,
                fallbackX: sOrigin.x,
                fallbackY: sOrigin.y,
              };
            }
          }
        }
        img.anchor = nextAnchor;
      }
      this.store.setDoc(this.filePath, this.doc, true);
      this.toolbar.render();
    }

    this.scheduleRender();
  }

  private resizeOverlayImage(
    id: string,
    w: number,
    h: number,
    commit: boolean
  ): void {
    if (!this.doc || !this.filePath) return;
    const img = this.doc.overlayImages.find((i) => i.id === id);
    if (!img) return;
    if (!this.dragImageSnapshotTaken) {
      this.history.push(this.doc, "Resize overlay image");
      this.dragImageSnapshotTaken = true;
    }
    img.widthPx = w;
    img.heightPx = h;
    if (commit) {
      this.dragImageSnapshotTaken = false;
      this.store.setDoc(this.filePath, this.doc, true);
      this.toolbar.render();
    }
    this.scheduleRender();
  }

  private rotateOverlayImage(id: string, rad: number, commit: boolean): void {
    if (!this.doc || !this.filePath) return;
    const img = this.doc.overlayImages.find((i) => i.id === id);
    if (!img) return;
    if (!this.dragImageSnapshotTaken) {
      this.history.push(this.doc, "Rotate image");
      this.dragImageSnapshotTaken = true;
    }
    img.rotation = rad;
    if (commit) {
      this.dragImageSnapshotTaken = false;
      this.store.setDoc(this.filePath, this.doc, true);
      this.toolbar.render();
    }
    this.scheduleRender();
  }

  // =========================================================================
  // AI MARKDOWN, FORMATTING, PRESETS, PAGE STYLE, TOC, EXPORT & UNDO/REDO
  // =========================================================================

  private handlePaste(e: ClipboardEvent): void {
    const settings = this.bridge.getSettings();
    if (!settings.autoNormalizeAiPaste || this.isReadingMode) return;
    if (this.isClickingPluginUi(e.target)) return;
    const ed = this.view.editor;
    if (!ed || !e.clipboardData) return;

    const raw = e.clipboardData.getData("text/plain");
    if (!raw || !needsAiNormalization(raw)) return;

    e.preventDefault();
    e.stopPropagation();
    const clean = normalizeAiMarkdown(raw);
    ed.replaceSelection(clean);
    new Notice("Normalized AI Markdown & LaTeX on paste.");
  }

  async pasteAiMarkdown(): Promise<void> {
    if (this.isReadingMode) {
      new Notice("Switch to Live Preview / Editing mode to paste Markdown.");
      return;
    }
    try {
      const raw = await navigator.clipboard.readText();
      if (!raw) {
        new Notice("Clipboard is empty.");
        return;
      }
      const clean = normalizeAiMarkdown(raw);
      this.view.editor.replaceSelection(clean);
      new Notice("Pasted & normalized AI Markdown.");
    } catch {
      new Notice("Clipboard read permission denied — use Ctrl+V / standard Paste.");
    }
  }

  normalizeWholeNote(): void {
    if (this.isReadingMode) return;
    const ed = this.view.editor;
    const raw = ed.getValue();
    const clean = normalizeAiMarkdown(raw);
    if (clean === raw) {
      new Notice("Note Markdown & LaTeX is already clean.");
      return;
    }
    ed.setValue(clean);
    new Notice("Normalized AI Markdown & LaTeX across the entire note.");
  }

  private applyStylePreset(preset: TextStylePreset): void {
    this.withEditor((ed) => applyTextStylePresetToEditor(ed, preset));
  }

  private withEditor(fn: (editor: MarkdownView["editor"]) => void): void {
    if (this.isReadingMode || !this.view.editor) return;
    fn(this.view.editor);
    this.view.editor.focus();
  }

  private selectAllMarkdown(): void {
    if (this.isReadingMode || !this.view.editor) return;
    const ed = this.view.editor;
    const lastLine = ed.lastLine();
    ed.setSelection(
      { line: 0, ch: 0 },
      { line: lastLine, ch: ed.getLine(lastLine).length }
    );
    ed.focus();
  }

  private async copySelectionAsMarkdown(): Promise<void> {
    if (!this.view.editor) return;
    const text = this.view.editor.somethingSelected()
      ? this.view.editor.getSelection()
      : this.view.editor.getValue();
    try {
      await navigator.clipboard.writeText(text);
      new Notice("Copied Markdown to clipboard.");
    } catch {
      new Notice("Failed to copy to clipboard.");
    }
  }

  selectTool(tool: ToolId): void {
    this.stylusLatch.setToggled(false);
    if (tool !== "lasso") {
      this.clearSelection();
    }
    void this.bridge.updateSettings({ activeTool: tool });
    this.syncChromeVisibility();
    this.toolbar.render();
    this.scheduleRender();
  }

  undo(): void {
    if (!this.doc || !this.filePath) return;
    const restored = this.history.undo(this.doc);
    if (!restored) return;
    this.doc = restored;
    this.selectedIds.clear();
    this.selectedInlineBlockId = null;
    this.store.setDoc(this.filePath, this.doc, true);
    this.applyViewStyles();
    this.pushInlineBlocksToCM6();
    this.refreshReadingViewBlocks();
    this.toolbar.render();
    this.scheduleRender();
  }

  redo(): void {
    if (!this.doc || !this.filePath) return;
    const restored = this.history.redo(this.doc);
    if (!restored) return;
    this.doc = restored;
    this.selectedIds.clear();
    this.selectedInlineBlockId = null;
    this.store.setDoc(this.filePath, this.doc, true);
    this.applyViewStyles();
    this.pushInlineBlocksToCM6();
    this.refreshReadingViewBlocks();
    this.toolbar.render();
    this.scheduleRender();
  }

  private clearAllInk(): void {
    if (!this.doc || !this.filePath) return;
    if (this.doc.strokes.length === 0 && this.doc.shapes.length === 0) {
      new Notice("No ink strokes in this note.");
      return;
    }
    this.history.push(this.doc, "Clear all ink");
    this.doc.strokes = [];
    this.doc.shapes = [];
    this.selectedIds.clear();
    this.store.setDoc(this.filePath, this.doc, true);
    this.toolbar.render();
    this.scheduleRender();
    new Notice("Cleared all ink (Undo available).");
  }

  private updatePageStyle(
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
  ): void {
    if (scope === "global") {
      const globalPatch: Partial<XNotesSettings> = {};
      if (patch.paperColor !== undefined)
        globalPatch.globalPaperColor = patch.paperColor;
      if (patch.paperPattern !== undefined)
        globalPatch.globalPaperPattern = patch.paperPattern ?? "none";
      if (patch.lineSpacing !== undefined && patch.lineSpacing !== null)
        globalPatch.globalLineSpacing = patch.lineSpacing;
      if (patch.fontScale !== undefined && patch.fontScale !== null)
        globalPatch.globalFontScale = patch.fontScale;
      if (patch.headingColor !== undefined)
        globalPatch.globalHeadingColor = patch.headingColor;
      if (patch.mathColor !== undefined)
        globalPatch.globalMathColor = patch.mathColor;
      if (patch.margins !== undefined && patch.margins !== null)
        globalPatch.globalMargins = patch.margins;
      if (
        patch.virtualPageBreaks !== undefined &&
        patch.virtualPageBreaks !== null
      ) {
        globalPatch.virtualPageBreaks = patch.virtualPageBreaks;
      }

      // Clear conflicting per-note overrides (matching XNotes MD Phase 7 `setAllPagesColor`!)
      if (this.doc && this.filePath) {
        if (patch.paperColor !== undefined) this.doc.pageStyle.paperColor = null;
        if (patch.paperPattern !== undefined)
          this.doc.pageStyle.paperPattern = null;
        if (patch.lineSpacing !== undefined)
          this.doc.pageStyle.lineSpacing = null;
        if (patch.fontScale !== undefined) this.doc.pageStyle.fontScale = null;
        if (patch.headingColor !== undefined)
          this.doc.pageStyle.headingColor = null;
        if (patch.mathColor !== undefined) this.doc.pageStyle.mathColor = null;
        if (patch.margins !== undefined) this.doc.pageStyle.margins = null;
        if (patch.virtualPageBreaks !== undefined)
          this.doc.pageStyle.virtualPageBreaks = null;
        this.store.setDoc(this.filePath, this.doc, true);
      }
      void this.bridge.updateSettings(globalPatch);
      return;
    }

    if (!this.doc || !this.filePath) return;
    this.doc.pageStyle = {
      ...this.doc.pageStyle,
      ...patch,
    };
    this.store.setDoc(this.filePath, this.doc, true);
    this.applyViewStyles();
    this.scheduleRender();
  }

  private stepNoteFontScale(delta: number): void {
    const settings = this.bridge.getSettings();
    const cur = resolveEffectivePageStyle(this.doc, settings).fontScale;
    const next = Math.max(
      0.65,
      Math.min(2.0, Math.round((cur + delta) * 100) / 100)
    );
    this.updatePageStyle("note", { fontScale: next });
  }

  private resetFontScale(): void {
    this.updatePageStyle("note", { fontScale: 1.0 });
    new Notice("Text scale reset to 100%.");
  }

  jumpToPage(page: number): void {
    const scroller = this.scrollEl;
    if (!scroller) return;
    const pageH = Math.max(480, this.bridge.getSettings().virtualPageHeightPx);
    const targetTop = Math.max(0, (page - 1) * pageH);
    scroller.scrollTo({ top: targetTop, behavior: "smooth" });
  }

  openTocModal(): void {
    const text = this.cmView?.state.doc.toString() ?? this.view.data ?? "";
    const lines = text.split("\n");
    const scroller = this.scrollEl;
    const pageH = Math.max(480, this.bridge.getSettings().virtualPageHeightPx);
    const totalPages = scroller
      ? Math.max(1, Math.ceil(Math.max(pageH, scroller.scrollHeight) / pageH))
      : 1;
    const entries = extractMarkdownHeadings(text, lines.length, totalPages);
    new TocModal(this.app, entries, (lineNum) => {
      if (!this.isReadingMode && this.view.editor) {
        this.view.editor.setCursor({ line: Math.max(0, lineNum - 1), ch: 0 });
        this.view.editor.scrollIntoView(
          {
            from: { line: Math.max(0, lineNum - 1), ch: 0 },
            to: { line: Math.max(0, lineNum - 1), ch: 0 },
          },
          true
        );
      } else {
        const target = this.view.contentEl.querySelector<HTMLElement>(
          `[data-xnotes-line-start="${Math.max(0, lineNum - 1)}"]`
        );
        target?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }).open();
  }

  openSelectiveExportModal(): void {
    const provider = this.getActiveProvider();
    if (!provider) return;
    const doc =
      this.doc ?? createEmptyAnnotationDoc(this.filePath ?? "untitled.md");
    const settings = this.bridge.getSettings();
    const scroller = this.scrollEl ?? this.view.contentEl;
    const pageH = Math.max(480, settings.virtualPageHeightPx);
    const totalPages = Math.max(
      1,
      Math.ceil(Math.max(pageH, scroller.scrollHeight) / pageH)
    );
    const title = this.view.file?.basename || "note";
    const contentRef =
      this.cmView?.contentDOM ??
      this.view.contentEl.querySelector<HTMLElement>(".markdown-preview-sizer") ??
      this.view.contentEl;

    new SelectiveExportModal(
      this.app,
      title,
      totalPages,
      pageH,
      cloneDoc(doc),
      settings,
      provider,
      this.store,
      contentRef
    ).open();
  }

  private getCurrentCaretLineInfo(): {
    lineNumber: number;
    from: number;
    text: string;
  } {
    if (!this.isReadingMode && this.cmView) {
      const sel = this.cmView.state.selection.main;
      const line = this.cmView.state.doc.lineAt(sel.head);
      return { lineNumber: line.number, from: line.from, text: line.text };
    }
    const provider = this.getActiveProvider();
    const vis = provider?.getVisibleLineMetrics() ?? [];
    if (vis.length > 0) {
      const mid = vis[Math.floor(vis.length / 2)];
      return { lineNumber: mid.lineNumber, from: mid.from, text: mid.text };
    }
    return { lineNumber: 1, from: 0, text: "" };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;

    if (this.rafId) window.cancelAnimationFrame(this.rafId);
    if (this.laserRaf) window.cancelAnimationFrame(this.laserRaf);
    window.clearTimeout(this.penHoverTimer);

    if (this.filePath) {
      void this.store.saveNow(this.filePath);
    }

    if (this.unregisterCmChange) this.unregisterCmChange();
    if (this.unregisterStoreSub) this.unregisterStoreSub();
    if (this.resizeObserver) this.resizeObserver.disconnect();
    if (this.readingMutationObserver) this.readingMutationObserver.disconnect();
    window.clearTimeout(this.readingSyncTimer);
    if (this.scrollEl) {
      this.scrollEl.removeEventListener("scroll", this.boundOnScroll);
      this.scrollEl.classList.remove("xnotes-pen-hover", "xnotes-ink-active");
    }

    const contentHost = this.view.contentEl;
    for (const ev of ["pointerdown", "pointermove", "pointerup", "pointercancel", "pointerout"] as const) {
      window.removeEventListener(ev, this.boundOnWinPointer as EventListener, {
        capture: true,
      });
    }
    window.removeEventListener(
      "pointerrawupdate",
      this.boundOnPointerRawUpdate as EventListener,
      { capture: true }
    );
    window.removeEventListener("mousemove", this.boundOnWinMouseMove, { capture: true });
    window.removeEventListener("contextmenu", this.boundOnWinContextMenu, { capture: true });
    window.removeEventListener("keydown", this.boundOnKeyDown, { capture: true });
    window.removeEventListener("keyup", this.boundOnKeyUp, { capture: true });
    window.removeEventListener("blur", this.boundOnWinBlur);
    document.removeEventListener("visibilitychange", this.boundOnVisibilityChange);

    contentHost.removeEventListener("pointerdown", this.boundOnPointerDown, {
      capture: true,
    });
    contentHost.removeEventListener("pointerleave", this.boundOnPointerLeave);
    contentHost.removeEventListener("mousedown", this.boundOnMouseDown, { capture: true });
    contentHost.removeEventListener("auxclick", this.boundOnSuppressNative, { capture: true });
    contentHost.removeEventListener("dragstart", this.boundOnSuppressNative, { capture: true });
    contentHost.removeEventListener("selectstart", this.boundOnSuppressNative, { capture: true });
    contentHost.removeEventListener("touchstart", this.boundOnTouchStart, {
      capture: true,
    });
    contentHost.removeEventListener("touchmove", this.boundOnTouchMove, {
      capture: true,
    });
    contentHost.removeEventListener("touchend", this.boundOnTouchEnd, { capture: true });
    contentHost.removeEventListener("touchcancel", this.boundOnTouchEnd, { capture: true });
    contentHost.removeEventListener("click", this.boundOnLockedClick, { capture: true });
    contentHost.removeEventListener("focusin", this.boundOnFocusIn, { capture: true });
    contentHost.removeEventListener(
      "beforeinput",
      this.boundOnBeforeInput as EventListener,
      { capture: true }
    );
    document.removeEventListener("selectionchange", this.boundOnSelectionChange);
    contentHost.removeEventListener("contextmenu", this.boundOnContextMenu, {
      capture: true,
    });
    contentHost.removeEventListener("paste", this.boundOnPaste, {
      capture: true,
    });

    // Clear CM6 decorations & restore editable state cleanly
    if (this.cmView) {
      try {
        this.cmView.contentDOM.setAttribute("contenteditable", "true");
        this.cmView.contentDOM.removeAttribute("inputmode");
        this.cmView.dispatch({
          effects: [
            xnotesEditableCompartment.reconfigure(
              Prec.highest(EditorView.editable.of(true))
            ),
            setInlineBlocksEffect.of({
              blocks: [],
              selectedId: null,
              callbacks: null,
            }),
          ],
        });
      } catch {
        // View may already be destroyed
      }
    }

    this.stylusLatch.reset();
    this.overlayImages.destroy();
    this.toolbar.destroy();
    this.formatBar.destroy();
    this.presetsBar.destroy();
    this.pageIndicator.destroy();
    this.headerToggleEl?.remove();
    this.headerToggleEl = null;
    this.overlayRoot.remove();
    clearPageStyleFromView(contentHost);
    contentHost.classList.remove(
      "xnotes-managed-view",
      "xnotes-has-toolbar",
      "xnotes-has-presets-bar",
      "xnotes-ink-locked",
      "xnotes-tool-lasso",
      "xnotes-finger-draws",
      "xnotes-pen-hover",
      "xnotes-ink-active"
    );
  }
}
