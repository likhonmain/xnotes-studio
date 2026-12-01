import {
  ChangeDesc,
  Compartment,
  RangeSetBuilder,
  StateEffect,
  StateField,
  Text,
} from "@codemirror/state";

/** CodeMirror 6 compartment locking/unlocking Markdown editing while in Pen/Eraser/annotation modes. */
export const xnotesEditableCompartment = new Compartment();
import { Decoration, DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import {
  mapAnchorThroughChanges,
  MAX_SPACER_HEIGHT_PX,
  MIN_SPACER_HEIGHT_PX,
} from "../anchor/AnchorEngine";
import { InlineBlockItem } from "../core/types";
import { applyCropToImageEl } from "../media/ImageHelper";
import { setSafeIcon } from "../ui/icons";

export interface InlineBlockCallbacks {
  resolveImageUrl: (imagePath: string) => string | null;
  isSelected: (blockId: string) => boolean;
  onSelectBlock: (blockId: string) => void;
  onResizeSpacer: (blockId: string, newHeightPx: number, commit: boolean) => void;
  onResizeImage: (
    blockId: string,
    newWidthPx: number,
    newHeightPx: number,
    commit: boolean
  ) => void;
  onDragImageToY: (blockId: string, clientY: number) => void;
  onDeleteBlock: (blockId: string) => void;
}

export interface InlineBlockStatePayload {
  blocks: InlineBlockItem[];
  selectedId: string | null;
  callbacks: InlineBlockCallbacks | null;
}

export const setInlineBlocksEffect =
  StateEffect.define<InlineBlockStatePayload>();

/** Registry linking an EditorView to a live document-change listener for zero-drift sidecar mapping. */
export type DocChangeHandler = (
  changes: ChangeDesc,
  oldDoc: Text,
  newDoc: Text
) => void;

const viewChangeHandlers = new WeakMap<EditorView, DocChangeHandler>();

export function registerViewDocChangeHandler(
  view: EditorView,
  handler: DocChangeHandler
): () => void {
  viewChangeHandlers.set(view, handler);
  return () => {
    if (viewChangeHandlers.get(view) === handler) {
      viewChangeHandlers.delete(view);
    }
  };
}

export function getViewDocChangeHandler(
  view: EditorView
): DocChangeHandler | undefined {
  return viewChangeHandlers.get(view);
}

/**
 * Shared DOM builder for BOTH CodeMirror 6 block widgets (Live Preview)
 * AND Reading View injected blocks! Zero `innerHTML` usage.
 */
export function buildInlineBlockElement(
  block: InlineBlockItem,
  selected: boolean,
  callbacks: InlineBlockCallbacks | null
): HTMLElement {
  const root = document.createElement("div");
  root.dataset.xnotesBlockId = block.id;
  root.dataset.xnotesBlockType = block.type;
  root.contentEditable = "false";

  if (block.type === "writing-space") {
    const pattern = block.pattern || "ruled";
    root.className = `xnotes-inline-block xnotes-writing-space xnotes-ws-pattern-${pattern}`;
    root.style.height = `${Math.round(block.heightPx)}px`;
    if (block.bgColor) {
      root.style.backgroundColor = block.bgColor;
    }

    // Subtle top-left badge
    const badge = document.createElement("span");
    badge.className = "xnotes-ws-badge";
    badge.textContent = "Writing Space";
    root.appendChild(badge);

    // Top-right × delete button
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "clickable-icon xnotes-ws-delete-btn";
    delBtn.title = "Remove writing space";
    setSafeIcon(delBtn, "x");
    delBtn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    delBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      callbacks?.onDeleteBlock(block.id);
    });
    root.appendChild(delBtn);

    // Bottom center drag-to-resize grip pill
    const grip = document.createElement("div");
    grip.className = "xnotes-ws-resize-grip";
    grip.title = "Drag to resize writing space";
    const bar = document.createElement("div");
    bar.className = "xnotes-ws-grip-bar";
    grip.appendChild(bar);

    grip.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const startY = e.clientY;
      const startH = root.getBoundingClientRect().height || block.heightPx;
      let latestH = startH;

      const onMove = (ev: PointerEvent) => {
        ev.preventDefault();
        latestH = Math.max(
          MIN_SPACER_HEIGHT_PX,
          Math.min(MAX_SPACER_HEIGHT_PX, Math.round(startH + (ev.clientY - startY)))
        );
        root.style.height = `${latestH}px`;
        callbacks?.onResizeSpacer(block.id, latestH, false);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        callbacks?.onResizeSpacer(block.id, latestH, true);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });

    root.appendChild(grip);
    return root;
  }

  // --- Push-Text Inline Image ---
  const align = block.align || "center";
  root.className = `xnotes-inline-block xnotes-inline-image-row xnotes-align-${align}`;

  const box = document.createElement("div");
  box.className = `xnotes-inline-image-box ${selected ? "is-selected" : ""}`;
  box.dataset.xnotesImgHost = block.id;
  const displayW = Math.max(64, Math.round(block.widthPx ?? 360));
  const displayH = Math.max(48, Math.round(block.heightPx));
  box.style.width = `${displayW}px`;
  box.style.height = `${displayH}px`;

  const url = block.imagePath ? callbacks?.resolveImageUrl(block.imagePath) : null;
  if (url) {
    const frame = document.createElement("div");
    frame.className = "xnotes-img-crop-frame";
    const img = document.createElement("img");
    img.src = url;
    img.alt = block.caption || "XNotes image";
    img.draggable = false;
    applyCropToImageEl(img, block.crop);
    img.addEventListener("dragstart", (e) => e.preventDefault());
    frame.appendChild(img);
    box.appendChild(frame);
  } else {
    const missing = document.createElement("div");
    missing.className = "xnotes-img-missing";
    missing.textContent = `Missing image: ${block.imagePath ?? ""}`;
    box.appendChild(missing);
  }

  // 1-tap select for BOTH finger and S Pen (while finger drags still scroll smoothly!)
  let tapStartX = 0;
  let tapStartY = 0;
  let tapMoved = false;
  box.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest(".xnotes-img-handle, .xnotes-img-move-pill")) {
      return;
    }
    tapStartX = e.clientX;
    tapStartY = e.clientY;
    tapMoved = false;
  });
  box.addEventListener("pointermove", (e) => {
    if (Math.hypot(e.clientX - tapStartX, e.clientY - tapStartY) > 10) {
      tapMoved = true;
    }
  });
  box.addEventListener("pointerup", (e) => {
    if ((e.target as HTMLElement).closest(".xnotes-img-handle, .xnotes-img-move-pill")) {
      return;
    }
    if (!tapMoved) {
      e.stopPropagation();
      callbacks?.onSelectBlock(block.id);
    }
  });

  if (selected) {
    // Top move pill to drag Push-Text image to a different paragraph (carries overlay strokes!)
    const movePill = document.createElement("div");
    movePill.className = "xnotes-img-move-pill";
    movePill.title = "Drag vertically to move image to another paragraph";
    const gripIc = document.createElement("span");
    setSafeIcon(gripIc, "grip-horizontal");
    movePill.appendChild(gripIc);
    const moveTxt = document.createElement("span");
    moveTxt.textContent = "Move";
    movePill.appendChild(moveTxt);

    movePill.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      box.classList.add("is-dragging");
      let lastY = e.clientY;
      const onMove = (ev: PointerEvent) => {
        ev.preventDefault();
        lastY = ev.clientY;
      };
      const onUp = () => {
        box.classList.remove("is-dragging");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        callbacks?.onDragImageToY(block.id, lastY);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
    box.appendChild(movePill);

    // 4 proportional corner resize handles
    const corners: Array<{ cls: string; signX: number; signY: number }> = [
      { cls: "nw", signX: -1, signY: -1 },
      { cls: "ne", signX: 1, signY: -1 },
      { cls: "se", signX: 1, signY: 1 },
      { cls: "sw", signX: -1, signY: 1 },
    ];
    for (const c of corners) {
      const h = document.createElement("div");
      h.className = `xnotes-img-handle xnotes-handle-${c.cls}`;
      h.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startW = box.getBoundingClientRect().width || displayW;
        const startH = box.getBoundingClientRect().height || displayH;
        const aspect = startW / Math.max(1, startH);
        let latestW = startW;
        let latestH = startH;

        const onMove = (ev: PointerEvent) => {
          ev.preventDefault();
          const dx = (ev.clientX - startX) * c.signX;
          latestW = Math.max(72, Math.min(1200, Math.round(startW + dx)));
          latestH = Math.max(48, Math.round(latestW / aspect));
          box.style.width = `${latestW}px`;
          box.style.height = `${latestH}px`;
          callbacks?.onResizeImage(block.id, latestW, latestH, false);
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          callbacks?.onResizeImage(block.id, latestW, latestH, true);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
      });
      box.appendChild(h);
    }
  }

  root.appendChild(box);
  return root;
}

