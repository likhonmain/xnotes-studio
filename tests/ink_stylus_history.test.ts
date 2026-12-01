import { describe, expect, it } from "vitest";
import { AnnotationHistory } from "../src/core/history";
import { DEFAULT_SETTINGS, mergeSettings } from "../src/core/settings";
import {
  computeSidecarPath,
  hashNotePath,
  sanitizeLoadedDoc,
  SidecarStore,
} from "../src/core/storage";
import {
  createEmptyAnnotationDoc,
  FlowAnchor,
  ShapeItem,
  StrokeItem,
} from "../src/core/types";
import {
  eraseStrokeByPoints,
  hitTestShape,
  hitTestStroke,
  isStrokeInsideLasso,
  normalizeShapeGeometry,
  normalizeStrokePoints,
  pointInPolygon,
  scaleShapeLocal,
  scaleStrokeLocal,
} from "../src/ink/geometry";
import { StylusButtonLatch } from "../src/ink/stylus";
import { setSafeIcon } from "../src/ui/icons";

function fakePointer(init: Partial<PointerEvent> & { type: string }): PointerEvent {
  return {
    pointerType: "pen",
    button: 0,
    buttons: 0,
    pressure: 0,
    clientX: 0,
    clientY: 0,
    ...init,
  } as unknown as PointerEvent;
}

const dummyAnchor: FlowAnchor = {
  kind: "para",
  paraStartPos: 0,
  docPos: 0,
  charOffsetInPara: 0,
  lineNumber: 1,
  horizontalAnchor: "left",
  offsetX: 100,
  offsetY: 50,
  clusterId: "cl1",
  fallbackX: 100,
  fallbackY: 50,
  fingerprint: {
    lineHash: "00000000",
    lineText: "",
    prefix: "",
    match: "",
    suffix: "",
  },
};

describe("StylusButtonLatch (Galaxy Tab S9 Android WebView S Pen)", () => {
  it("latches air-hover barrel press seamlessly onto screen contact even when Android reports buttons=1", () => {
    const latch = new StylusButtonLatch();

    // 1. User holds S Pen side button while hovering above Tab S9 glass
    latch.onPointer(
      fakePointer({ type: "pointermove", pointerType: "pen", pressure: 0, buttons: 2 }),
      "eraser-hold"
    );
    expect(latch.held).toBe(true);

    // 2. Pen tip touches glass; Chromium WebView drops bit 2 and sends buttons=1
    const touchDown = fakePointer({
      type: "pointerdown",
      pointerType: "pen",
      pressure: 0.45,
      button: 0,
      buttons: 1,
    });
    latch.onPointer(touchDown, "eraser-hold");
    expect(latch.effectiveOverride(touchDown, "eraser-hold")).toBe("eraser");

    // 3. Subsequent move frame with buttons=1 still stays latched as eraser
    const touchMove = fakePointer({
      type: "pointermove",
      pointerType: "pen",
      pressure: 0.5,
      buttons: 1,
    });
    latch.onPointer(touchMove, "eraser-hold");
    expect(latch.effectiveOverride(touchMove, "eraser-hold")).toBe("eraser");

    // 4. Pen lifts -> after idle hover frames, latch clears
    latch.onPointer(
      fakePointer({ type: "pointerup", pointerType: "pen", pressure: 0, buttons: 0 }),
      "eraser-hold"
    );
    for (let i = 0; i < 5; i++) {
      latch.onPointer(
        fakePointer({ type: "pointermove", pointerType: "pen", pressure: 0, buttons: 0 }),
        "eraser-hold"
      );
    }
    expect(latch.held).toBe(false);
  });

  it("supports hover-click toggle eraser mode and dedicated eraser tail", () => {
    const latch = new StylusButtonLatch();

    const tail = fakePointer({
      type: "pointerdown",
      pointerType: "eraser",
      pressure: 0.5,
      buttons: 32,
    });
    expect(latch.effectiveOverride(tail, "none")).toBe("eraser");

    // Hover-click toggles eraser ON
    latch.onPointer(
      fakePointer({ type: "pointerdown", pointerType: "pen", pressure: 0, buttons: 2, button: 2 }),
      "eraser-toggle"
    );
    expect(latch.toggled).toBe(true);
    const normalPen = fakePointer({
      type: "pointerdown",
      pointerType: "pen",
      pressure: 0.6,
      buttons: 1,
    });
    expect(latch.effectiveOverride(normalPen, "eraser-toggle")).toBe("eraser");
  });

  it("bridges Samsung One UI 200ms split contact segments cleanly while side button stays held", () => {
    const latch = new StylusButtonLatch();

    // Segment 1: touch down with barrel button bit 32
    const seg1Down = fakePointer({
      type: "pointerdown",
      pointerType: "pen",
      pressure: 0.4,
      button: 5,
      buttons: 32,
    });
    latch.onPointer(seg1Down, "eraser-hold");
    expect(latch.effectiveOverride(seg1Down, "eraser-hold")).toBe("eraser");

    // One UI splits drag with a synthetic pointerup (buttons=0)
    const seg1Up = fakePointer({
      type: "pointerup",
      pointerType: "pen",
      pressure: 0,
      buttons: 0,
    });
    latch.onPointer(seg1Up, "eraser-hold");
    latch.endContact(false);
    // Still bridged during the 95ms One UI segment gap!
    expect(latch.held).toBe(true);

    // Segment 2 arrives ~30ms later with buttons=1, pressure>0 -> stays latched as eraser!
    const seg2Down = fakePointer({
      type: "pointerdown",
      pointerType: "pen",
      pressure: 0.35,
      button: 0,
      buttons: 1,
    });
    latch.onPointer(seg2Down, "eraser-hold");
    expect(latch.effectiveOverride(seg2Down, "eraser-hold")).toBe("eraser");
  });
});

