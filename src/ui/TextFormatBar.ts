import { TextAlignValue } from "../core/types";
import { setSafeIcon } from "./icons";

export interface TextFormatBarActions {
  onBold: () => void;
  onItalic: () => void;
  onUnderline: () => void;
  onStrike: () => void;
  onHighlight: () => void;
  onInlineCode: () => void;
  onInlineMath: () => void;
  onDisplayMath: () => void;
  onHeading: (level: number) => void;
  onTextColor: (color: string | null) => void;
  onBgColor: (color: string | null) => void;
  onAlign: (align: TextAlignValue) => void;
  onList: (kind: "bullet" | "ordered" | "task" | "quote" | "callout") => void;
  onScaleStep: (delta: number) => void;
  onPasteAiMarkdown: () => void;
  onInsertWritingSpace: () => void;
  onInsertImage: (mode: "inline" | "overlay") => void;
  onSelectAll: () => void;
  onCopyMarkdown: () => void;
  onToggleStylePopover: (anchorBtn: HTMLElement) => void;
}

const TEXT_SWATCHES = [
  "#1c1c1c",
  "#d32f2f",
  "#1976d2",
  "#2e7d32",
  "#e65100",
  "#7b1fa2",
  "#0284c7",
  "#64748b",
];

const BG_SWATCHES = [
  "#fff176",
  "#c8e6c9",
  "#bbdefb",
  "#f8bbd0",
  "#ffe0b2",
  "#e1bee7",
];

/**
 * Keyboard-safe floating bottom Text Format Bar (ported from XNotes MD Phases 2, 4, 5, 10).
 * Every button and popup calls `e.preventDefault()` on `pointerdown` so tapping formatting
 * tools NEVER collapses the Samsung soft keyboard on Galaxy Tab S9!
 */
export class TextFormatBar {
  readonly el: HTMLElement;
  private activePopover: HTMLElement | null = null;
  private activePopoverName: string | null = null;

  constructor(
    parent: HTMLElement,
    private readonly actions: TextFormatBarActions
  ) {
    this.el = parent.createDiv({ cls: "xnotes-format-bar" });
    this.el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    this.build();
  }

  private build(): void {
    const strip = this.el.createDiv({ cls: "xnotes-format-strip" });

    // 1-tap AI Markdown Paste
    const pasteMdBtn = this.makeBtn(strip, "Paste AI MD", "clipboard-paste", () =>
      this.actions.onPasteAiMarkdown()
    );
    pasteMdBtn.addClass("xnotes-fmt-accent");

    this.sep(strip);

    // Core inline Markdown toggles
    this.makeTextBtn(strip, "B", "Bold (**)", "xnotes-fmt-bold", () =>
      this.actions.onBold()
    );
    this.makeTextBtn(strip, "I", "Italic (*)", "xnotes-fmt-italic", () =>
      this.actions.onItalic()
    );
    this.makeTextBtn(strip, "U", "Underline", "xnotes-fmt-underline", () =>
      this.actions.onUnderline()
    );
    this.makeTextBtn(strip, "S", "Strikethrough (~~)", "xnotes-fmt-strike", () =>
      this.actions.onStrike()
    );
    this.makeBtn(strip, "Highlight (==)", "highlighter", () =>
      this.actions.onHighlight()
    );
    this.makeBtn(strip, "Inline code (`)", "code", () =>
      this.actions.onInlineCode()
    );
    this.makeTextBtn(strip, "$", "Inline LaTeX ($...$)", "xnotes-fmt-math", () =>
      this.actions.onInlineMath()
    );
    this.makeTextBtn(strip, "$$", "Display LaTeX ($$...$$)", "xnotes-fmt-math", () =>
      this.actions.onDisplayMath()
    );

    this.sep(strip);

    // Text color popover
    const colorBtn = this.makeBtn(strip, "Text color", "palette", () =>
      this.toggleColorPopover("text-color", colorBtn, TEXT_SWATCHES, (c) =>
        this.actions.onTextColor(c)
      )
    );

    // Highlight background color popover
    const bgBtn = this.makeBtn(strip, "Text highlight color", "paint-bucket", () =>
      this.toggleColorPopover("bg-color", bgBtn, BG_SWATCHES, (c) =>
        this.actions.onBgColor(c)
      )
    );

    // Heading popover
    const hBtn = this.makeTextBtn(strip, "H", "Heading level", "", () =>
      this.toggleHeadingPopover(hBtn)
    );

    // Alignment popover
    const alignBtn = this.makeBtn(strip, "Alignment", "align-left", () =>
      this.toggleAlignPopover(alignBtn)
    );

    // Lists popover
    const listBtn = this.makeBtn(strip, "Lists & blocks", "list", () =>
      this.toggleListPopover(listBtn)
    );

    this.sep(strip);

    // Proportional font size stepping (- / +)
    this.makeTextBtn(strip, "A-", "Decrease note font scale", "", () =>
      this.actions.onScaleStep(-0.08)
    );
    this.makeTextBtn(strip, "A+", "Increase note font scale", "", () =>
      this.actions.onScaleStep(0.08)
    );

    this.sep(strip);

    // Writing Space & Images
    this.makeBtn(strip, "Insert Writing Space", "between-horizontal-start", () =>
      this.actions.onInsertWritingSpace()
    );
    this.makeBtn(strip, "Insert Push-Text Image", "image-plus", () =>
      this.actions.onInsertImage("inline")
    );
    this.makeBtn(strip, "Insert Overlay Image", "layers", () =>
      this.actions.onInsertImage("overlay")
    );

    this.sep(strip);

    // Select All, Copy MD, Margins & Study Style
    this.makeBtn(strip, "Select all", "text-select", () =>
      this.actions.onSelectAll()
    );
    this.makeBtn(strip, "Copy selection as Markdown", "copy", () =>
      this.actions.onCopyMarkdown()
    );
    const styleBtn = this.makeBtn(strip, "Margins & study typography", "sliders-horizontal", () => {
      this.closePopover();
      this.actions.onToggleStylePopover(styleBtn);
    });
  }