class XNotesInlineBlockWidget extends WidgetType {
  constructor(
    private readonly block: InlineBlockItem,
    private readonly selected: boolean,
    private readonly callbacks: InlineBlockCallbacks | null
  ) {
    super();
  }

  eq(other: XNotesInlineBlockWidget): boolean {
    return (
      this.block.id === other.block.id &&
      this.block.type === other.block.type &&
      Math.round(this.block.heightPx) === Math.round(other.block.heightPx) &&
      Math.round(this.block.widthPx ?? 0) === Math.round(other.block.widthPx ?? 0) &&
      this.block.align === other.block.align &&
      this.block.pattern === other.block.pattern &&
      this.block.bgColor === other.block.bgColor &&
      this.block.imagePath === other.block.imagePath &&
      JSON.stringify(this.block.crop ?? null) ===
        JSON.stringify(other.block.crop ?? null) &&
      this.selected === other.selected
    );
  }

  toDOM(): HTMLElement {
    return buildInlineBlockElement(this.block, this.selected, this.callbacks);
  }

  ignoreEvent(): boolean {
    return true;
  }
}

interface InlineBlockFieldState {
  blocks: InlineBlockItem[];
  selectedId: string | null;
  callbacks: InlineBlockCallbacks | null;
  decorations: DecorationSet;
}

