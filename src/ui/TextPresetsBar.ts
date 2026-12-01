import { App, Modal } from "obsidian";
import { DEFAULT_TEXT_STYLE_PRESETS } from "../core/settings";
import { generateId, TextAlignValue, TextStylePreset } from "../core/types";
import { contrastInkForPaper } from "../markdown/AiMarkdownNormalizer";
import { setSafeIcon } from "./icons";

const QUICK_TEXT_COLORS = [
  "#1c1c1c",
  "#d32f2f",
  "#1976d2",
  "#2e7d32",
  "#e65100",
  "#7b1fa2",
  "#607d8b",
];

const QUICK_BG_COLORS = [
  "#fff176",
  "#c8e6c9",
  "#bbdefb",
  "#f8bbd0",
  "#ffe0b2",
  "#e1bee7",
];

const QUICK_SIZES = [10, 12, 14, 16, 18, 22];

/** Modal for creating or editing a customizable TextStylePreset (with "Default = null" chips). */
export class PresetEditorModal extends Modal {
  private draft: TextStylePreset;

  constructor(
    app: App,
    existing: TextStylePreset | null,
    private readonly onSave: (preset: TextStylePreset) => void,
    private readonly onDelete?: (id: string) => void
  ) {
    super(app);
    this.draft = existing
      ? { ...existing }
      : {
          id: generateId("preset"),
          name: "",
          sizePt: null,
          textColor: null,
          backgroundColor: null,
          align: null,
          bold: null,
          italic: null,
        };
  }