  private makeBtn(
    parent: HTMLElement,
    title: string,
    icon: string,
    onClick: () => void
  ): HTMLButtonElement {
    const btn = parent.createEl("button", {
      cls: "clickable-icon xnotes-fmt-btn",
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

  private makeTextBtn(
    parent: HTMLElement,
    label: string,
    title: string,
    extraCls: string,
    onClick: () => void
  ): HTMLButtonElement {
    const btn = parent.createEl("button", {
      cls: `clickable-icon xnotes-fmt-btn ${extraCls}`,
      text: label,
      attr: { type: "button", title, "aria-label": title },
    });
    btn.addEventListener("pointerdown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  private sep(parent: HTMLElement): void {
    parent.createDiv({ cls: "xnotes-bar-sep" });
  }

  private openPopover(name: string): HTMLElement | null {
    if (this.activePopoverName === name && this.activePopover) {
      this.closePopover();
      return null;
    }
    this.closePopover();
    this.activePopoverName = name;
    const pop = this.el.createDiv({ cls: "xnotes-fmt-popover" });
    pop.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    this.activePopover = pop;
    return pop;
  }

  closePopover(): void {
    if (this.activePopover) {
      this.activePopover.remove();
      this.activePopover = null;
      this.activePopoverName = null;
    }
  }

  private toggleColorPopover(
    name: string,
    _btn: HTMLElement,
    swatches: string[],
    onPick: (c: string | null) => void
  ): void {
    const pop = this.openPopover(name);
    if (!pop) return;

    const row = pop.createDiv({ cls: "xnotes-chip-row" });
    const clearBtn = row.createEl("button", {
      cls: "clickable-icon xnotes-chip",
      text: "Default",
      attr: { type: "button" },
    });
    clearBtn.addEventListener("pointerdown", (e) => e.preventDefault());
    clearBtn.addEventListener("click", () => {
      onPick(null);
      this.closePopover();
    });

    for (const hex of swatches) {
      const sw = row.createEl("button", {
        cls: "clickable-icon xnotes-swatch-btn",
        attr: { type: "button", title: hex },
      });
      sw.style.setProperty("background-color", hex, "important");
      sw.addEventListener("pointerdown", (e) => e.preventDefault());
      sw.addEventListener("click", () => {
        onPick(hex);
        this.closePopover();
      });
    }
  }

  private toggleHeadingPopover(_btn: HTMLElement): void {
    const pop = this.openPopover("heading");
    if (!pop) return;
    const row = pop.createDiv({ cls: "xnotes-chip-row" });
    const opts = [
      { label: "Body", lvl: 0 },
      { label: "H1", lvl: 1 },
      { label: "H2", lvl: 2 },
      { label: "H3", lvl: 3 },
      { label: "H4", lvl: 4 },
      { label: "H5", lvl: 5 },
      { label: "H6", lvl: 6 },
    ];
    for (const o of opts) {
      const b = row.createEl("button", {
        cls: "clickable-icon xnotes-chip",
        text: o.label,
        attr: { type: "button" },
      });
      b.addEventListener("pointerdown", (e) => e.preventDefault());
      b.addEventListener("click", () => {
        this.actions.onHeading(o.lvl);
        this.closePopover();
      });
    }
  }

  private toggleAlignPopover(_btn: HTMLElement): void {
    const pop = this.openPopover("align");
    if (!pop) return;
    const row = pop.createDiv({ cls: "xnotes-chip-row" });
    const opts: Array<{ label: string; val: TextAlignValue }> = [
      { label: "Left", val: "left" },
      { label: "Center", val: "center" },
      { label: "Right", val: "right" },
      { label: "Justify", val: "justify" },
    ];
    for (const o of opts) {
      const b = row.createEl("button", {
        cls: "clickable-icon xnotes-chip",
        text: o.label,
        attr: { type: "button" },
      });
      b.addEventListener("pointerdown", (e) => e.preventDefault());
      b.addEventListener("click", () => {
        this.actions.onAlign(o.val);
        this.closePopover();
      });
    }
  }

  private toggleListPopover(_btn: HTMLElement): void {
    const pop = this.openPopover("list");
    if (!pop) return;
    const row = pop.createDiv({ cls: "xnotes-chip-row" });
    const opts: Array<{
      label: string;
      kind: "bullet" | "ordered" | "task" | "quote" | "callout";
    }> = [
      { label: "• Bullet", kind: "bullet" },
      { label: "1. Numbered", kind: "ordered" },
      { label: "☑ Task", kind: "task" },
      { label: "> Quote", kind: "quote" },
      { label: "[!NOTE] Callout", kind: "callout" },
    ];
    for (const o of opts) {
      const b = row.createEl("button", {
        cls: "clickable-icon xnotes-chip",
        text: o.label,
        attr: { type: "button" },
      });
      b.addEventListener("pointerdown", (e) => e.preventDefault());
      b.addEventListener("click", () => {
        this.actions.onList(o.kind);
        this.closePopover();
      });
    }
  }

  setVisible(visible: boolean): void {
    this.el.toggleClass("is-hidden", !visible);
    if (!visible) this.closePopover();
  }

  destroy(): void {
    this.closePopover();
    this.el.remove();
  }
}