describe("Ink Geometry, Precision Point Eraser & Lasso", () => {
  it("normalizes strokes into local (0,0) coordinates and tests hits accurately", () => {
    const norm = normalizeStrokePoints(
      [
        { x: 100, y: 200, p: 0.4, t: 1000 },
        { x: 100.2, y: 200.2, p: 0.45, t: 1005 }, // dropped by minDist
        { x: 150, y: 220, p: 0.7, t: 1020 },
        { x: 200, y: 200, p: 0.6, t: 1040 },
      ],
      1.2
    );
    expect(norm.origin).toEqual({ x: 100, y: 200 });
    expect(norm.localWidth).toBe(100);
    expect(norm.localHeight).toBe(20);
    expect(norm.points.length).toBe(3);

    const stroke: StrokeItem = {
      id: "s1",
      type: "stroke",
      tool: "pen",
      color: "#000",
      width: 3,
      opacity: 1,
      pressureEnabled: true,
      points: norm.points,
      localWidth: norm.localWidth,
      localHeight: norm.localHeight,
      anchor: { ...dummyAnchor },
      createdAt: 1,
    };

    expect(hitTestStroke(stroke, norm.origin, 150, 220, 8)).toBe(true);
    expect(hitTestStroke(stroke, norm.origin, 150, 260, 8)).toBe(false);
  });

  it("splits a stroke cleanly into two sub-strokes with exact shifted anchor offsets in Precision Point Eraser mode", () => {
    const pts = [];
    for (let x = 0; x <= 100; x += 5) {
      pts.push({ x, y: 0, p: 0.5, t: x });
    }
    const stroke: StrokeItem = {
      id: "long_line",
      type: "stroke",
      tool: "pen",
      color: "#000",
      width: 2,
      opacity: 1,
      pressureEnabled: true,
      points: pts,
      localWidth: 100,
      localHeight: 0,
      anchor: { ...dummyAnchor, offsetX: 100, offsetY: 50 },
      createdAt: 1,
    };

    // Erase middle at world x = 150 (local x = 50), radius 10
    const res = eraseStrokeByPoints(stroke, { x: 100, y: 50 }, 150, 50, 10);
    expect(res.hit).toBe(true);
    expect(res.remaining.length).toBe(2);
    // Left sub-stroke keeps offsetX = 100; right sub-stroke shifts offsetX forward by ~65!
    expect(res.remaining[0].anchor.offsetX).toBe(100);
    expect(res.remaining[1].anchor.offsetX).toBeGreaterThan(155);
  });

  it("hit-tests shapes, checks lasso polygon containment, and scales local geometry", () => {
    const geom = normalizeShapeGeometry({ x: 50, y: 50 }, { x: 150, y: 110 });
    const rectShape: ShapeItem = {
      id: "sh1",
      type: "shape",
      shape: "rect",
      color: "#dc2626",
      fillColor: null,
      width: 2,
      opacity: 1,
      dashed: false,
      x1: geom.x1,
      y1: geom.y1,
      x2: geom.x2,
      y2: geom.y2,
      localWidth: geom.localWidth,
      localHeight: geom.localHeight,
      rotation: 0,
      anchor: { ...dummyAnchor },
      createdAt: 1,
    };

    expect(hitTestShape(rectShape, geom.origin, 50, 80, 6)).toBe(true); // left edge
    expect(hitTestShape(rectShape, geom.origin, 100, 80, 4)).toBe(false); // hollow center

    scaleShapeLocal(rectShape, 2, 1.5);
    expect(rectShape.localWidth).toBe(200);
    expect(rectShape.localHeight).toBe(90);

    const squarePoly = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    expect(pointInPolygon({ x: 50, y: 50 }, squarePoly)).toBe(true);
    expect(pointInPolygon({ x: 150, y: 50 }, squarePoly)).toBe(false);

    const st: StrokeItem = {
      id: "st_in",
      type: "stroke",
      tool: "pen",
      color: "#000",
      width: 2,
      opacity: 1,
      pressureEnabled: true,
      points: [
        { x: 0, y: 0, p: 0.5, t: 0 },
        { x: 20, y: 20, p: 0.5, t: 10 },
      ],
      localWidth: 20,
      localHeight: 20,
      anchor: { ...dummyAnchor },
      createdAt: 1,
    };
    expect(isStrokeInsideLasso(st, { x: 30, y: 30 }, squarePoly)).toBe(true);
    expect(isStrokeInsideLasso(st, { x: 200, y: 200 }, squarePoly)).toBe(false);

    scaleStrokeLocal(st, 2, 2);
    expect(st.localWidth).toBe(40);
    expect(st.points[1].x).toBe(40);
  });
});

