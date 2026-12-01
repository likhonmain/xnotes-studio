import { App, Modal } from "obsidian";

/**
 * Centered "Go to page" dialog modeled directly on XNotes MD Phase 10 (`FloatingPageIndicator.kt`).
 * Pre-selects the current page number with `/ total` readout and live range validation.
 */
export class GoToPageModal extends Modal {
  constructor(
    app: App,
    private readonly currentPage: number,
    private readonly totalPages: number,
    private readonly onJump: (page: number) => void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("xnotes-goto-page-modal");

    contentEl.createEl("h3", { text: "Go to page", cls: "xnotes-goto-title" });

    const fieldBox = contentEl.createDiv({ cls: "xnotes-goto-field-box" });
    const row = fieldBox.createDiv({ cls: "xnotes-goto-input-row" });

    const input = row.createEl("input", {
      cls: "xnotes-goto-input",
      type: "text",
      attr: {
        inputmode: "numeric",
        pattern: "[0-9]*",
        value: String(this.currentPage),
        "aria-label": "Page number",
      },
    });
    row.createSpan({
      text: `/ ${this.totalPages}`,
      cls: "xnotes-goto-total",
    });

    const underline = fieldBox.createDiv({ cls: "xnotes-goto-underline" });
    const errEl = contentEl.createDiv({ cls: "xnotes-goto-error" });

    const footer = contentEl.createDiv({ cls: "xnotes-modal-footer" });
    const cancelBtn = footer.createEl("button", { text: "Cancel" });
    const okBtn = footer.createEl("button", { text: "OK", cls: "mod-cta" });

    const validate = (): number | null => {
      const digits = input.value.replace(/[^0-9]/g, "");
      if (digits !== input.value) input.value = digits;
      if (!digits) {
        errEl.textContent = "";
        underline.removeClass("is-error");
        okBtn.disabled = true;
        return null;
      }
      const num = parseInt(digits, 10);
      if (num < 1 || num > this.totalPages) {
        errEl.textContent = `Enter a page between 1 and ${this.totalPages}`;
        underline.addClass("is-error");
        okBtn.disabled = true;
        return null;
      }
      errEl.textContent = "";
      underline.removeClass("is-error");
      okBtn.disabled = false;
      return num;
    };

    const submit = () => {
      const target = validate();
      if (target !== null) {
        this.close();
        this.onJump(target);
      }
    };

    input.addEventListener("input", () => validate());
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      }
    });
    cancelBtn.addEventListener("click", () => this.close());
    okBtn.addEventListener("click", () => submit());

    validate();
    window.setTimeout(() => {
      input.focus();
      input.select();
    }, 40);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/**
 * Notewise / XNotes MD Phase 10 style bottom-left floating page-counter & scale pill:
 *   - Stacked `currentPage / totalPages` (tap -> opens GoToPageModal)
 *   - Hairline divider
 *   - `zoomPercent%` (tap -> resets proportional study scale to 100%, long-press/right-click steps)
 */
export class FloatingPageIndicator {
  readonly el: HTMLElement;
  private curEl: HTMLElement;
  private totalEl: HTMLElement;
  private zoomEl: HTMLElement;
  private currentPage = 1;
  private totalPages = 1;
  private zoomPercent = 100;

  constructor(
    parent: HTMLElement,
    private readonly app: App,
    private readonly callbacks: {
      onJumpToPage: (page: number) => void;
      onResetZoom: () => void;
    }
  ) {
    this.el = parent.createDiv({ cls: "xnotes-page-pill" });
    this.el.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
    });

    const pageBtn = this.el.createEl("button", {
      cls: "clickable-icon xnotes-page-pill-fraction",
      attr: { type: "button", title: "Go to page" },
    });
    this.curEl = pageBtn.createSpan({
      cls: "xnotes-page-pill-cur",
      text: "1",
    });
    pageBtn.createSpan({ cls: "xnotes-page-pill-bar" });
    this.totalEl = pageBtn.createSpan({
      cls: "xnotes-page-pill-total",
      text: "1",
    });
    pageBtn.addEventListener("pointerdown", (e) => e.preventDefault());
    pageBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      new GoToPageModal(
        this.app,
        this.currentPage,
        this.totalPages,
        (target) => this.callbacks.onJumpToPage(target)
      ).open();
    });

    this.el.createDiv({ cls: "xnotes-page-pill-divider" });

    const zoomBtn = this.el.createEl("button", {
      cls: "clickable-icon xnotes-page-pill-zoom",
      attr: { type: "button", title: "Reset text scale to 100%" },
    });
    this.zoomEl = zoomBtn.createSpan({ text: "100%" });
    zoomBtn.addEventListener("pointerdown", (e) => e.preventDefault());
    zoomBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.callbacks.onResetZoom();
    });
  }

  update(currentPage: number, totalPages: number, fontScale: number): void {
    this.totalPages = Math.max(1, totalPages);
    this.currentPage = Math.max(1, Math.min(currentPage, this.totalPages));
    this.zoomPercent = Math.round(fontScale * 100);
    this.curEl.textContent = String(this.currentPage);
    this.totalEl.textContent = String(this.totalPages);
    this.zoomEl.textContent = `${this.zoomPercent}%`;
  }

  setVisible(visible: boolean): void {
    this.el.toggleClass("is-hidden", !visible);
  }

  setBottomOffset(px: number): void {
    this.el.style.bottom = `${px}px`;
  }

  destroy(): void {
    this.el.remove();
  }
}
