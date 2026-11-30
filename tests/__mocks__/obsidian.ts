/** Lightweight runtime stub for Obsidian APIs during Vitest unit/integration tests. */
export function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/+|\/+$/g, "");
}

export function setIcon(el: HTMLElement, iconId: string): void {
  el.dataset.icon = iconId;
}

export class Notice {
  constructor(public message: string) {}
}

export class Modal {
  contentEl: HTMLElement;
  constructor(public app: unknown) {
    this.contentEl = document.createElement("div");
  }
  open(): void {}
  close(): void {}
}

export class FuzzySuggestModal<T> extends Modal {
  setPlaceholder(_s: string): void {}
  getItems(): T[] {
    return [];
  }
  getItemText(_item: T): string {
    return "";
  }
  onChooseItem(_item: T): void {}
}

export class Plugin {}
export class PluginSettingTab {
  containerEl = document.createElement("div");
  constructor(public app: unknown, public plugin: unknown) {}
}
export class Setting {
  constructor(_el: HTMLElement) {}
}
export class TAbstractFile {
  path = "";
}
export class TFile extends TAbstractFile {
  extension = "md";
  basename = "";
}
export class MarkdownView {}
