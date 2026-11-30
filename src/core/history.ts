import { cloneDoc, NoteAnnotationDoc } from "./types";

export interface HistorySnapshot {
  label: string;
  doc: NoteAnnotationDoc;
  timestamp: number;
}

/**
 * Per-note Undo/Redo stack for all XNotes Studio mutations (strokes, shapes,
 * erasures, lasso moves/resizes/recolors, images, writing spaces, pin/unpin,
 * and page styles). Bounded to prevent unbounded memory growth on mobile tablets.
 */
export class AnnotationHistory {
  private undoStack: HistorySnapshot[] = [];
  private redoStack: HistorySnapshot[] = [];
  private readonly maxDepth: number;

  constructor(maxDepth = 80) {
    this.maxDepth = Math.max(10, maxDepth);
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoCount(): number {
    return this.undoStack.length;
  }

  get redoCount(): number {
    return this.redoStack.length;
  }

  /** Capture a pre-mutation snapshot before applying an edit to `doc`. */
  push(doc: NoteAnnotationDoc, label: string): void {
    this.undoStack.push({
      label,
      doc: cloneDoc(doc),
      timestamp: Date.now(),
    });
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  /** Undo the most recent mutation, returning the restored document (or null if empty). */
  undo(currentDoc: NoteAnnotationDoc): NoteAnnotationDoc | null {
    const prev = this.undoStack.pop();
    if (!prev) return null;
    this.redoStack.push({
      label: prev.label,
      doc: cloneDoc(currentDoc),
      timestamp: Date.now(),
    });
    return cloneDoc(prev.doc);
  }

  /** Redo the most recently undone mutation, returning the restored document (or null if empty). */
  redo(currentDoc: NoteAnnotationDoc): NoteAnnotationDoc | null {
    const next = this.redoStack.pop();
    if (!next) return null;
    this.undoStack.push({
      label: next.label,
      doc: cloneDoc(currentDoc),
      timestamp: Date.now(),
    });
    return cloneDoc(next.doc);
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}
