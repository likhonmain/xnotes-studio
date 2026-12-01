import { AnchorLayoutProvider, resolveItemOrigin } from "../anchor/AnchorEngine";
import { NoteAnnotationDoc, OverlayImageItem } from "../core/types";
import { applyCropToImageEl } from "../media/ImageHelper";
import { setSafeIcon } from "../ui/icons";

export interface OverlayImageCallbacks {
  resolveImageUrl: (imagePath: string) => string | null;
  isSelected: (id: string) => boolean;
  onSelect: (id: string) => void;
  onMove: (id: string, dx: number, dy: number, commit: boolean) => void;
  onResize: (
    id: string,
    newW: number,
    newH: number,
    commit: boolean
  ) => void;
  onRotate: (id: string, newRad: number, commit: boolean) => void;
}

/**
 * Manages floating OverlayImageItem DOM nodes positioned in viewport space
 * synchronized with their FlowAnchors (`resolveItemOrigin`), supporting:
 *  - 1-tap select with finger OR S Pen (drags over unselected images still scroll!)
 *  - Drag to move (re-anchoring & carrying overlay strokes along)
 *  - Corner proportional resize handles
 *  - Rotation handle
 *  - Non-destructive crop rendering
 */
export class OverlayImageLayer {
  readonly el: HTMLElement;
  private nodes = new Map<string, HTMLElement>();

  constructor(
    parent: HTMLElement,
    private readonly callbacks: OverlayImageCallbacks
  ) {
    this.el = parent.createDiv({ cls: "xnotes-overlay-img-layer" });
  }

  sync(
    doc: NoteAnnotationDoc,
    provider: AnchorLayoutProvider,
    vpOffsetX: number,
    vpOffsetY: number,
    viewportH: number
  ): void {
    const aliveIds = new Set<string>();

    for (const img of doc.overlayImages) {
      aliveIds.add(img.id);
      const origin = resolveItemOrigin(img, provider, doc);
      const screenX = vpOffsetX + origin.x;
      const screenY = vpOffsetY + origin.y;
      const visible =
        screenY + img.heightPx >= -240 && screenY <= viewportH + 240;

      let node = this.nodes.get(img.id);
      if (!visible) {
        if (node) node.style.display = "none";
        continue;
      }

      const selected = this.callbacks.isSelected(img.id);
      const sig = `${img.imagePath}|${selected}|${JSON.stringify(img.crop ?? null)}|${img.opacity}`;

      if (!node || node.dataset.xnotesSig !== sig) {
        if (node) node.remove();
        node = this.createImageNode(img, selected, sig);
        this.el.appendChild(node);
        this.nodes.set(img.id, node);
      }

      node.style.display = "";
      node.style.width = `${Math.round(img.widthPx)}px`;
      node.style.height = `${Math.round(img.heightPx)}px`;
      node.style.transform = `translate3d(${screenX.toFixed(1)}px, ${screenY.toFixed(1)}px, 0) rotate(${img.rotation || 0}rad)`;
    }

    for (const [id, node] of this.nodes.entries()) {
      if (!aliveIds.has(id)) {
        node.remove();
        this.nodes.delete(id);
      }
    }
  }

  private createImageNode(
    item: OverlayImageItem,
    selected: boolean,
    sig: string
  ): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = `xnotes-overlay-img-box ${selected ? "is-selected" : ""}`;
    wrap.dataset.xnotesOverlayId = item.id;
    wrap.dataset.xnotesSig = sig;
    wrap.style.opacity = String(item.opacity ?? 1);

    const url = this.callbacks.resolveImageUrl(item.imagePath);
    if (url) {
      const frame = document.createElement("div");
      frame.className = "xnotes-img-crop-frame";
      const imgEl = document.createElement("img");
      imgEl.src = url;
      imgEl.alt = "Overlay image";
      imgEl.draggable = false;
      applyCropToImageEl(imgEl, item.crop);
      imgEl.addEventListener("dragstart", (e) => e.preventDefault());
      frame.appendChild(imgEl);
      wrap.appendChild(frame);
    } else {
      const missing = document.createElement("div");
      missing.className = "xnotes-img-missing";
      missing.textContent = "Missing image";
      wrap.appendChild(missing);
    }

