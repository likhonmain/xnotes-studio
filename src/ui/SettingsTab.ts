import { App, PluginSettingTab, Setting } from "obsidian";
import {
  EraserMode,
  ImagePlacementMode,
  PaperPattern,
  SideButtonAction,
  SpacerPattern,
  StorageLocation,
  ToolbarDock,
  XNotesSettings,
} from "../core/types";

export interface SettingsTabHost {
  settings: XNotesSettings;
  saveAndRefreshSettings: () => Promise<void>;
}

export class XNotesSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    plugin: any,
    private readonly host: SettingsTabHost
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "XNotes Studio — Master Settings" });

    // --- Section 1: Galaxy Tab S9 / S Pen & Input ---
    containerEl.createEl("h3", { text: "S Pen & Touch Input (Android / Desktop)" });

    new Setting(containerEl)
      .setName("S Pen side-button action")
      .setDesc(
        "Configure what pressing the Samsung S Pen barrel button does while annotating."
      )
      .addDropdown((dd) =>
        dd
          .addOption("eraser-hold", "Hold to Erase (XNotes default)")
          .addOption(
            "eraser-toggle",
            "Hover-Click Toggle Eraser (Android WebView fallback)"
          )
          .addOption("lasso-hold", "Hold for Lasso Select")
          .addOption("none", "Disabled")
          .setValue(this.host.settings.sideButtonAction)
          .onChange(async (val) => {
            this.host.settings.sideButtonAction = val as SideButtonAction;
            await this.host.saveAndRefreshSettings();
          })
      );

    new Setting(containerEl)
      .setName("S Pen side-button erases while hovering")
      .setDesc(
        "Off (recommended): holding the S Pen button previews the eraser ring while hovering and erases when touching the screen. On: erases in mid-air without touching the screen."
      )
      .addToggle((t) =>
        t
          .setValue(this.host.settings.sideButtonHoverErase)
          .onChange(async (v) => {
            this.host.settings.sideButtonHoverErase = v;
            await this.host.saveAndRefreshSettings();
          })
      );

    new Setting(containerEl)
      .setName("Finger draws ink")
      .setDesc(
        "Keep OFF on Galaxy Tab S9 so your S Pen draws while your finger smoothly scrolls (Markdown editing is locked in all annotation modes; switch to Text mode T to edit Markdown)."
      )
      .addToggle((t) =>
        t.setValue(this.host.settings.fingerDraws).onChange(async (v) => {
          this.host.settings.fingerDraws = v;
          await this.host.saveAndRefreshSettings();
        })
      );

    new Setting(containerEl)
      .setName("Pressure sensitivity")
      .setDesc("Modulate pen stroke thickness using S Pen pressure.")
      .addToggle((t) =>
        t
          .setValue(this.host.settings.pressureSensitivity)
          .onChange(async (v) => {
            this.host.settings.pressureSensitivity = v;
            await this.host.saveAndRefreshSettings();
          })
      );

    new Setting(containerEl)
      .setName("Default eraser mode")
      .setDesc("Whole Stroke erases an entire stroke on touch; Precision Point splits strokes.")
      .addDropdown((dd) =>
        dd
          .addOption("stroke", "Whole Stroke Eraser")
          .addOption("point", "Precision Point Eraser")
          .setValue(this.host.settings.eraserMode)
          .onChange(async (v) => {
            this.host.settings.eraserMode = v as EraserMode;
            await this.host.saveAndRefreshSettings();
          })
      );

    // --- Section 2: Drift-Free Flow Anchoring & Media ---
    containerEl.createEl("h3", { text: "Flow Anchoring, Images & Writing Spaces" });

    new Setting(containerEl)
      .setName("Auto-anchor ink & images to text")
      .setDesc(
        "Permanently locks drawings, circles, margin notes, images, and writing spaces to their exact paragraph/word/equation across multi-page edits."
      )
      .addToggle((t) =>
        t
          .setValue(this.host.settings.anchorAnnotationsToText)
          .onChange(async (v) => {
            this.host.settings.anchorAnnotationsToText = v;
            await this.host.saveAndRefreshSettings();
          })
      );

    new Setting(containerEl)
      .setName("Show visual anchor tethers")
      .setDesc("Display subtle pin dots and dashed tethers linking strokes/images to their anchored paragraph.")
      .addToggle((t) =>
        t
          .setValue(this.host.settings.showAnchorIndicators)
          .onChange(async (v) => {
            this.host.settings.showAnchorIndicators = v;
            await this.host.saveAndRefreshSettings();
          })
      );

    new Setting(containerEl)
      .setName("Default image placement mode")
      .setDesc("Push-Text reserves vertical space splitting Markdown above & below; Overlay floats over text.")
      .addDropdown((dd) =>
        dd
          .addOption("inline", "Push Text (Inline Block)")
          .addOption("overlay", "Overlay (Floating)")
          .setValue(this.host.settings.defaultImageMode)
          .onChange(async (v) => {
            this.host.settings.defaultImageMode = v as ImagePlacementMode;
            await this.host.saveAndRefreshSettings();
          })
      );

    new Setting(containerEl)
      .setName("Default writing space pattern")
      .setDesc("Background guide pattern inside newly inserted resizable writing spaces.")
      .addDropdown((dd) =>
        dd
          .addOption("ruled", "Ruled Lines")
          .addOption("grid", "Graph Grid")
          .addOption("dots", "Dot Grid")
          .addOption("none", "Plain Blank")
          .setValue(this.host.settings.defaultSpacerPattern)
          .onChange(async (v) => {
            this.host.settings.defaultSpacerPattern = v as SpacerPattern;
            await this.host.saveAndRefreshSettings();
          })
      );

    // --- Section 3: AI Markdown & Formatting ---
    containerEl.createEl("h3", { text: "AI Markdown, LaTeX & Format Bars" });

    new Setting(containerEl)
      .setName("Auto-normalize AI Markdown & LaTeX on paste")
      .setDesc(
        "Automatically converts \\[...\\], \\(...\\), asymmetric $ x $, KaTeX aliases (\\lt, \\gt, \\ohm), and AI display math blocks on paste."
      )
      .addToggle((t) =>
        t
          .setValue(this.host.settings.autoNormalizeAiPaste)
          .onChange(async (v) => {
            this.host.settings.autoNormalizeAiPaste = v;
            await this.host.saveAndRefreshSettings();
          })
      );

    new Setting(containerEl)
      .setName("Show floating Text Format Bar in Text mode")
      .setDesc("Keyboard-safe bottom formatting bar (Bold, Color, Math, Paste AI MD, Images, Writing Space).")
      .addToggle((t) =>
        t
          .setValue(this.host.settings.showTextFormatBar)
          .onChange(async (v) => {
            this.host.settings.showTextFormatBar = v;
            await this.host.saveAndRefreshSettings();
          })
      );

    new Setting(containerEl)
      .setName("Show floating Text Style Presets Bar in Text mode")
      .setDesc("1-tap line/selection presets bar at the top of the editor.")
      .addToggle((t) =>
        t
          .setValue(this.host.settings.showTextPresetsBar)
          .onChange(async (v) => {
            this.host.settings.showTextPresetsBar = v;
            await this.host.saveAndRefreshSettings();
          })
      );

    // --- Section 4: Paper, Page Breaks & Navigation ---
    containerEl.createEl("h3", { text: "Paper, Virtual Pages & UI" });

    new Setting(containerEl)
      .setName("Default paper pattern")
      .addDropdown((dd) =>
        dd
          .addOption("none", "Plain")
          .addOption("ruled", "Ruled")
          .addOption("grid", "Grid")
          .addOption("dots", "Dots")
          .setValue(this.host.settings.globalPaperPattern)
          .onChange(async (v) => {
            this.host.settings.globalPaperPattern = v as PaperPattern;
            await this.host.saveAndRefreshSettings();
          })
      );

    new Setting(containerEl)
      .setName("Show floating Page-Jump & Scale pill")
      .setDesc("Notewise/XNotes-style bottom-left current/total page pill with Go-to-Page dialog.")
      .addToggle((t) =>
        t
          .setValue(this.host.settings.showFloatingPageIndicator)
          .onChange(async (v) => {
            this.host.settings.showFloatingPageIndicator = v;
            await this.host.saveAndRefreshSettings();
          })
      );

    new Setting(containerEl)
      .setName("Virtual page height (px)")
      .setDesc("Height per virtual page used for page markers and page-jump calculation (default 1056px).")
      .addSlider((sl) =>
        sl
          .setLimits(600, 1600, 32)
          .setValue(this.host.settings.virtualPageHeightPx)
          .setDynamicTooltip()
          .onChange(async (v) => {
            this.host.settings.virtualPageHeightPx = v;
            await this.host.saveAndRefreshSettings();
          })
      );

    new Setting(containerEl)
      .setName("Toolbar dock position")
      .addDropdown((dd) =>
        dd
          .addOption("top", "Top Floating Pill")
          .addOption("bottom", "Bottom Floating Pill")
          .setValue(this.host.settings.toolbarDock)
          .onChange(async (v) => {
            this.host.settings.toolbarDock = v as ToolbarDock;
            await this.host.saveAndRefreshSettings();
          })
      );

    new Setting(containerEl)
      .setName("Enable annotations in Reading View")
      .setDesc("Render flow-anchored strokes, images, and writing spaces in Reading View too.")
      .addToggle((t) =>
        t
          .setValue(this.host.settings.enableInReadingView)
          .onChange(async (v) => {
            this.host.settings.enableInReadingView = v;
            await this.host.saveAndRefreshSettings();
          })
      );

    // --- Section 5: Sync & Storage ---
    containerEl.createEl("h3", { text: "Sidecar Annotation Storage" });

    new Setting(containerEl)
      .setName("Annotation sidecar location")
      .setDesc(
        "Hidden folder (.xnotes-studio) stays invisible in File Explorer and syncs with Syncthing/Drive/Git; Visible folder also syncs with standard Obsidian Sync."
      )
      .addDropdown((dd) =>
        dd
          .addOption("hidden-folder", "Hidden vault folder (.xnotes-studio)")
          .addOption("visible-folder", "Visible vault folder (xnotes-annotations)")
          .addOption("plugin-data", "Inside plugin directory")
          .setValue(this.host.settings.storageLocation)
          .onChange(async (v) => {
            this.host.settings.storageLocation = v as StorageLocation;
            await this.host.saveAndRefreshSettings();
          })
      );
  }
}
