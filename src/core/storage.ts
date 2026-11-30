import { App, normalizePath, TAbstractFile, TFile } from "obsidian";
import {
  cloneDoc,
  createEmptyAnnotationDoc,
  createEmptyPageStyle,
  isDocEmpty,
  NoteAnnotationDoc,
  XNotesSettings,
} from "./types";

/**
 * Pure deterministic FNV-1a 64-bit-like hex digest (two 32-bit halves) for mapping
 * arbitrary vault paths to compact, cross-platform-safe sidecar filenames without
 * needing Node's `crypto` module (100% Android/iOS mobile compatible).
 */
export function hashNotePath(notePath: string): string {
  const norm = notePath.replace(/\\/g, "/");
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < norm.length; i++) {
    const c = norm.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export function computeSidecarPath(
  notePath: string,
  settings: Pick<XNotesSettings, "storageLocation" | "sidecarFolder">,
  pluginDir: string
): string {
  const cleanNote = normalizePath(notePath);
  const hash = hashNotePath(cleanNote);
  const baseName = cleanNote
    .split("/")
    .pop()
    ?.replace(/\.md$/i, "")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 32) || "note";
  const fileName = `${baseName}-${hash}.xnotes.json`;

  if (settings.storageLocation === "plugin-data") {
    return normalizePath(`${pluginDir}/notes/${fileName}`);
  }
  const folder =
    settings.storageLocation === "visible-folder"
      ? (settings.sidecarFolder || "xnotes-annotations").replace(/^\.+/, "") ||
        "xnotes-annotations"
      : settings.sidecarFolder || ".xnotes-studio";
  return normalizePath(`${folder}/${fileName}`);
}

export function sanitizeLoadedDoc(
  raw: unknown,
  notePath: string
): NoteAnnotationDoc {
  const empty = createEmptyAnnotationDoc(notePath);
  if (!raw || typeof raw !== "object") return empty;
  const obj = raw as Record<string, unknown>;
  const ps =
    obj.pageStyle && typeof obj.pageStyle === "object"
      ? {
          ...createEmptyPageStyle(),
          ...(obj.pageStyle as Record<string, unknown>),
        }
      : createEmptyPageStyle();

  return {
    version: typeof obj.version === "number" ? obj.version : 1,
    notePath,
    updatedAt: typeof obj.updatedAt === "number" ? obj.updatedAt : Date.now(),
    strokes: Array.isArray(obj.strokes) ? obj.strokes : [],
    shapes: Array.isArray(obj.shapes) ? obj.shapes : [],
    overlayImages: Array.isArray(obj.overlayImages) ? obj.overlayImages : [],
    inlineBlocks: Array.isArray(obj.inlineBlocks) ? obj.inlineBlocks : [],
    pageStyle: ps as NoteAnnotationDoc["pageStyle"],
  };
}

/**
 * Manages cached loading, debounced saving, rename migration, and delete cleanup
 * of per-note `.xnotes.json` sidecar files using Obsidian's mobile-safe `Vault.adapter`.
 */
export class SidecarStore {
  private cache = new Map<string, NoteAnnotationDoc>();
  private saveTimers = new Map<string, number>();
  private listeners = new Map<string, Set<(doc: NoteAnnotationDoc) => void>>();
  /** Tracks last mapped CM6 document signature per notePath so split panes never double-map shared anchors! */
  private lastMappedSig = new Map<string, string>();

  constructor(
    private readonly app: App,
    private readonly getSettings: () => XNotesSettings,
    private readonly pluginDir: string
  ) {}

  getCached(notePath: string): NoteAnnotationDoc | undefined {
    return this.cache.get(normalizePath(notePath));
  }

  /**
   * Returns true if this note's shared `NoteAnnotationDoc` has ALREADY been mapped
   * to `docSig` (e.g. by another split pane editing the same file). Otherwise records
   * `docSig` and returns false so the caller maps anchors exactly once.
   */
  claimDocMapping(notePath: string, docSig: string): boolean {
    const key = normalizePath(notePath);
    if (this.lastMappedSig.get(key) === docSig) {
      return false;
    }
    this.lastMappedSig.set(key, docSig);
    return true;
  }