    // Interaction:
    //  - Unselected: finger drag scrolls smoothly; quick tap (<10px) selects!
    //  - Selected: drag anywhere on image moves it freely!
    wrap.addEventListener("pointerdown", (e) => {
      if ((e.target as HTMLElement).closest(".xnotes-img-handle, .xnotes-img-rotate-handle")) {
        return;
      }
      if (!selected) {
        const sx = e.clientX;
        const sy = e.clientY;
        let moved = false;
        const onMv = (ev: PointerEvent) => {
          if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 10) moved = true;
        };
        const onUp = (ev: PointerEvent) => {
          window.removeEventListener("pointermove", onMv);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          if (!moved) {
            ev.stopPropagation();
            this.callbacks.onSelect(item.id);
          }
        };
        window.addEventListener("pointermove", onMv);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
        return;
      }

      // Already selected -> drag to move freely!
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startY = e.clientY;
      let lastDx = 0;
      let lastDy = 0;

      const onMove = (ev: PointerEvent) => {
        ev.preventDefault();
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        this.callbacks.onMove(item.id, dx - lastDx, dy - lastDy, false);
        lastDx = dx;
        lastDy = dy;
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        this.callbacks.onMove(item.id, 0, 0, true);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });

    if (selected) {
      // Corner resize handles
      const corners: Array<{ cls: string; signX: number }> = [
        { cls: "nw", signX: -1 },
        { cls: "ne", signX: 1 },
        { cls: "se", signX: 1 },
        { cls: "sw", signX: -1 },
      ];
      for (const c of corners) {
        const h = document.createElement("div");
        h.className = `xnotes-img-handle xnotes-handle-${c.cls}`;
        h.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const startX = e.clientX;
          const startW = item.widthPx;
          const startH = item.heightPx;
          const aspect = startW / Math.max(1, startH);
          let latestW = startW;
          let latestH = startH;

          const onMove = (ev: PointerEvent) => {
            ev.preventDefault();
            const dx = (ev.clientX - startX) * c.signX;
            latestW = Math.max(48, Math.min(1200, Math.round(startW + dx)));
            latestH = Math.max(36, Math.round(latestW / aspect));
            this.callbacks.onResize(item.id, latestW, latestH, false);
          };
          const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
            this.callbacks.onResize(item.id, latestW, latestH, true);
          };
          window.addEventListener("pointermove", onMove);
          window.addEventListener("pointerup", onUp);
          window.addEventListener("pointercancel", onUp);
        });
        wrap.appendChild(h);
      }

      // Top rotation handle
      const rot = document.createElement("div");
      rot.className = "xnotes-img-rotate-handle";
      rot.title = "Drag to rotate image";
      setSafeIcon(rot, "rotate-cw");
      rot.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const rect = wrap.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        let latestAngle = item.rotation || 0;

        const onMove = (ev: PointerEvent) => {
          ev.preventDefault();
          latestAngle = Math.atan2(ev.clientY - cy, ev.clientX - cx) + Math.PI / 2;
          // Snap gently to 0 / 90 / 180 / -90 deg within 4 degrees
          const deg = (latestAngle * 180) / Math.PI;
          const nearest90 = Math.round(deg / 90) * 90;
          if (Math.abs(deg - nearest90) < 4) {
            latestAngle = (nearest90 * Math.PI) / 180;
          }
          this.callbacks.onRotate(item.id, latestAngle, false);
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          this.callbacks.onRotate(item.id, latestAngle, true);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
      });
      wrap.appendChild(rot);
    }

    return wrap;
  }

  clear(): void {
    for (const node of this.nodes.values()) node.remove();
    this.nodes.clear();
  }

  destroy(): void {
    this.clear();
    this.el.remove();
  }
}
