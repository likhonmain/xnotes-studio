import { App, FuzzySuggestModal, Notice, TFile } from "obsidian";
import { SidecarStore } from "../core/storage";
import { CropRect } from "../core/types";

export interface LoadedVaultImage {
  imagePath: string;
  resourceUrl: string;
  naturalWidth: number;
  naturalHeight: number;
}

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "svg",
  "avif",
]);

export function measureImageDimensions(
  url: string
): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || 400,
        height: img.naturalHeight || 300,
      });
    };
    img.onerror = () => {
      resolve({ width: 400, height: 300 });
    };
    img.src = url;
  });
}

function extFromMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("gif")) return "gif";
  if (lower.includes("svg")) return "svg";
  return "png";
}

/** Opens the OS/Android gallery file picker to select an image and saves it into the vault. */
export function pickImageFromDevice(
  store: SidecarStore,
  notePath: string
): Promise<LoadedVaultImage | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.style.display = "none";
    document.body.appendChild(input);

    let settled = false;
    const finish = (res: LoadedVaultImage | null) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(res);
    };

    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) {
        finish(null);
        return;
      }
      try {
        const buf = await file.arrayBuffer();
        const ext =
          file.name.split(".").pop()?.toLowerCase() || extFromMime(file.type);
        const saved = await store.saveAttachmentImage(buf, notePath, ext);
        const url = store.resolveImageUrl(saved.path);
        if (!url) {
          finish(null);
          return;
        }
        const dims = await measureImageDimensions(url);
        finish({
          imagePath: saved.path,
          resourceUrl: url,
          naturalWidth: dims.width,
          naturalHeight: dims.height,
        });
      } catch (err) {
        console.error("[XNotes Studio] Failed to import image:", err);
        new Notice("XNotes Studio: Failed to import image.");
        finish(null);
      }
    });

    input.addEventListener("cancel", () => finish(null));
    input.click();
  });
}

/** Reads an image directly from the system clipboard (Android + Desktop). */
export async function pasteImageFromClipboard(
  store: SidecarStore,
  notePath: string
): Promise<LoadedVaultImage | null> {
  if (!navigator.clipboard || typeof navigator.clipboard.read !== "function") {
    new Notice("Clipboard image read unavailable on this platform — use Insert Image.");
    return null;
  }
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imgType = item.types.find((t) => t.startsWith("image/"));
      if (imgType) {
        const blob = await item.getType(imgType);
        const buf = await blob.arrayBuffer();
        const saved = await store.saveAttachmentImage(
          buf,
          notePath,
          extFromMime(imgType)
        );
        const url = store.resolveImageUrl(saved.path);
        if (!url) return null;
        const dims = await measureImageDimensions(url);
        return {
          imagePath: saved.path,
          resourceUrl: url,
          naturalWidth: dims.width,
          naturalHeight: dims.height,
        };
      }
    }
    new Notice("No image found in clipboard.");
    return null;
  } catch (err) {
    console.warn("[XNotes Studio] Clipboard image read failed:", err);
    new Notice("Could not read clipboard image — try Insert Image instead.");
    return null;
  }
}

/** Fuzzy modal to pick an existing image already stored inside the Obsidian vault. */
export class VaultImagePickerModal extends FuzzySuggestModal<TFile> {
  private readonly files: TFile[];

  constructor(
    app: App,
    private readonly store: SidecarStore,
    private readonly onChoose: (img: LoadedVaultImage) => void
  ) {
    super(app);
    this.setPlaceholder("Search vault images...");
    this.files = app.vault
      .getFiles()
      .filter((f) => IMAGE_EXTENSIONS.has(f.extension.toLowerCase()));
  }

  getItems(): TFile[] {
    return this.files;
  }

  getItemText(item: TFile): string {
    return item.path;
  }

  onChooseItem(item: TFile): void {
    const url = this.store.resolveImageUrl(item.path);
    if (!url) return;
    void measureImageDimensions(url).then((dims) => {
      this.onChoose({
        imagePath: item.path,
        resourceUrl: url,
        naturalWidth: dims.width,
        naturalHeight: dims.height,
      });
    });
  }
}

/** Applies a non-destructive normalized CropRect to an `<img>` inside an `overflow: hidden` container. */
export function applyCropToImageEl(
  imgEl: HTMLImageElement,
  crop: CropRect | null | undefined
): void {
  if (!crop || (crop.x <= 0.001 && crop.y <= 0.001 && crop.w >= 0.999 && crop.h >= 0.999)) {
    imgEl.style.width = "100%";
    imgEl.style.height = "100%";
    imgEl.style.left = "0%";
    imgEl.style.top = "0%";
    imgEl.style.position = "relative";
    imgEl.style.objectFit = "fill";
    return;
  }
  const safeW = Math.max(0.05, Math.min(1, crop.w));
  const safeH = Math.max(0.05, Math.min(1, crop.h));
  imgEl.style.position = "absolute";
  imgEl.style.objectFit = "fill";
  imgEl.style.width = `${(1 / safeW) * 100}%`;
  imgEl.style.height = `${(1 / safeH) * 100}%`;
  imgEl.style.left = `${(-crop.x / safeW) * 100}%`;
  imgEl.style.top = `${(-crop.y / safeH) * 100}%`;
}

/** Computes a clean initial display size fitting inside `maxWidth` while preserving aspect ratio. */
export function fitImageSize(
  naturalWidth: number,
  naturalHeight: number,
  maxWidth: number,
  maxHeight = 460
): { width: number; height: number } {
  const nw = Math.max(16, naturalWidth);
  const nh = Math.max(16, naturalHeight);
  const ratio = Math.min(1, maxWidth / nw, maxHeight / nh);
  return {
    width: Math.max(64, Math.round(nw * ratio)),
    height: Math.max(48, Math.round(nh * ratio)),
  };
}