  onOpen(): void {
    this.render();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("xnotes-preset-modal");

    contentEl.createEl("h3", {
      text: this.onDelete ? "Edit Style Preset" : "New Style Preset",
    });

    // Live preview banner
    const previewWrap = contentEl.createDiv({ cls: "xnotes-preset-preview" });
    const previewSpan = previewWrap.createSpan({
      text: this.draft.name.trim() || "Sample study line — $E = mc^2$",
    });
    if (this.draft.textColor) previewSpan.style.color = this.draft.textColor;
    if (this.draft.backgroundColor) {
      previewSpan.style.backgroundColor = this.draft.backgroundColor;
      previewSpan.style.padding = "2px 6px";
      previewSpan.style.borderRadius = "4px";
    }
    if (this.draft.sizePt) previewSpan.style.fontSize = `${this.draft.sizePt}pt`;
    if (this.draft.bold === true) previewSpan.style.fontWeight = "700";
    if (this.draft.italic === true) previewSpan.style.fontStyle = "italic";
    if (this.draft.align) previewWrap.style.textAlign = this.draft.align;

    // Name input
    const nameRow = contentEl.createDiv({ cls: "xnotes-field-row" });
    nameRow.createEl("label", { text: "Preset name" });
    const nameInput = nameRow.createEl("input", {
      type: "text",
      value: this.draft.name,
      attr: { placeholder: "e.g. Definition, Warning, Important" },
    });
    nameInput.addEventListener("input", () => {
      this.draft.name = nameInput.value;
      previewSpan.textContent =
        this.draft.name.trim() || "Sample study line — $E = mc^2$";
    });

    // Text color section
    this.renderColorSection(
      contentEl,
      "Text color",
      this.draft.textColor,
      QUICK_TEXT_COLORS,
      (val) => {
        this.draft.textColor = val;
        this.render();
      }
    );

    // Background highlight color section
    this.renderColorSection(
      contentEl,
      "Highlight background",
      this.draft.backgroundColor,
      QUICK_BG_COLORS,
      (val) => {
        this.draft.backgroundColor = val;
        this.render();
      }
    );

    // Font size section
    const sizeSec = contentEl.createDiv({ cls: "xnotes-field-sec" });
    sizeSec.createDiv({ cls: "xnotes-field-label", text: "Font size (pt)" });
    const sizeChips = sizeSec.createDiv({ cls: "xnotes-chip-row" });
    const defSizeBtn = sizeChips.createEl("button", {
      text: "Default",
      cls: `clickable-icon xnotes-chip ${this.draft.sizePt === null ? "is-active" : ""}`,
      attr: { type: "button" },
    });
    defSizeBtn.addEventListener("click", () => {
      this.draft.sizePt = null;
      this.render();
    });
    for (const sz of QUICK_SIZES) {
      const btn = sizeChips.createEl("button", {
        text: `${sz}`,
        cls: `clickable-icon xnotes-chip ${this.draft.sizePt === sz ? "is-active" : ""}`,
        attr: { type: "button" },
      });
      btn.addEventListener("click", () => {
        this.draft.sizePt = sz;
        this.render();
      });
    }

    // Bold & Italic tri-state toggles (Default / On / Off)
    const styleSec = contentEl.createDiv({ cls: "xnotes-field-sec" });
    styleSec.createDiv({ cls: "xnotes-field-label", text: "Weight & style" });
    const styleRow = styleSec.createDiv({ cls: "xnotes-chip-row" });

    const boldLabel =
      this.draft.bold === null
        ? "Bold: Default"
        : this.draft.bold
          ? "Bold: On"
          : "Bold: Off";
    const boldBtn = styleRow.createEl("button", {
      text: boldLabel,
      cls: `clickable-icon xnotes-chip ${this.draft.bold !== null ? "is-active" : ""}`,
      attr: { type: "button" },
    });
    boldBtn.addEventListener("click", () => {
      this.draft.bold =
        this.draft.bold === null ? true : this.draft.bold ? false : null;
      this.render();
    });

    const italicLabel =
      this.draft.italic === null
        ? "Italic: Default"
        : this.draft.italic
          ? "Italic: On"
          : "Italic: Off";
    const italicBtn = styleRow.createEl("button", {
      text: italicLabel,
      cls: `clickable-icon xnotes-chip ${this.draft.italic !== null ? "is-active" : ""}`,
      attr: { type: "button" },
    });
    italicBtn.addEventListener("click", () => {
      this.draft.italic =
        this.draft.italic === null ? true : this.draft.italic ? false : null;
      this.render();
    });

    // Alignment
    const alignSec = contentEl.createDiv({ cls: "xnotes-field-sec" });
    alignSec.createDiv({ cls: "xnotes-field-label", text: "Alignment" });
    const alignRow = alignSec.createDiv({ cls: "xnotes-chip-row" });
    const alignOpts: Array<{ label: string; val: TextAlignValue | null }> = [
      { label: "Default", val: null },
      { label: "Left", val: "left" },
      { label: "Center", val: "center" },
      { label: "Right", val: "right" },
      { label: "Justify", val: "justify" },
    ];
    for (const opt of alignOpts) {
      const btn = alignRow.createEl("button", {
        text: opt.label,
        cls: `clickable-icon xnotes-chip ${this.draft.align === opt.val ? "is-active" : ""}`,
        attr: { type: "button" },
      });
      btn.addEventListener("click", () => {
        this.draft.align = opt.val;
        this.render();
      });
    }

    // Footer
    const footer = contentEl.createDiv({ cls: "xnotes-modal-footer" });
    if (this.onDelete) {
      const delBtn = footer.createEl("button", {
        text: "Delete",
        cls: "mod-warning",
        attr: { type: "button" },
      });
      delBtn.addEventListener("click", () => {
        this.onDelete?.(this.draft.id);
        this.close();
      });
    }
    footer.createDiv({ cls: "xnotes-spacer-flex" });
    const cancelBtn = footer.createEl("button", {
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.close());
    const saveBtn = footer.createEl("button", {
      text: "Save",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    saveBtn.addEventListener("click", () => {
      const finalName = this.draft.name.trim() || "Custom";
      this.onSave({ ...this.draft, name: finalName });
      this.close();
    });
  }

  private renderColorSection(
    parent: HTMLElement,
    label: string,
    current: string | null,
    swatches: string[],
    onPick: (color: string | null) => void
  ): void {
    const sec = parent.createDiv({ cls: "xnotes-field-sec" });
    sec.createDiv({ cls: "xnotes-field-label", text: label });
    const row = sec.createDiv({ cls: "xnotes-chip-row" });

    const defBtn = row.createEl("button", {
      text: "Default",
      cls: `clickable-icon xnotes-chip ${current === null ? "is-active" : ""}`,
      attr: { type: "button" },
    });
    defBtn.addEventListener("click", () => onPick(null));

    for (const hex of swatches) {
      const sw = row.createEl("button", {
        cls: `clickable-icon xnotes-swatch-btn ${current?.toLowerCase() === hex.toLowerCase() ? "is-active" : ""}`,
        attr: { type: "button", title: hex },
      });
      sw.style.setProperty("background-color", hex, "important");
      sw.addEventListener("click", () => onPick(hex));
    }

    const custom = row.createEl("input", {
      type: "color",
      cls: "xnotes-color-input",
      value: current || "#1976d2",
      attr: { title: "Custom color" },
    });
    custom.addEventListener("change", () => onPick(custom.value));
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Modal for reordering, editing, deleting, and resetting TextStylePresets. */
export class PresetManagerModal extends Modal {
  constructor(
    app: App,
    private readonly getPresets: () => TextStylePreset[],
    private readonly onUpdateAll: (next: TextStylePreset[]) => void
  ) {
    super(app);
  }

  onOpen(): void {
    this.render();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("xnotes-preset-manager-modal");
    contentEl.createEl("h3", { text: "Manage Text Style Presets" });

    const presets = this.getPresets();
    const list = contentEl.createDiv({ cls: "xnotes-preset-mgr-list" });

    if (presets.length === 0) {
      list.createDiv({
        cls: "xnotes-muted-hint",
        text: "No presets yet. Tap Add Preset or Reset Defaults.",
      });
    }

    presets.forEach((preset, idx) => {
      const row = list.createDiv({ cls: "xnotes-preset-mgr-row" });
      const label = row.createSpan({
        cls: "xnotes-preset-mgr-name",
        text: preset.name,
      });
      if (preset.textColor) label.style.color = preset.textColor;
      if (preset.backgroundColor) {
        label.style.backgroundColor = preset.backgroundColor;
        label.style.padding = "1px 6px";
        label.style.borderRadius = "4px";
      }
      if (preset.bold) label.style.fontWeight = "700";

      const actions = row.createDiv({ cls: "xnotes-preset-mgr-actions" });

      const upBtn = actions.createEl("button", {
        cls: "clickable-icon",
        attr: { type: "button", title: "Move up" },
      });
      setSafeIcon(upBtn, "chevron-up");
      upBtn.disabled = idx === 0;
      upBtn.addEventListener("click", () => {
        if (idx === 0) return;
        const copy = presets.map((p) => ({ ...p }));
        [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
        this.onUpdateAll(copy);
        this.render();
      });

      const downBtn = actions.createEl("button", {
        cls: "clickable-icon",
        attr: { type: "button", title: "Move down" },
      });
      setSafeIcon(downBtn, "chevron-down");
      downBtn.disabled = idx === presets.length - 1;
      downBtn.addEventListener("click", () => {
        if (idx >= presets.length - 1) return;
        const copy = presets.map((p) => ({ ...p }));
        [copy[idx], copy[idx + 1]] = [copy[idx + 1], copy[idx]];
        this.onUpdateAll(copy);
        this.render();
      });

      const editBtn = actions.createEl("button", {
        cls: "clickable-icon",
        attr: { type: "button", title: "Edit" },
      });
      setSafeIcon(editBtn, "pencil");
      editBtn.addEventListener("click", () => {
        new PresetEditorModal(
          this.app,
          preset,
          (saved) => {
            const copy = presets.map((p) => (p.id === saved.id ? saved : p));
            this.onUpdateAll(copy);
            this.render();
          },
          (delId) => {
            this.onUpdateAll(presets.filter((p) => p.id !== delId));
            this.render();
          }
        ).open();
      });

      const delBtn = actions.createEl("button", {
        cls: "clickable-icon",
        attr: { type: "button", title: "Delete" },
      });
      setSafeIcon(delBtn, "trash-2");
      delBtn.addEventListener("click", () => {
        this.onUpdateAll(presets.filter((p) => p.id !== preset.id));
        this.render();
      });
    });

    const footer = contentEl.createDiv({ cls: "xnotes-modal-footer" });
    const resetBtn = footer.createEl("button", {
      text: "Reset Defaults",
      attr: { type: "button" },
    });
    resetBtn.addEventListener("click", () => {
      this.onUpdateAll(DEFAULT_TEXT_STYLE_PRESETS.map((p) => ({ ...p })));
      this.render();
    });

    footer.createDiv({ cls: "xnotes-spacer-flex" });

    const addBtn = footer.createEl("button", {
      text: "+ Add Preset",
      cls: "mod-cta",
      attr: { type: "button" },
    });
    addBtn.addEventListener("click", () => {
      new PresetEditorModal(this.app, null, (created) => {
        this.onUpdateAll([...this.getPresets(), created]);
        this.render();
      }).open();
    });

    const closeBtn = footer.createEl("button", {
      text: "Done",
      attr: { type: "button" },
    });
    closeBtn.addEventListener("click", () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * Floating horizontal style-presets strip (XNotes MD Phase 10).
 * Never steals keyboard focus (`pointerdown` `preventDefault`).
 */
export class TextPresetsBar {
  readonly el: HTMLElement;
  private longPressTimer = 0;

  constructor(
    parent: HTMLElement,
    private readonly app: App,
    private readonly callbacks: {
      getPresets: () => TextStylePreset[];
      onApplyPreset: (preset: TextStylePreset) => void;
      onUpdatePresets: (next: TextStylePreset[]) => void;
    }
  ) {
    this.el = parent.createDiv({ cls: "xnotes-presets-bar" });
    this.el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    this.render();
  }

  render(): void {
    this.el.empty();
    const presets = this.callbacks.getPresets();

    for (const preset of presets) {
      const chip = this.el.createEl("button", {
        cls: "clickable-icon xnotes-preset-chip",
        text: preset.name,
        attr: {
          type: "button",
          title: `${preset.name} (tap to apply, long-press or right-click to edit)`,
        },
      });
      if (preset.backgroundColor) {
        chip.style.setProperty("background-color", preset.backgroundColor, "important");
        chip.style.setProperty(
          "color",
          preset.textColor || contrastInkForPaper(preset.backgroundColor),
          "important"
        );
      } else if (preset.textColor) {
        chip.style.setProperty("color", preset.textColor, "important");
      }
      if (preset.bold === true) chip.style.setProperty("font-weight", "700", "important");
      if (preset.italic === true) chip.style.fontStyle = "italic";

      let longPressed = false;
      chip.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        longPressed = false;
        window.clearTimeout(this.longPressTimer);
        this.longPressTimer = window.setTimeout(() => {
          longPressed = true;
          this.openEditor(preset);
        }, 520);
      });
      chip.addEventListener("pointerup", () => {
        window.clearTimeout(this.longPressTimer);
      });
      chip.addEventListener("pointercancel", () => {
        window.clearTimeout(this.longPressTimer);
      });
      chip.addEventListener("pointerleave", () => {
        window.clearTimeout(this.longPressTimer);
      });
      chip.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        window.clearTimeout(this.longPressTimer);
        this.openEditor(preset);
      });
      chip.addEventListener("click", (e) => {
        e.stopPropagation();
        if (longPressed) return;
        this.callbacks.onApplyPreset(preset);
      });
    }

    if (presets.length > 0) {
      this.el.createDiv({ cls: "xnotes-bar-sep" });
    }

    const addBtn = this.el.createEl("button", {
      cls: "clickable-icon xnotes-preset-icon-btn",
      attr: { type: "button", title: "New style preset" },
    });
    setSafeIcon(addBtn, "plus");
    addBtn.addEventListener("pointerdown", (e) => e.preventDefault());
    addBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      new PresetEditorModal(this.app, null, (created) => {
        this.callbacks.onUpdatePresets([...this.callbacks.getPresets(), created]);
        this.render();
      }).open();
    });

    const mgrBtn = this.el.createEl("button", {
      cls: "clickable-icon xnotes-preset-icon-btn",
      attr: { type: "button", title: "Manage style presets" },
    });
    setSafeIcon(mgrBtn, "pencil");
    mgrBtn.addEventListener("pointerdown", (e) => e.preventDefault());
    mgrBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      new PresetManagerModal(
        this.app,
        this.callbacks.getPresets,
        (next) => {
          this.callbacks.onUpdatePresets(next);
          this.render();
        }
      ).open();
    });
  }

  private openEditor(preset: TextStylePreset): void {
    new PresetEditorModal(
      this.app,
      preset,
      (saved) => {
        const next = this.callbacks
          .getPresets()
          .map((p) => (p.id === saved.id ? saved : p));
        this.callbacks.onUpdatePresets(next);
        this.render();
      },
      (delId) => {
        this.callbacks.onUpdatePresets(
          this.callbacks.getPresets().filter((p) => p.id !== delId)
        );
        this.render();
      }
    ).open();
  }

  setVisible(visible: boolean): void {
    this.el.toggleClass("is-hidden", !visible);
  }

  destroy(): void {
    window.clearTimeout(this.longPressTimer);
    this.el.remove();
  }
}