  setMappedSig(notePath: string, docSig: string): void {
    this.lastMappedSig.set(normalizePath(notePath), docSig);
  }

  subscribe(
    notePath: string,
    cb: (doc: NoteAnnotationDoc) => void
  ): () => void {
    const key = normalizePath(notePath);
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    set.add(cb);
    return () => {
      set?.delete(cb);
      if (set && set.size === 0) {
        this.listeners.delete(key);
      }
    };
  }

  notify(notePath: string): void {
    const key = normalizePath(notePath);
    const doc = this.cache.get(key);
    if (!doc) return;
    const set = this.listeners.get(key);
    if (!set) return;
    for (const cb of set) {
      try {
        cb(doc);
      } catch (err) {
        console.error("[XNotes Studio] Subscriber error:", err);
      }
    }
  }

  async load(notePath: string): Promise<NoteAnnotationDoc> {
    const key = normalizePath(notePath);
    const existing = this.cache.get(key);
    if (existing) return existing;

    const sidecarPath = computeSidecarPath(
      key,
      this.getSettings(),
      this.pluginDir
    );
    const adapter = this.app.vault.adapter;
    try {
      if (await adapter.exists(sidecarPath)) {
        const text = await adapter.read(sidecarPath);
        const parsed = JSON.parse(text);
        const doc = sanitizeLoadedDoc(parsed, key);
        this.cache.set(key, doc);
        return doc;
      }
    } catch (err) {
      console.error(
        `[XNotes Studio] Failed to load sidecar ${sidecarPath}:`,
        err
      );
    }

    const fresh = createEmptyAnnotationDoc(key);
    this.cache.set(key, fresh);
    return fresh;
  }

  setDoc(notePath: string, doc: NoteAnnotationDoc, persist = true): void {
    const key = normalizePath(notePath);
    doc.notePath = key;
    doc.updatedAt = Date.now();
    this.cache.set(key, doc);
    this.notify(key);
    if (persist) {
      this.scheduleSave(key);
    }
  }

  scheduleSave(notePath: string, delayMs = 350): void {
    const key = normalizePath(notePath);
    const prev = this.saveTimers.get(key);
    if (prev !== undefined) {
      window.clearTimeout(prev);
    }
    const timer = window.setTimeout(() => {
      this.saveTimers.delete(key);
      void this.saveNow(key);
    }, delayMs);
    this.saveTimers.set(key, timer);
  }

  async saveNow(notePath: string): Promise<void> {
    const key = normalizePath(notePath);
    const timer = this.saveTimers.get(key);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      this.saveTimers.delete(key);
    }

    const doc = this.cache.get(key);
    if (!doc) return;

    const sidecarPath = computeSidecarPath(
      key,
      this.getSettings(),
      this.pluginDir
    );
    const adapter = this.app.vault.adapter;