function buildDecorations(
  doc: Text,
  blocks: InlineBlockItem[],
  selectedId: string | null,
  callbacks: InlineBlockCallbacks | null
): DecorationSet {
  if (blocks.length === 0) return Decoration.none;

  const entries: Array<{ pos: number; block: InlineBlockItem }> = [];
  for (const b of blocks) {
    const clampedPos = Math.max(0, Math.min(b.anchor.paraStartPos, doc.length));
    const line = doc.lineAt(clampedPos);
    entries.push({ pos: line.to, block: b });
  }
  entries.sort((a, b) => a.pos - b.pos || a.block.createdAt - b.block.createdAt);

  const builder = new RangeSetBuilder<Decoration>();
  for (const e of entries) {
    builder.add(
      e.pos,
      e.pos,
      Decoration.widget({
        widget: new XNotesInlineBlockWidget(
          e.block,
          selectedId === e.block.id,
          callbacks
        ),
        block: true,
        side: 1,
      })
    );
  }
  return builder.finish();
}

/**
 * CodeMirror 6 StateField providing true block-level inline widgets
 * (Writing Spaces & Push-Text Images) that physically split & reflow Obsidian Markdown!
 */
export const inlineBlocksField = StateField.define<InlineBlockFieldState>({
  create(): InlineBlockFieldState {
    return {
      blocks: [],
      selectedId: null,
      callbacks: null,
      decorations: Decoration.none,
    };
  },

  update(state, tr): InlineBlockFieldState {
    let blocks = state.blocks;
    let selectedId = state.selectedId;
    let callbacks = state.callbacks;
    let needsRebuild = false;

    for (const eff of tr.effects) {
      if (eff.is(setInlineBlocksEffect)) {
        blocks = eff.value.blocks;
        selectedId = eff.value.selectedId;
        callbacks = eff.value.callbacks;
        needsRebuild = true;
      }
    }

    if (needsRebuild) {
      return {
        blocks,
        selectedId,
        callbacks,
        decorations: buildDecorations(tr.state.doc, blocks, selectedId, callbacks),
      };
    }

    if (tr.docChanged && blocks.length > 0) {
      const mappedBlocks = blocks.map((b) => {
        const nextAnchor = mapAnchorThroughChanges(
          b.anchor,
          tr.changes,
          tr.startState.doc,
          tr.state.doc
        );
        return nextAnchor === b.anchor ? b : { ...b, anchor: nextAnchor };
      });
      return {
        blocks: mappedBlocks,
        selectedId,
        callbacks,
        decorations: buildDecorations(
          tr.state.doc,
          mappedBlocks,
          selectedId,
          callbacks
        ),
      };
    }

    return state;
  },

  provide: (field) =>
    EditorView.decorations.from(field, (s) => s.decorations),
});
