import { App, Modal } from "obsidian";
import { CropRect } from "../core/types";

/**
 * Interactive non-destructive image crop modal supporting finger, S Pen, and mouse
 * corner/edge dragging.
 */
export class ImageCropModal extends Modal {
  private crop: CropRect;
  private dragMode: "move" | "nw" | "ne" | "se" | "sw" | null = null;
  private dragStartX = 0;
  private dragStartY = 0;
  private startCrop: CropRect = { x: 0, y: 0, w: 1, h: 1 };
  private boxEl: HTMLElement | null = null;
  private stageEl: HTMLElement | null = null;

  constructor(
    app: App,
    private readonly imageUrl: string,
    initialCrop: CropRect | null,
    private readonly onApply: (crop: CropRect | null) => void
  ) {
    super(app);
    this.crop = initialCrop
      ? { ...initialCrop }
      : { x: 0.05, y: 0.05, w: 0.9, h: 0.9 };
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("xnotes-crop-modal");

    contentEl.createEl("h3", { text: "Crop Image" });

    const stage = contentEl.createDiv({ cls: "xnotes-crop-stage" });
    this.stageEl = stage;

    const img = stage.createEl("img", {
      cls: "xnotes-crop-img",
      attr: { src: this.imageUrl, draggable: "false" },
    });
    img.addEventListener("dragstart", (e) => e.preventDefault());

    const box = stage.createDiv({ cls: "xnotes-crop-box" });
    this.boxEl = box;

    const corners: Array<"nw" | "ne" | "se" | "sw"> = ["nw", "ne", "se", "sw"];
    for (const c of corners) {
      const handle = box.createDiv({ cls: `xnotes-crop-handle xnotes-crop-${c}` });
      handle.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.beginDrag(c, e);
      });
    }

    box.addEventListener("pointerdown", (e) => {
      if ((e.target as HTMLElement).classList.contains("xnotes-crop-handle")) return;
      e.preventDefault();
      this.beginDrag("move", e);
    });

    const onMove = (e: PointerEvent) => this.handleDragMove(e);
    const onUp = () => {
      this.dragMode = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);

    this.onClose = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      contentEl.empty();
    };

    this.syncBoxStyles();

    const footer = contentEl.createDiv({ cls: "xnotes-modal-footer" });
    const resetBtn = footer.createEl("button", { text: "Reset Crop" });
    resetBtn.addEventListener("click", () => {
      this.onApply(null);
      this.close();
    });

    const spacer = footer.createDiv({ cls: "xnotes-spacer-flex" });
    void spacer;

    const cancelBtn = footer.createEl("button", { text: "Cancel" });
    cancelBtn.addEventListener("click", () => this.close());

    const applyBtn = footer.createEl("button", {
      text: "Apply Crop",
      cls: "mod-cta",
    });
    applyBtn.addEventListener("click", () => {
      const isFull =
        this.crop.x <= 0.005 &&
        this.crop.y <= 0.005 &&
        this.crop.w >= 0.99 &&
        this.crop.h >= 0.99;
      this.onApply(isFull ? null : { ...this.crop });
      this.close();
    });
  }

  private beginDrag(
    mode: "move" | "nw" | "ne" | "se" | "sw",
    e: PointerEvent
  ): void {
    this.dragMode = mode;
    this.dragStartX = e.clientX;
    this.dragStartY = e.clientY;
    this.startCrop = { ...this.crop };
  }

  private handleDragMove(e: PointerEvent): void {
    if (!this.dragMode || !this.stageEl) return;
    const rect = this.stageEl.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const dx = (e.clientX - this.dragStartX) / rect.width;
    const dy = (e.clientY - this.dragStartY) / rect.height;
    const s = this.startCrop;
    const minSize = 0.08;

    let x = s.x;
    let y = s.y;
    let w = s.w;
    let h = s.h;

    if (this.dragMode === "move") {
      x = Math.max(0, Math.min(1 - w, s.x + dx));
      y = Math.max(0, Math.min(1 - h, s.y + dy));
    } else {
      let left = s.x;
      let top = s.y;
      let right = s.x + s.w;
      let bottom = s.y + s.h;

      if (this.dragMode === "nw" || this.dragMode === "sw") {
        left = Math.max(0, Math.min(right - minSize, s.x + dx));
      }
      if (this.dragMode === "ne" || this.dragMode === "se") {
        right = Math.min(1, Math.max(left + minSize, s.x + s.w + dx));
      }
      if (this.dragMode === "nw" || this.dragMode === "ne") {
        top = Math.max(0, Math.min(bottom - minSize, s.y + dy));
      }
      if (this.dragMode === "sw" || this.dragMode === "se") {
        bottom = Math.min(1, Math.max(top + minSize, s.y + s.h + dy));
      }
      x = left;
      y = top;
      w = right - left;
      h = bottom - top;
    }

    this.crop = { x, y, w, h };
    this.syncBoxStyles();
  }

  private syncBoxStyles(): void {
    if (!this.boxEl) return;
    this.boxEl.style.left = `${this.crop.x * 100}%`;
    this.boxEl.style.top = `${this.crop.y * 100}%`;
    this.boxEl.style.width = `${this.crop.w * 100}%`;
    this.boxEl.style.height = `${this.crop.h * 100}%`;
  }
}