describe("AnnotationHistory, Storage & Settings", () => {
  it("supports deep-cloned Undo/Redo cycles and clears redo on new branch", () => {
    const history = new AnnotationHistory(20);
    const doc = createEmptyAnnotationDoc("Notes.md");

    history.push(doc, "Step 1");
    doc.pageStyle.paperColor = "#faf6ec";

    history.push(doc, "Step 2");
    doc.pageStyle.paperColor = "#1e222a";

    const u1 = history.undo(doc)!;
    expect(u1.pageStyle.paperColor).toBe("#faf6ec");

    const u2 = history.undo(u1)!;
    expect(u2.pageStyle.paperColor).toBeNull();

    const r1 = history.redo(u2)!;
    expect(r1.pageStyle.paperColor).toBe("#faf6ec");

    // Branching clears redo stack
    history.push(r1, "Branch");
    expect(history.canRedo).toBe(false);
  });

  it("hashes note paths deterministically, handles corrupt sidecar JSON, and preserves empty preset arrays", () => {
    expect(hashNotePath("Folder/Note.md")).toBe(hashNotePath("Folder\\Note.md"));
    expect(hashNotePath("A.md")).not.toBe(hashNotePath("B.md"));

    const p = computeSidecarPath(
      "Study/Power Systems.md",
      { storageLocation: "hidden-folder", sidecarFolder: ".xnotes-studio" },
      ".obsidian/plugins/xnotes-studio"
    );
    expect(p.startsWith(".xnotes-studio/Power_Systems-")).toBe(true);
    expect(p.endsWith(".xnotes.json")).toBe(true);

    const sanitized = sanitizeLoadedDoc({ strokes: "corrupt" }, "Broken.md");
    expect(sanitized.strokes).toEqual([]);
    expect(sanitized.notePath).toBe("Broken.md");

    // Explicit empty preset array MUST be preserved (XNotes MD Phase 10 invariant!)
    const mergedEmpty = mergeSettings({ textStylePresets: [] });
    expect(mergedEmpty.textStylePresets).toEqual([]);
    const mergedDefault = mergeSettings({});
    expect(mergedDefault.textStylePresets.length).toBe(
      DEFAULT_SETTINGS.textStylePresets.length
    );

    // Multi-pane ChangeSet mapping guard prevents double-shifting shared docs across split panes
    const store = new SidecarStore({} as any, () => DEFAULT_SETTINGS, ".obsidian/plugins/xnotes-studio");
    expect(store.claimDocMapping("Study/Note.md", "100->145:300|50-50>50-95")).toBe(true);
    expect(store.claimDocMapping("Study/Note.md", "100->145:300|50-50>50-95")).toBe(false);
    // Subsequent undo / different edit has a distinct ChangeSet signature and maps cleanly
    expect(store.claimDocMapping("Study/Note.md", "145->100:255|50-95>50-50")).toBe(true);
  });

  it("renders fallback DOM SVG icons whenever Obsidian setIcon leaves an empty button", () => {
    const iconIds = [
      "type",
      "pen-tool",
      "highlighter",
      "shapes",
      "eraser",
      "lasso",
      "wand-2",
      "undo-2",
      "redo-2",
      "plus-circle",
      "file-sliders",
      "download",
      "minimize-2",
      "x",
      "nonexistent-icon-fallback",
    ];
    for (const id of iconIds) {
      const btn = document.createElement("button");
      setSafeIcon(btn, id);
      const svg = btn.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute("viewBox")).toBe("0 0 24 24");
      expect(svg?.querySelectorAll("path").length).toBeGreaterThan(0);
    }
  });
});
