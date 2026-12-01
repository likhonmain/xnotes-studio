import { EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";
import {
  MarkdownView,
  Notice,
  Plugin,
  WorkspaceLeaf,
} from "obsidian";
import { DEFAULT_SETTINGS, mergeSettings } from "./core/settings";
import { SidecarStore } from "./core/storage";
import { ToolId, XNotesSettings } from "./core/types";
import {
  getViewDocChangeHandler,
  inlineBlocksField,
  xnotesEditableCompartment,
} from "./editor/InlineBlockWidgets";
import { NoteController } from "./editor/NoteController";
import { GoToPageModal } from "./ui/FloatingPageIndicator";
import { XNotesSettingTab } from "./ui/SettingsTab";

export default class XNotesStudioPlugin extends Plugin {
  settings: XNotesSettings = { ...DEFAULT_SETTINGS };
  private store!: SidecarStore;
  private controllers = new Map<WorkspaceLeaf, NoteController>();
  private readingNotifyTimer = 0;

  async onload(): Promise<void> {
    this.settings = mergeSettings(await this.loadData());

    const pluginDir =
      this.manifest.dir ||
      `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    this.store = new SidecarStore(this.app, () => this.settings, pluginDir);

    // 1. Register CodeMirror 6 extensions (block widgets StateField + live geometry/doc bridge)
    const notifyViewGeometry = (cmView: EditorView) => {
      for (const ctrl of this.controllers.values()) {
        const ed = ctrl.view.editor as unknown as { cm?: EditorView } | null;
        if (ed?.cm === cmView) {
          ctrl.onCMGeometryChanged();
        }
      }
    };

    const syncPlugin = ViewPlugin.fromClass(
      class {
        update(update: ViewUpdate): void {
          if (update.docChanged) {
            getViewDocChangeHandler(update.view)?.(
              update.changes,
              update.startState.doc,
              update.state.doc
            );
          }
          if (
            update.geometryChanged ||
            update.viewportChanged ||
            update.focusChanged
          ) {
            notifyViewGeometry(update.view);
          }
        }
      }
    );

    this.registerEditorExtension([
      xnotesEditableCompartment.of(EditorView.editable.of(true)),
      inlineBlocksField,
      syncPlugin,
    ]);

    // 2. Register Reading View post-processor stamping exact source line ranges
    this.registerMarkdownPostProcessor((el, ctx) => {
      const child =
        el.firstElementChild instanceof HTMLElement
          ? el.firstElementChild
          : null;
      const info =
        ctx.getSectionInfo(el) ?? (child ? ctx.getSectionInfo(child) : null);
      if (info) {
        el.dataset.xnotesLineStart = String(info.lineStart);
        el.dataset.xnotesLineEnd = String(info.lineEnd);
        if (child) {
          child.dataset.xnotesLineStart = String(info.lineStart);
          child.dataset.xnotesLineEnd = String(info.lineEnd);
        }
      }
      window.clearTimeout(this.readingNotifyTimer);
      this.readingNotifyTimer = window.setTimeout(() => {
        for (const ctrl of this.controllers.values()) {
          if (ctrl.isReadingMode) {
            ctrl.onReadingViewPostProcessed();
          }
        }
      }, 60);
    });

    // 3. Vault lifecycle hooks (keep sidecar annotations synced on note rename/delete)
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        void this.store.handleRename(file, oldPath);
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        void this.store.handleDelete(file);
      })
    );

    // 4. Workspace lifecycle hooks (attach/detach NoteController on open MarkdownViews)
    this.registerEvent(
      this.app.workspace.on("layout-change", () => this.syncOpenViews())
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => this.syncOpenViews())
    );
    this.registerEvent(
      this.app.workspace.on("file-open", () => this.syncOpenViews())
    );

    // 4b. Editor context menu (Android long-press & Desktop right-click)
    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, _editor, info) => {
        const ctrl =
          info instanceof MarkdownView
            ? this.controllers.get(info.leaf)
            : this.getActiveController();
        if (!ctrl) return;
        menu.addSeparator();
        menu.addItem((item) =>
          item
            .setTitle("XNotes: Paste & normalize AI Markdown")
            .setIcon("clipboard-paste")
            .onClick(() => void ctrl.pasteAiMarkdown())
        );
        menu.addItem((item) =>
          item
            .setTitle("XNotes: Insert writing space here")
            .setIcon("between-horizontal-start")
            .onClick(() => ctrl.insertWritingSpace())
        );
        menu.addItem((item) =>
          item
            .setTitle("XNotes: Insert image (Push text)")
            .setIcon("image-plus")
            .onClick(() => void ctrl.insertImageFromDevice("inline"))
        );
        menu.addItem((item) =>
          item
            .setTitle("XNotes: Insert image (Overlay)")
            .setIcon("layers")
            .onClick(() => void ctrl.insertImageFromDevice("overlay"))
        );
      })
    );

    // 5. Ribbon button
    this.addRibbonIcon("pen-tool", "Toggle XNotes Studio toolbar", () => {
      const nextVisible = !this.settings.toolbarVisible;
      void this.updateSettings({
        toolbarVisible: nextVisible,
        toolbarCollapsed: false,
        ...(nextVisible ? {} : { activeTool: "text" }),
      });
    });

    // 6. Commands (Obsidian scopes IDs automatically with plugin id)
    this.registerCommands();

    // 7. Settings tab
    this.addSettingTab(
      new XNotesSettingTab(this.app, this, {
        settings: this.settings,
        saveAndRefreshSettings: async () => {
          await this.saveData(this.settings);
          this.refreshAllViews();
        },
      })
    );

    // Attach to already-open Markdown views once workspace layout is ready
    this.app.workspace.onLayoutReady(() => {
      this.syncOpenViews();
    });
  }

  onunload(): void {
    window.clearTimeout(this.readingNotifyTimer);
    for (const ctrl of this.controllers.values()) {
      ctrl.destroy();
    }
    this.controllers.clear();
    void this.store?.flushAll();
    this.store?.dispose();
  }

  private getActiveController(): NoteController | null {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) return null;
    this.syncOpenViews();
    return this.controllers.get(view.leaf) ?? null;
  }

  private syncOpenViews(): void {
    const liveLeaves = new Set<WorkspaceLeaf>();
    const mdLeaves = this.app.workspace.getLeavesOfType("markdown");

    for (const leaf of mdLeaves) {
      if (!(leaf.view instanceof MarkdownView)) continue;
      liveLeaves.add(leaf);

      const existing = this.controllers.get(leaf);
      if (!existing) {
        try {
          const ctrl = new NoteController(this.app, leaf.view, this.store, {
            getSettings: () => this.settings,
            updateSettings: (patch) => this.updateSettings(patch),
            refreshAllViews: () => this.refreshAllViews(),
          });
          this.controllers.set(leaf, ctrl);
        } catch (err) {
          console.error("[XNotes Studio] Failed to attach NoteController:", err);
        }
      } else {
        existing.attachToCurrentViewMode();
        const filePath = leaf.view.file?.path ?? null;
        if (existing.currentFile?.path !== filePath) {
          void existing.loadForFile(leaf.view.file);
        }
      }
    }

    // Destroy controllers for closed leaves
    for (const [leaf, ctrl] of this.controllers.entries()) {
      if (!liveLeaves.has(leaf)) {
        ctrl.destroy();
        this.controllers.delete(leaf);
      }
    }
  }

  private async updateSettings(patch: Partial<XNotesSettings>): Promise<void> {
    this.settings = mergeSettings({ ...this.settings, ...patch });
    await this.saveData(this.settings);
    this.refreshAllViews();
  }

  private refreshAllViews(): void {
    for (const ctrl of this.controllers.values()) {
      ctrl.refreshSettings();
    }
  }

  private registerCommands(): void {
    const setTool = (tool: ToolId) => {
      const ctrl = this.getActiveController();
      if (ctrl) ctrl.selectTool(tool);
      else void this.updateSettings({ activeTool: tool });
    };

    this.addCommand({
      id: "toggle-toolbar",
      name: "Toggle floating toolbar",
      callback: () => {
        const nextVisible = !this.settings.toolbarVisible;
        void this.updateSettings({
          toolbarVisible: nextVisible,
          toolbarCollapsed: false,
          ...(nextVisible ? {} : { activeTool: "text" }),
        });
      },
    });

    this.addCommand({
      id: "tool-text",
      name: "Switch to Text & Markdown mode",
      callback: () => setTool("text"),
    });
    this.addCommand({
      id: "tool-pen",
      name: "Switch to Pen tool (S Pen)",
      callback: () => setTool("pen"),
    });
    this.addCommand({
      id: "tool-highlighter",
      name: "Switch to Highlighter tool",
      callback: () => setTool("highlighter"),
    });
    this.addCommand({
      id: "tool-shape",
      name: "Switch to Shapes tool",
      callback: () => setTool("shape"),
    });
    this.addCommand({
      id: "tool-eraser",
      name: "Switch to Eraser tool",
      callback: () => setTool("eraser"),
    });
    this.addCommand({
      id: "tool-lasso",
      name: "Switch to Lasso selection tool",
      callback: () => setTool("lasso"),
    });

    this.addCommand({
      id: "insert-writing-space",
      name: "Insert anchored resizable writing space",
      callback: () => this.getActiveController()?.insertWritingSpace(),
    });

    this.addCommand({
      id: "insert-image-inline",
      name: "Insert push-text (inline) image",
      callback: () =>
        void this.getActiveController()?.insertImageFromDevice("inline"),
    });

    this.addCommand({
      id: "insert-image-overlay",
      name: "Insert overlay (floating) image",
      callback: () =>
        void this.getActiveController()?.insertImageFromDevice("overlay"),
    });

    this.addCommand({
      id: "paste-ai-markdown",
      name: "Paste and normalize AI Markdown / LaTeX",
      callback: () => void this.getActiveController()?.pasteAiMarkdown(),
    });

    this.addCommand({
      id: "normalize-note-markdown",
      name: "Normalize AI Markdown / LaTeX in entire note",
      callback: () => this.getActiveController()?.normalizeWholeNote(),
    });

    this.addCommand({
      id: "open-toc",
      name: "Open Markdown Table of Contents",
      callback: () => this.getActiveController()?.openTocModal(),
    });

    this.addCommand({
      id: "go-to-page",
      name: "Go to virtual page",
      callback: () => {
        const ctrl = this.getActiveController();
        if (!ctrl) return;
        const scroller = ctrl.view.contentEl.querySelector<HTMLElement>(
          ".cm-scroller, .markdown-preview-view"
        );
        const pageH = Math.max(480, this.settings.virtualPageHeightPx);
        const total = scroller
          ? Math.max(1, Math.ceil(Math.max(pageH, scroller.scrollHeight) / pageH))
          : 1;
        const cur = scroller
          ? Math.max(1, Math.min(total, Math.floor(scroller.scrollTop / pageH) + 1))
          : 1;
        new GoToPageModal(this.app, cur, total, (p) =>
          ctrl.jumpToPage(p)
        ).open();
      },
    });

    this.addCommand({
      id: "selective-export",
      name: "Export annotated note selectively (Print/PDF or PNG)",
      callback: () => this.getActiveController()?.openSelectiveExportModal(),
    });

    this.addCommand({
      id: "toggle-anchor-indicators",
      name: "Toggle visual anchor tether indicators",
      callback: () => {
        const next = !this.settings.showAnchorIndicators;
        void this.updateSettings({ showAnchorIndicators: next });
        new Notice(
          next ? "Anchor tether indicators shown." : "Anchor tether indicators hidden."
        );
      },
    });

    this.addCommand({
      id: "undo-annotation",
      name: "Undo last annotation",
      callback: () => this.getActiveController()?.undo(),
    });

    this.addCommand({
      id: "redo-annotation",
      name: "Redo annotation",
      callback: () => this.getActiveController()?.redo(),
    });
  }
}
