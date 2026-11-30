import { EditorState, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import {
  AnchorLayoutProvider,
  buildFingerprint,
  carryInlineBlockChildren,
  computeAnchorForItem,
  createClusterTracker,
  createInlineBlockAnchor,
  EmbedImageMetric,
  InlineBlockMetric,
  LayoutLineMetric,
  mapAnchorThroughChanges,
  mapDocAnchorsThroughChanges,
  reconcileDocAnchors,
  resolveItemOrigin,
  snapToWordOrMathStart,
} from "../src/anchor/AnchorEngine";
import {
  createEmptyAnnotationDoc,
  FlowAnchor,
  InlineBlockItem,
  NoteAnnotationDoc,
  OverlayImageItem,
  StrokeItem,
} from "../src/core/types";
import {
  inlineBlocksField,
  setInlineBlocksEffect,
} from "../src/editor/InlineBlockWidgets";

/** Deterministic mock layout provider simulating a 10-page document with real line heights and inline blocks. */
class MockLayoutProvider implements AnchorLayoutProvider {
  public colWidth = 680;
  public lineHeight = 28;
  public charWidth = 8;
  public embeds: EmbedImageMetric[] = [];
  private lines: string[];
  private inlineBlocks: InlineBlockItem[];

  constructor(markdown: string, inlineBlocks: InlineBlockItem[] = []) {
    this.lines = markdown.split("\n");
    this.inlineBlocks = inlineBlocks;
  }

  update(markdown: string, inlineBlocks: InlineBlockItem[] = []): void {
    this.lines = markdown.split("\n");
    this.inlineBlocks = inlineBlocks;
  }

  private computeLayout(): {
    lineMetrics: LayoutLineMetric[];
    blockMetrics: Map<string, InlineBlockMetric>;
  } {
    const lineMetrics: LayoutLineMetric[] = [];
    const blockMetrics = new Map<string, InlineBlockMetric>();
    let y = 0;
    let pos = 0;

    for (let i = 0; i < this.lines.length; i++) {
      const text = this.lines[i];
      const lineNumber = i + 1;
      const from = pos;
      const to = pos + text.length;
      const top = y;
      const bottom = y + this.lineHeight;
      lineMetrics.push({
        lineNumber,
        from,
        to,
        text,
        top,
        bottom,
        height: this.lineHeight,
      });
      y = bottom;

      // Reserve vertical space for any inline blocks anchored after this line!
      const afterBlocks = this.inlineBlocks.filter(
        (b) => b.anchor.lineNumber === lineNumber
      );
      for (const blk of afterBlocks) {
        const bTop = y + 8;
        const bBottom = bTop + blk.heightPx;
        const w = blk.widthPx ?? this.colWidth;
        const imgLeft =
          blk.align === "right"
            ? this.colWidth - w
            : blk.align === "left"
              ? 0
              : (this.colWidth - w) / 2;
        blockMetrics.set(blk.id, {
          blockId: blk.id,
          type: blk.type,
          rect: { left: 0, top: bTop, right: this.colWidth, bottom: bBottom },
          imageRect:
            blk.type === "inline-image"
              ? { left: imgLeft, top: bTop, right: imgLeft + w, bottom: bBottom }
              : null,
        });
        y = bBottom + 8;
      }

      pos = to + 1;
    }

    return { lineMetrics, blockMetrics };
  }

  getContentWidth(): number {
    return this.colWidth;
  }

  getLineMetricByPos(pos: number): LayoutLineMetric | null {
    const { lineMetrics } = this.computeLayout();
    for (const m of lineMetrics) {
      if (pos >= m.from && pos <= m.to) return m;
    }
    return lineMetrics[lineMetrics.length - 1] ?? null;
  }

  getLineMetricByNumber(lineNumber: number): LayoutLineMetric | null {
    const { lineMetrics } = this.computeLayout();
    return lineMetrics[lineNumber - 1] ?? null;
  }

  getVisibleLineMetrics(): LayoutLineMetric[] {
    return this.computeLayout().lineMetrics;
  }

  getCharCoords(pos: number): { x: number; top: number; bottom: number } | null {
    const m = this.getLineMetricByPos(pos);
    if (!m) return null;
    const ch = Math.max(0, pos - m.from);
    return { x: ch * this.charWidth, top: m.top, bottom: m.bottom };
  }

  getPosAtContentPoint(x: number, y: number): number | null {
    const { lineMetrics } = this.computeLayout();
    const line =
      lineMetrics.find((m) => y >= m.top && y <= m.bottom) ?? lineMetrics[0];
    if (!line) return null;
    const ch = Math.max(
      0,
      Math.min(line.text.length, Math.round(x / this.charWidth))
    );
    return line.from + ch;
  }

  getInlineBlockMetric(blockId: string): InlineBlockMetric | null {
    return this.computeLayout().blockMetrics.get(blockId) ?? null;
  }

  getAllInlineBlockMetrics(): InlineBlockMetric[] {
    return Array.from(this.computeLayout().blockMetrics.values());
  }

  getVisibleEmbedImages(): EmbedImageMetric[] {
    return this.embeds;
  }

  getEmbedImageForLine(lineNumber: number, target?: string): EmbedImageMetric | null {
    return (
      this.embeds.find(
        (e) => e.lineNumber === lineNumber && (!target || e.target === target)
      ) ?? null
    );
  }
}

function makeStroke(id: string, anchor: FlowAnchor, w = 40, h = 20): StrokeItem {
  return {
    id,
    type: "stroke",
    tool: "pen",
    color: "#1d4ed8",
    width: 2.4,
    opacity: 1,
    pressureEnabled: true,
    points: [
      { x: 0, y: 0, p: 0.5, t: 0 },
      { x: w, y: h, p: 0.6, t: 20 },
    ],
    localWidth: w,
    localHeight: h,
    anchor,
    createdAt: Date.now(),
  };
}

describe("AnchorEngine — 10-Page Zero-Drift Flow Anchoring", () => {
  it("keeps Page 7 circles, margin notes, overlay images, push-text images, writing spaces, and overlay strokes at 0.00px drift when adding space on Page 3 (and Undo restores exactly)", () => {
    // Build a 10-page (~400 line) study note
    const lines: string[] = [];
    for (let i = 1; i <= 400; i++) {
      if (i === 110) {
        lines.push("## Page 3 — Synchronous Machine Derivation");
      } else if (i === 280) {
        lines.push(
          "The synchronous reactance $X_s = X_a + X_l$ governs voltage regulation on page 7."
        );
      } else if (i === 285) {
        lines.push("Figure 7.1 below shows the phasor diagram for lagging pf.");
      } else if (i === 290) {
        lines.push("Derivation workspace for steady-state power angle:");
      } else {
        lines.push(`Line ${i}: Engineering notes paragraph number ${i}.`);
      }
    }
    const initialMd = lines.join("\n");
    let state = EditorState.create({ doc: initialMd });
    const doc: NoteAnnotationDoc = createEmptyAnnotationDoc("Study/Machines.md");
    const provider = new MockLayoutProvider(initialMd, doc.inlineBlocks);

    // 1. Place Push-Text Image right below line 285 (Page 7)
    const line285 = state.doc.line(285);
    const pushImg: InlineBlockItem = {
      id: "blk_img_p7",
      type: "inline-image",
      anchor: createInlineBlockAnchor(
        "blk_img_p7",
        285,
        line285.from,
        line285.text
      ),
      heightPx: 220,
      widthPx: 320,
      align: "center",
      imagePath: "attachments/phasor.png",
      createdAt: 1000,
    };
    doc.inlineBlocks.push(pushImg);

    // 2. Place Writing Space right below line 290 (Page 7)
    const line290 = state.doc.line(290);
    const spacer: InlineBlockItem = {
      id: "blk_ws_p7",
      type: "writing-space",
      anchor: createInlineBlockAnchor(
        "blk_ws_p7",
        290,
        line290.from,
        line290.text
      ),
      heightPx: 260,
      pattern: "ruled",
      createdAt: 1001,
    };
    doc.inlineBlocks.push(spacer);
    provider.update(initialMd, doc.inlineBlocks);

    // 3. Circle equation `$X_s = X_a + X_l$` on line 280 (CHAR anchor!)
    const line280 = state.doc.line(280);
    const eqOffset = line280.text.indexOf("$X_s");
    const eqCoords = provider.getCharCoords(line280.from + eqOffset + 4)!;
    const circleAnchor = computeAnchorForItem({
      itemType: "stroke",
      origin: { x: eqCoords.x - 8, y: eqCoords.top - 4 },
      bounds: {
        left: eqCoords.x - 8,
        top: eqCoords.top - 4,
        right: eqCoords.x + 120,
        bottom: eqCoords.bottom + 4,
      },
      doc,
      provider,
      autoAnchor: true,
      isMove: false,
    });
    expect(circleAnchor.kind).toBe("char");
    expect(circleAnchor.charOffsetInPara).toBe(eqOffset);
    const circleStroke = makeStroke("st_circle", circleAnchor, 128, 36);
    doc.strokes.push(circleStroke);

    // 4. Right-margin note next to line 280 (PARA anchor with horizontalAnchor='right')
    const m280 = provider.getLineMetricByNumber(280)!;
    const marginAnchor = computeAnchorForItem({
      itemType: "stroke",
      origin: { x: 720, y: m280.top + 4 },
      bounds: { left: 720, top: m280.top + 4, right: 790, bottom: m280.top + 24 },
      doc,
      provider,
      autoAnchor: true,
      isMove: false,
    });
    expect(marginAnchor.kind).toBe("para");
    expect(marginAnchor.horizontalAnchor).toBe("right");
    const marginStroke = makeStroke("st_margin", marginAnchor, 70, 20);
    doc.strokes.push(marginStroke);

    // 5. Overlay image near line 280 + S Pen label drawn ON TOP of it
    const ovImgAnchor = computeAnchorForItem({
      itemType: "overlay-image",
      origin: { x: 40, y: m280.top + 10 },
      bounds: { left: 40, top: m280.top + 10, right: 200, bottom: m280.top + 110 },
      doc,
      provider,
      autoAnchor: true,
      isMove: false,
    });
    const ovImg: OverlayImageItem = {
      id: "ov_p7",
      type: "overlay-image",
      imagePath: "attachments/badge.png",
      widthPx: 160,
      heightPx: 100,
      naturalWidth: 160,
      naturalHeight: 100,
      rotation: 0,
      opacity: 1,
      crop: null,
      locked: false,
      anchor: ovImgAnchor,
      createdAt: 1002,
    };
    doc.overlayImages.push(ovImg);

    const ovLabelAnchor = computeAnchorForItem({
      itemType: "stroke",
      origin: { x: 65, y: m280.top + 35 },
      bounds: { left: 65, top: m280.top + 35, right: 110, bottom: m280.top + 55 },
      doc,
      provider,
      autoAnchor: true,
      isMove: false,
    });
    expect(ovLabelAnchor.clusterId).toBe(ovImg.anchor.clusterId);
    const ovLabelStroke = makeStroke("st_ov_label", ovLabelAnchor, 45, 20);
    doc.strokes.push(ovLabelStroke);

    // 6. S Pen annotation drawn ON TOP of the Push-Text Image (line 285)
    const imgMetricBefore = provider.getInlineBlockMetric("blk_img_p7")!;
    const pushLabelAnchor = computeAnchorForItem({
      itemType: "stroke",
      origin: {
        x: imgMetricBefore.imageRect!.left + 25,
        y: imgMetricBefore.imageRect!.top + 30,
      },
      bounds: {
        left: imgMetricBefore.imageRect!.left + 25,
        top: imgMetricBefore.imageRect!.top + 30,
        right: imgMetricBefore.imageRect!.left + 95,
        bottom: imgMetricBefore.imageRect!.top + 60,
      },
      doc,
      provider,
      autoAnchor: true,
      isMove: false,
    });
    expect(pushLabelAnchor.kind).toBe("inline-block");
    expect(pushLabelAnchor.clusterId).toBe("blk_img_p7");
    const pushLabelStroke = makeStroke("st_push_label", pushLabelAnchor, 70, 30);
    doc.strokes.push(pushLabelStroke);

    // 7. S Pen derivation stroke drawn INSIDE the Writing Space (line 290)
    const wsMetricBefore = provider.getInlineBlockMetric("blk_ws_p7")!;
    const wsStrokeAnchor = computeAnchorForItem({
      itemType: "stroke",
      origin: {
        x: wsMetricBefore.rect.left + 40,
        y: wsMetricBefore.rect.top + 55,
      },
      bounds: {
        left: wsMetricBefore.rect.left + 40,
        top: wsMetricBefore.rect.top + 55,
        right: wsMetricBefore.rect.left + 180,
        bottom: wsMetricBefore.rect.top + 95,
      },
      doc,
      provider,
      autoAnchor: true,
      isMove: false,
    });
    expect(wsStrokeAnchor.kind).toBe("inline-block");
    expect(wsStrokeAnchor.clusterId).toBe("blk_ws_p7");
    const wsStroke = makeStroke("st_ws_deriv", wsStrokeAnchor, 140, 40);
    doc.strokes.push(wsStroke);

    // Record exact relative deltas BEFORE inserting space on Page 3
    const ovInitialLine = ovImg.anchor.lineNumber;
    const beforeCircle = resolveItemOrigin(circleStroke, provider, doc);
    const beforeEq = provider.getCharCoords(circleStroke.anchor.docPos)!;
    const beforeOvImg = resolveItemOrigin(ovImg, provider, doc);
    const beforeOvLabel = resolveItemOrigin(ovLabelStroke, provider, doc);
    const beforePushLabel = resolveItemOrigin(pushLabelStroke, provider, doc);
    const beforeWsStroke = resolveItemOrigin(wsStroke, provider, doc);

    // === ACTION: Insert 80 new lines of notes + blank space on PAGE 3 (line 110)! ===
    const page3Line = state.doc.line(110);
    const insertedChunk =
      Array.from({ length: 80 }, (_, idx) => `Added page 3 space #${idx + 1}`).join(
        "\n"
      ) + "\n";
    const tr = state.update({
      changes: { from: page3Line.to, to: page3Line.to, insert: "\n" + insertedChunk },
    });
    mapDocAnchorsThroughChanges(doc, tr.changes, state.doc, tr.state.doc);
    state = tr.state;
    provider.update(state.doc.toString(), doc.inlineBlocks);

    // Every Page 7 item MUST now sit on exact line +81
    expect(circleStroke.anchor.lineNumber).toBe(361);
    expect(marginStroke.anchor.lineNumber).toBe(361);
    expect(ovImg.anchor.lineNumber).toBe(ovInitialLine + 81);
    expect(pushImg.anchor.lineNumber).toBe(366);
    expect(spacer.anchor.lineNumber).toBe(371);

    // Check 0.00px DRIFT relative to their exact anchored text/blocks!
    const afterCircle = resolveItemOrigin(circleStroke, provider, doc);
    const afterEq = provider.getCharCoords(circleStroke.anchor.docPos)!;
    expect(afterCircle.x - afterEq.x).toBeCloseTo(beforeCircle.x - beforeEq.x, 5);
    expect(afterCircle.y - afterEq.bottom).toBeCloseTo(
      beforeCircle.y - beforeEq.bottom,
      5
    );
    // And verify Y actually moved down by exactly 81 * 28 = 2268px!
    expect(afterCircle.y - beforeCircle.y).toBeCloseTo(81 * 28, 5);

    const afterOvImg = resolveItemOrigin(ovImg, provider, doc);
    const afterOvLabel = resolveItemOrigin(ovLabelStroke, provider, doc);
    expect(afterOvImg.y - beforeOvImg.y).toBeCloseTo(81 * 28, 5);
    expect(afterOvLabel.x - afterOvImg.x).toBeCloseTo(
      beforeOvLabel.x - beforeOvImg.x,
      5
    );
    expect(afterOvLabel.y - afterOvImg.y).toBeCloseTo(
      beforeOvLabel.y - beforeOvImg.y,
      5
    );

    const imgMetricAfter = provider.getInlineBlockMetric("blk_img_p7")!;
    const afterPushLabel = resolveItemOrigin(pushLabelStroke, provider, doc);
    expect(afterPushLabel.x - imgMetricAfter.imageRect!.left).toBeCloseTo(25, 5);
    expect(afterPushLabel.y - imgMetricAfter.imageRect!.top).toBeCloseTo(30, 5);
    expect(afterPushLabel.y - beforePushLabel.y).toBeCloseTo(81 * 28, 5);

    const wsMetricAfter = provider.getInlineBlockMetric("blk_ws_p7")!;
    const afterWsStroke = resolveItemOrigin(wsStroke, provider, doc);
    expect(afterWsStroke.x - wsMetricAfter.rect.left).toBeCloseTo(40, 5);
    expect(afterWsStroke.y - wsMetricAfter.rect.top).toBeCloseTo(55, 5);
    expect(afterWsStroke.y - beforeWsStroke.y).toBeCloseTo(81 * 28, 5);

    // Also verify Push-Text image alignment change (center -> right) carries overlay stroke horizontally!
    pushImg.align = "right";
    provider.update(state.doc.toString(), doc.inlineBlocks);
    const imgRightMetric = provider.getInlineBlockMetric("blk_img_p7")!;
    const rightPushLabel = resolveItemOrigin(pushLabelStroke, provider, doc);
    expect(rightPushLabel.x - imgRightMetric.imageRect!.left).toBeCloseTo(25, 5);

    // === ACTION: UNDO the Page 3 insertion -> ZERO DRIFT snapback! ===
    const undoTr = state.update({
      changes: {
        from: page3Line.to,
        to: page3Line.to + 1 + insertedChunk.length,
        insert: "",
      },
    });
    mapDocAnchorsThroughChanges(doc, undoTr.changes, state.doc, undoTr.state.doc);
    state = undoTr.state;
    provider.update(state.doc.toString(), doc.inlineBlocks);

    expect(circleStroke.anchor.lineNumber).toBe(280);
    expect(pushImg.anchor.lineNumber).toBe(285);
    expect(spacer.anchor.lineNumber).toBe(290);
    const undoneCircle = resolveItemOrigin(circleStroke, provider, doc);
    expect(undoneCircle.x).toBeCloseTo(beforeCircle.x, 5);
    expect(undoneCircle.y).toBeCloseTo(beforeCircle.y, 5);
  });

  it("handles Enter at offset 0 (pushing paragraph down), Enter at line end, mid-line split, and typing inside paragraph", () => {
    const initial = "First line\nAlpha beta gamma\nLast line";
    let state = EditorState.create({ doc: initial });
    const line2 = state.doc.line(2); // "Alpha beta gamma"

    const charAnchor: FlowAnchor = {
      kind: "char",
      paraStartPos: line2.from,
      docPos: line2.from + 11, // "gamma"
      charOffsetInPara: 11,
      lineNumber: 2,
      horizontalAnchor: "left",
      offsetX: -5,
      offsetY: -10,
      clusterId: "c1",
      fallbackX: 0,
      fallbackY: 0,
      fingerprint: buildFingerprint(line2.text, 11),
    };
    const inlineAnchor = createInlineBlockAnchor(
      "blk1",
      2,
      line2.from,
      line2.text
    );

    // 1. Press Enter at offset 0 of line 2 -> whole paragraph + inline block push down to line 3!
    const tr1 = state.update({
      changes: { from: line2.from, to: line2.from, insert: "\n" },
    });
    const c1 = mapAnchorThroughChanges(charAnchor, tr1.changes, state.doc, tr1.state.doc);
    const i1 = mapAnchorThroughChanges(inlineAnchor, tr1.changes, state.doc, tr1.state.doc);
    state = tr1.state;
    expect(c1.lineNumber).toBe(3);
    expect(c1.charOffsetInPara).toBe(11);
    expect(i1.lineNumber).toBe(3);

    // 2. Press Enter at END of line 3 -> inline block MUST stay below line 3 (not jump to new empty line 4)!
    const line3 = state.doc.line(3);
    const tr2 = state.update({
      changes: { from: line3.to, to: line3.to, insert: "\n" },
    });
    const i2 = mapAnchorThroughChanges(i1, tr2.changes, state.doc, tr2.state.doc);
    const c2 = mapAnchorThroughChanges(c1, tr2.changes, state.doc, tr2.state.doc);
    state = tr2.state;
    expect(i2.lineNumber).toBe(3);
    expect(c2.lineNumber).toBe(3);

    // 3. Type "EXTRA " before "gamma" on line 3 -> charOffset shifts by +6!
    const tr3 = state.update({
      changes: { from: state.doc.line(3).from + 6, to: state.doc.line(3).from + 6, insert: "EXTRA " },
    });
    const c3 = mapAnchorThroughChanges(c2, tr3.changes, state.doc, tr3.state.doc);
    state = tr3.state;
    expect(c3.charOffsetInPara).toBe(17);
    expect(state.doc.sliceString(c3.docPos, c3.docPos + 5)).toBe("gamma");

    // 4. Split mid-line before "gamma" -> both charAnchor ("gamma") & inlineAnchor follow tail onto line 4!
    const splitPos = state.doc.line(3).from + 6;
    const tr4 = state.update({
      changes: { from: splitPos, to: splitPos, insert: "\n" },
    });
    const c4 = mapAnchorThroughChanges(c3, tr4.changes, state.doc, tr4.state.doc);
    const i4 = mapAnchorThroughChanges(i2, tr4.changes, state.doc, tr4.state.doc);
    state = tr4.state;
    expect(c4.lineNumber).toBe(4);
    expect(state.doc.sliceString(c4.docPos, c4.docPos + 5)).toBe("gamma");
    expect(i4.lineNumber).toBe(4);
  });

  it("reconciles anchors cleanly after external file edits outside CodeMirror", () => {
    const orig = [
      "# Chapter 1",
      "Intro paragraph.",
      "Target equation $V_t = E_a - I_a Z_s$ for generator.",
      "Conclusion.",
    ].join("\n");
    const doc = createEmptyAnnotationDoc("Gen.md");
    const line3From = orig.indexOf("Target");
    const eqOff = "Target equation ".length;

    doc.strokes.push(
      makeStroke("s1", {
        kind: "char",
        paraStartPos: line3From,
        docPos: line3From + eqOff,
        charOffsetInPara: eqOff,
        lineNumber: 3,
        horizontalAnchor: "left",
        offsetX: -4,
        offsetY: -8,
        clusterId: "cl1",
        fallbackX: 0,
        fallbackY: 0,
        fingerprint: buildFingerprint(
          "Target equation $V_t = E_a - I_a Z_s$ for generator.",
          eqOff
        ),
      })
    );

    // Simulate external editor inserting 50 lines above AND editing prefix slightly!
    const prefix50 = Array.from({ length: 50 }, (_, i) => `External line ${i + 1}`).join("\n");
    const edited = `${prefix50}\n# Chapter 1\nIntro paragraph.\nUpdated target equation $V_t = E_a - I_a Z_s$ for generator.\nConclusion.`;

    const changed = reconcileDocAnchors(doc, edited);
    expect(changed).toBe(true);
    expect(doc.strokes[0].anchor.lineNumber).toBe(53);
    expect(
      edited.slice(
        doc.strokes[0].anchor.docPos,
        doc.strokes[0].anchor.docPos + "$V_t = E_a - I_a Z_s$".length
      )
    ).toBe("$V_t = E_a - I_a Z_s$");
  });

  it("clusters multi-stroke handwriting and snaps word/math boundaries cleanly", () => {
    const line = "Here is $E = mc^2$ and transformer theory.";
    expect(snapToWordOrMathStart(line, line.indexOf("mc^2"))).toBe(
      line.indexOf("$E")
    );
    expect(snapToWordOrMathStart(line, line.indexOf("former"))).toBe(
      line.indexOf("transformer")
    );

    const doc = createEmptyAnnotationDoc("Cluster.md");
    const provider = new MockLayoutProvider(line);
    const tracker = createClusterTracker();

    const a1 = computeAnchorForItem({
      itemType: "stroke",
      origin: { x: 10, y: 40 },
      bounds: { left: 10, top: 40, right: 30, bottom: 55 },
      doc,
      provider,
      autoAnchor: true,
      isMove: false,
      tracker,
      nowMs: 1000,
    });
    tracker.lastTimeMs = 1000;
    tracker.lastBounds = { left: 10, top: 40, right: 30, bottom: 55 };
    tracker.lastAnchor = a1;

    // Second stroke 500ms later and 25px away -> MUST share exact clusterId!
    const a2 = computeAnchorForItem({
      itemType: "stroke",
      origin: { x: 55, y: 42 },
      bounds: { left: 55, top: 42, right: 75, bottom: 56 },
      doc,
      provider,
      autoAnchor: true,
      isMove: false,
      tracker,
      nowMs: 1500,
    });
    expect(a2.clusterId).toBe(a1.clusterId);
  });

  it("carries inline-block children when moving a push-text image to a new paragraph", () => {
    const doc = createEmptyAnnotationDoc("Carry.md");
    const oldAnchor = createInlineBlockAnchor("blk_9", 2, 10, "Old para");
    doc.inlineBlocks.push({
      id: "blk_9",
      type: "inline-image",
      anchor: oldAnchor,
      heightPx: 200,
      widthPx: 300,
      createdAt: 1,
    });
    doc.strokes.push(makeStroke("child_s", { ...oldAnchor, offsetX: 15, offsetY: 20 }));

    const newAnchor = createInlineBlockAnchor("blk_9", 9, 120, "New para");
    carryInlineBlockChildren(doc, "blk_9", newAnchor);

    expect(doc.strokes[0].anchor.lineNumber).toBe(9);
    expect(doc.strokes[0].anchor.paraStartPos).toBe(120);
    expect(doc.strokes[0].anchor.offsetX).toBe(15);
    expect(doc.strokes[0].anchor.offsetY).toBe(20);
  });

  it("mounts real CodeMirror 6 inline block widgets and maps them cleanly across edits", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);

    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: "Line 1\nLine 2\nLine 3\nLine 4\nLine 5",
        extensions: [inlineBlocksField],
      }),
    });

    const line4 = view.state.doc.line(4);
    const wsBlock: InlineBlockItem = {
      id: "ws_dom_1",
      type: "writing-space",
      anchor: createInlineBlockAnchor("ws_dom_1", 4, line4.from, line4.text),
      heightPx: 180,
      pattern: "grid",
      createdAt: 1,
    };

    view.dispatch({
      effects: setInlineBlocksEffect.of({
        blocks: [wsBlock],
        selectedId: null,
        callbacks: null,
      }),
    });

    const rendered = host.querySelector<HTMLElement>('[data-xnotes-block-id="ws_dom_1"]');
    expect(rendered).not.toBeNull();
    expect(rendered!.classList.contains("xnotes-ws-pattern-grid")).toBe(true);
    expect(rendered!.style.height).toBe("180px");

    // Insert 3 new lines on Line 1 -> widget state tracks cleanly onto Line 7!
    view.dispatch({
      changes: { from: 0, to: 0, insert: "Top A\nTop B\nTop C\n" },
    });
    const fieldState = view.state.field(inlineBlocksField);
    expect(fieldState.blocks[0].anchor.lineNumber).toBe(7);

    view.destroy();
    host.remove();
  });

  it("binds side notes in blank space past a short heading as PARA (not CHAR) so typing more heading text never shifts them sideways", () => {
    const md = "## Step 1\nBody line";
    const doc = createEmptyAnnotationDoc("ShortHeading.md");
    const provider = new MockLayoutProvider(md);

    // "## Step 1" is only 9 chars * 8px = 72px wide; user writes a side note at x = 460..540
    const sideNoteAnchor = computeAnchorForItem({
      itemType: "stroke",
      origin: { x: 460, y: 4 },
      bounds: { left: 460, top: 4, right: 540, bottom: 24 },
      doc,
      provider,
      autoAnchor: true,
      isMove: false,
    });
    expect(sideNoteAnchor.kind).toBe("para");
  });
});
