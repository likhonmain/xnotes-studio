import { App, Modal } from "obsidian";

export interface TocHeadingEntry {
  level: number;
  text: string;
  lineNumber: number; // 1-based
  pageEstimate: number;
}

/** Extracts Markdown headings (`#`–`######`) ignoring fenced code blocks. */
export function extractMarkdownHeadings(
  markdownText: string,
  totalLines: number,
  totalPages: number
): TocHeadingEntry[] {
  const lines = markdownText.split("\n");
  const out: TocHeadingEntry[] = [];
  let inFence = false;
  let fenceChar = "";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceChar = fenceMatch[1][0];
      } else if (fenceMatch[1][0] === fenceChar) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;

    const h = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (!h) continue;
    const lineNumber = i + 1;
    const ratio = totalLines > 1 ? i / (totalLines - 1) : 0;
    const pageEstimate = Math.max(
      1,
      Math.min(totalPages, Math.floor(ratio * totalPages) + 1)
    );
    out.push({
      level: h[1].length,
      text: h[2].replace(/<[^>]+>/g, "").trim(),
      lineNumber,
      pageEstimate,
    });
  }
  return out;
}

/** Auto-generated Markdown Table of Contents modal with 1-tap heading & page jump. */
export class TocModal extends Modal {
  constructor(
    app: App,
    private readonly entries: TocHeadingEntry[],
    private readonly onJumpLine: (lineNumber: number) => void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("xnotes-toc-modal");
    contentEl.createEl("h3", { text: "Table of Contents" });

    if (this.entries.length === 0) {
      contentEl.createDiv({
        cls: "xnotes-muted-hint",
        text: "No Markdown headings (# .. ######) found in this note.",
      });
      return;
    }

    const list = contentEl.createDiv({ cls: "xnotes-toc-list" });
    for (const entry of this.entries) {
      const btn = list.createEl("button", {
        cls: `xnotes-toc-item xnotes-toc-lvl-${entry.level}`,
        attr: { type: "button" },
      });
      btn.style.paddingLeft = `${10 + (entry.level - 1) * 14}px`;
      btn.createSpan({ cls: "xnotes-toc-text", text: entry.text });
      btn.createSpan({
        cls: "xnotes-toc-page",
        text: `p.${entry.pageEstimate}`,
      });
      btn.addEventListener("click", () => {
        this.close();
        this.onJumpLine(entry.lineNumber);
      });
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