    try {
      if (isDocEmpty(doc)) {
        if (await adapter.exists(sidecarPath)) {
          await adapter.remove(sidecarPath);
        }
        return;
      }

      await this.ensureParentDirs(sidecarPath);
      doc.updatedAt = Date.now();
      const serialized = JSON.stringify(doc);
      await adapter.write(sidecarPath, serialized);
    } catch (err) {
      console.error(
        `[XNotes Studio] Failed to save sidecar ${sidecarPath}:`,
        err
      );
    }
  }

  async flushAll(): Promise<void> {
    const keys = Array.from(this.saveTimers.keys());
    for (const key of keys) {
      await this.saveNow(key);
    }
  }

  async handleRename(file: TAbstractFile, oldPath: string): Promise<void> {
    if (!(file instanceof TFile) || file.extension !== "md") return;
    const oldKey = normalizePath(oldPath);
    const newKey = normalizePath(file.path);
    if (oldKey === newKey) return;

    const settings = this.getSettings();
    const oldSidecar = computeSidecarPath(oldKey, settings, this.pluginDir);
    const newSidecar = computeSidecarPath(newKey, settings, this.pluginDir);
    const adapter = this.app.vault.adapter;

    // Move in-memory cache first
    const cached = this.cache.get(oldKey);
    if (cached) {
      this.cache.delete(oldKey);
      const updated = cloneDoc(cached);
      updated.notePath = newKey;
      this.cache.set(newKey, updated);
    }

    // Move subscribers
    const subs = this.listeners.get(oldKey);
    if (subs) {
      this.listeners.delete(oldKey);
      this.listeners.set(newKey, subs);
    }

    try {
      if (await adapter.exists(oldSidecar)) {
        const content = await adapter.read(oldSidecar);
        const parsed = sanitizeLoadedDoc(JSON.parse(content), newKey);
        await this.ensureParentDirs(newSidecar);
        await adapter.write(newSidecar, JSON.stringify(parsed));
        await adapter.remove(oldSidecar);
        if (!cached) {
          this.cache.set(newKey, parsed);
        }
      } else if (cached && !isDocEmpty(cached)) {
        await this.saveNow(newKey);
      }
    } catch (err) {
      console.error("[XNotes Studio] Failed to migrate sidecar on rename:", err);
    }
  }

  async handleDelete(file: TAbstractFile): Promise<void> {
    if (!(file instanceof TFile) || file.extension !== "md") return;
    const key = normalizePath(file.path);
    const timer = this.saveTimers.get(key);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      this.saveTimers.delete(key);
    }
    this.cache.delete(key);
    this.listeners.delete(key);
    this.lastMappedSig.delete(key);

    const sidecarPath = computeSidecarPath(
      key,
      this.getSettings(),
      this.pluginDir
    );
    try {
      if (await this.app.vault.adapter.exists(sidecarPath)) {
        await this.app.vault.adapter.remove(sidecarPath);
      }
    } catch (err) {
      console.error("[XNotes Studio] Failed to delete sidecar:", err);
    }
  }

  /** Save a pasted/picked image binary cleanly into the vault's attachment folder. */
  async saveAttachmentImage(
    binary: ArrayBuffer,
    sourceNotePath: string,
    ext = "png"
  ): Promise<TFile> {
    const cleanExt = ext.replace(/^\./, "").toLowerCase() || "png";
    const stamp = new Date()
      .toISOString()
      .replace(/[-:T.Z]/g, "")
      .slice(0, 14);
    const rand = Math.random().toString(36).slice(2, 6);
    const filename = `xnotes-img-${stamp}-${rand}.${cleanExt}`;
    const targetPath = await this.app.fileManager.getAvailablePathForAttachment(
      filename,
      sourceNotePath
    );
    return await this.app.vault.createBinary(
      normalizePath(targetPath),
      binary
    );
  }

  /** Resolve a vault-relative image path to a mobile/desktop-safe WebView resource URL. */
  resolveImageUrl(imagePath: string): string | null {
    const norm = normalizePath(imagePath);
    const file = this.app.vault.getAbstractFileByPath(norm);
    if (file instanceof TFile) {
      return this.app.vault.getResourcePath(file);
    }
    return null;
  }

  dispose(): void {
    for (const timer of this.saveTimers.values()) {
      window.clearTimeout(timer);
    }
    this.saveTimers.clear();
    this.listeners.clear();
  }

  private async ensureParentDirs(filePath: string): Promise<void> {
    const parts = normalizePath(filePath).split("/");
    parts.pop();
    if (parts.length === 0) return;
    let acc = "";
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      if (!(await this.app.vault.adapter.exists(acc))) {
        try {
          await this.app.vault.adapter.mkdir(acc);
        } catch {
          // Concurrent mkdir race is harmless
        }
      }
    }
  }
}
