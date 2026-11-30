import { SideButtonAction } from "../core/types";

/** Barrel (2), secondary/middle barrel (4), and eraser tip/tail (32) W3C PointerEvent button bits. */
export const STYLUS_BTN_MASK = 2 | 4 | 32;

export function isStylusEvent(e: { pointerType?: string }): boolean {
  return e.pointerType === "pen" || e.pointerType === "eraser";
}

export function isSideButtonCode(button: number): boolean {
  return button === 2 || button === 5 || button === 1;
}

/**
 * True when a pointer event carries a stylus side-button or tail-eraser signal.
 * Handles both standard W3C bits (2/4/32) AND Samsung Galaxy Tab S9 Android WebView
 * quirk where pressing the S Pen side button while hovering (`pressure === 0`) fires
 * `pointerdown`/`pointermove` with `buttons !== 0`.
 */
export function isPenSideButtonRaw(e: PointerEvent): boolean {
  if (e.pointerType === "eraser") return true;
  if (isStylusEvent(e)) {
    if ((e.buttons & STYLUS_BTN_MASK) !== 0) return true;
    if (e.type === "pointerdown" && isSideButtonCode(e.button)) return true;
    // Physical S Pen tip contact always has `pressure > 0`. In air (`pressure === 0`),
    // `buttons !== 0` or `pointerdown` only occurs when the S Pen barrel button is pressed.
    if (
      e.pressure === 0 &&
      (e.buttons !== 0 || e.type === "pointerdown") &&
      e.type !== "pointerup" &&
      e.type !== "pointercancel" &&
      e.type !== "pointerout" &&
      e.type !== "pointerleave"
    ) {
      return true;
    }
  }
  if (e.pointerType === "mouse") {
    return (
      (e.buttons & (2 | 32)) !== 0 ||
      (e.type === "pointerdown" && (e.button === 2 || e.button === 5))
    );
  }
  return false;
}

export function isStylusHoverOnly(e: PointerEvent): boolean {
  return isStylusEvent(e) && e.pressure === 0 && e.buttons === 0;
}

export function isStylusButtonKey(e: KeyboardEvent): boolean {
  const k = e.key || "";
  const c = e.code || "";
  return (
    k === "F21" ||
    c === "F21" ||
    /^StylusButton/i.test(k) ||
    /^StylusButton/i.test(c)
  );
}

/**
 * Extracts all high-frequency coalesced pointer events on 120Hz/240Hz S Pen digitizers,
 * falling back gracefully when `getCoalescedEvents` is unavailable or returns empty.
 */
export function extractCoalescedEvents(e: PointerEvent): PointerEvent[] {
  if (typeof e.getCoalescedEvents === "function") {
    try {
      const list = e.getCoalescedEvents();
      if (list && list.length > 0) return list;
    } catch {
      // Some WebViews throw if called on non-move events
    }
  }
  return [e];
}

/**
 * Battle-tested Samsung Galaxy Tab S9 S Pen side-button latch (ported from
 * `Markdown Render Studio` & `XNotes MD StylusButtons.kt`).
 *
 * Handles:
 *  - Standard W3C barrel/eraser bitmasks (`buttons & (2 | 4 | 32)`).
 *  - Air-hover barrel press transitioning onto glass contact (where Android Chromium's
 *    `ACTION_MOVE` often drops bit 2 and reports `buttons === 1`).
 *  - Samsung One UI 200ms split contact segments (`pointerup` -> 30ms gap -> new `pointerdown`).
 *  - Dedicated tail-eraser styluses (`pointerType === 'eraser'`).
 *  - Optional `eraser-toggle` mode (hover-click S Pen side button to toggle Eraser on/off).
 */
export class StylusButtonLatch {
  private motionHeld = false;
  private keyHeld = false;
  private airLatched = false;
  private hoverGraceUntil = 0;
  private contactLatched = false;
  private contactSawBit = false;
  private inContact = false;
  private zeroMoveCount = 0;
  private releaseTimer = 0;
  private lastEv: Event | null = null;

  /** Toggle state used when `sideButtonAction === 'eraser-toggle'`. */
  private toggleActive = false;
  private lastToggleMs = 0;

  constructor(private readonly onChange?: () => void) {}

  get held(): boolean {
    return (
      this.motionHeld ||
      this.keyHeld ||
      this.airLatched ||
      this.contactLatched ||
      performance.now() < this.hoverGraceUntil
    );
  }

  get toggled(): boolean {
    return this.toggleActive;
  }

  setToggled(val: boolean): void {
    if (this.toggleActive !== val) {
      this.toggleActive = val;
      this.onChange?.();
    }
  }

  private notify(prev: boolean): void {
    if (this.held !== prev) {
      this.onChange?.();
    }
  }

  private armReleaseTimer(ms: number): void {
    window.clearTimeout(this.releaseTimer);
    this.releaseTimer = window.setTimeout(() => {
      this.releaseTimer = 0;
      if (!this.contactLatched) {
        this.motionHeld = false;
        this.airLatched = false;
      }
      this.hoverGraceUntil = 0;
      this.onChange?.();
    }, ms);
  }

  onPointer(e: PointerEvent, action: SideButtonAction = "eraser-hold"): void {
    if (e === this.lastEv) return;
    this.lastEv = e;
    const stylus = isStylusEvent(e);
    if (!stylus && e.pointerType !== "mouse") return;

    const prev = this.held;
    const now = performance.now();
    const explicitBit =
      e.pointerType === "eraser" ||
      (stylus &&
        ((e.buttons & STYLUS_BTN_MASK) !== 0 ||
          (e.type === "pointerdown" && isSideButtonCode(e.button)))) ||
      (e.pointerType === "mouse" &&
        ((e.buttons & (2 | 32)) !== 0 ||
          (e.type === "pointerdown" && (e.button === 2 || e.button === 5))));
    const rawBtn = explicitBit || isPenSideButtonRaw(e);

    // Handle hover-click toggle mode cleanly on rising edge while hovering
    if (
      action === "eraser-toggle" &&
      stylus &&
      e.pressure === 0 &&
      rawBtn &&
      !prev &&
      now - this.lastToggleMs > 280
    ) {
      this.lastToggleMs = now;
      this.toggleActive = !this.toggleActive;
      this.onChange?.();
    }

    // 1. Stylus hovering in the air (`pressure === 0`)
    if (stylus && e.pressure === 0) {
      if (
        rawBtn &&
        e.type !== "pointerup" &&
        e.type !== "pointercancel" &&
        e.type !== "pointerout" &&
        e.type !== "pointerleave"
      ) {
        window.clearTimeout(this.releaseTimer);
        this.releaseTimer = 0;
        this.zeroMoveCount = 0;
        this.motionHeld = true;
        this.airLatched = true;
        this.hoverGraceUntil = now + 220;
      } else if (e.type === "pointermove" && e.buttons === 0) {
        this.zeroMoveCount++;
        if (this.zeroMoveCount >= 4 || !this.airLatched) {
          window.clearTimeout(this.releaseTimer);
          this.releaseTimer = 0;
          this.motionHeld = false;
          this.airLatched = false;
          this.contactLatched = false;
          this.inContact = false;
          this.hoverGraceUntil = 0;
        } else if (this.motionHeld || this.airLatched) {
          this.motionHeld = false;
          this.hoverGraceUntil = Math.min(
            this.hoverGraceUntil || now + 90,
            now + 90
          );
          this.armReleaseTimer(95);
        }
      } else if (e.type === "pointerup" || e.type === "pointercancel") {
        if (this.inContact) {
          const wasErasingContact =
            this.contactLatched || this.motionHeld || this.airLatched;
          this.inContact = false;
          this.contactLatched = false;
          this.contactSawBit = false;
          this.airLatched = false;
          this.motionHeld = (e.buttons & STYLUS_BTN_MASK) !== 0;
          if (wasErasingContact && !this.motionHeld) {
            this.hoverGraceUntil = now + 95;
            this.armReleaseTimer(100);
          } else {
            window.clearTimeout(this.releaseTimer);
            this.releaseTimer = 0;
            this.hoverGraceUntil = 0;
          }
        } else if (
          this.motionHeld ||
          this.airLatched ||
          now < this.hoverGraceUntil
        ) {
          this.motionHeld = false;
          this.hoverGraceUntil = now + 180;
          this.armReleaseTimer(185);
        }
      }
      this.notify(prev);
      return;
    }

    // 2. Active screen contact (`pressure > 0` on stylus, or mouse)
    this.zeroMoveCount = 0;
    if (e.type === "pointerup" || e.type === "pointercancel") {
      const wasErasingContact =
        stylus && (this.contactLatched || this.motionHeld || this.airLatched);
      this.inContact = false;
      this.contactLatched = false;
      this.contactSawBit = false;
      this.airLatched = false;
      this.motionHeld = stylus && (e.buttons & STYLUS_BTN_MASK) !== 0;
      if (wasErasingContact && !this.motionHeld) {
        this.hoverGraceUntil = now + 95;
        this.armReleaseTimer(100);
      } else {
        window.clearTimeout(this.releaseTimer);
        this.releaseTimer = 0;
        this.hoverGraceUntil = 0;
      }
      this.notify(prev);
      return;
    }

    if (
      e.type === "pointerdown" ||
      e.type === "pointermove" ||
      e.type === "pointerrawupdate"
    ) {
      const wasInContact = this.inContact;
      this.inContact = true;
      if (explicitBit) {
        window.clearTimeout(this.releaseTimer);
        this.releaseTimer = 0;
        this.motionHeld = true;
        if (
          !wasInContact ||
          e.type === "pointerdown" ||
          this.airLatched ||
          this.contactLatched
        ) {
          this.contactLatched = true;
          this.contactSawBit = false;
        } else {
          this.contactSawBit = true;
        }
        this.hoverGraceUntil = 0;
      } else if (
        !wasInContact &&
        stylus &&
        (this.airLatched || this.motionHeld || now < this.hoverGraceUntil)
      ) {
        window.clearTimeout(this.releaseTimer);
        this.releaseTimer = 0;
        this.contactLatched = true;
        this.contactSawBit = false;
        this.motionHeld = false;
        this.hoverGraceUntil = 0;
      } else if (
        (this.contactSawBit && !this.contactLatched) ||
        e.pointerType === "mouse"
      ) {
        this.motionHeld = false;
        this.contactLatched = false;
        this.airLatched = false;
      }
    }

    this.notify(prev);
  }

  /** Returns the effective override tool ('eraser' | 'lasso' | null) for this pointer event. */
  effectiveOverride(
    e: PointerEvent,
    action: SideButtonAction
  ): "eraser" | "lasso" | null {
    if (e.pointerType === "eraser") return "eraser";
    if (action === "none") return null;
    if (action === "eraser-toggle") {
      return this.toggleActive ? "eraser" : null;
    }
    const active =
      isPenSideButtonRaw(e) || (isStylusEvent(e) && this.held);
    if (!active) return null;
    return action === "lasso-hold" ? "lasso" : "eraser";
  }

  onKey(
    e: KeyboardEvent,
    down: boolean,
    action: SideButtonAction = "eraser-hold"
  ): boolean {
    if (!isStylusButtonKey(e)) return false;
    const prev = this.held;
    if (action === "eraser-toggle" && down && !this.keyHeld) {
      this.toggleActive = !this.toggleActive;
      this.onChange?.();
    }
    this.keyHeld = down;
    this.notify(prev);
    return true;
  }

  endContact(keepMotion = false): void {
    const prev = this.held;
    this.inContact = false;
    this.contactLatched = false;
    this.contactSawBit = false;
    if (!keepMotion && !this.releaseTimer) {
      this.airLatched = false;
      this.hoverGraceUntil = 0;
      this.motionHeld = false;
    }
    this.notify(prev);
  }

  reset(): void {
    window.clearTimeout(this.releaseTimer);
    this.releaseTimer = 0;
    const prev = this.held;
    this.inContact = false;
    this.motionHeld = false;
    this.keyHeld = false;
    this.airLatched = false;
    this.hoverGraceUntil = 0;
    this.contactLatched = false;
    this.contactSawBit = false;
    this.zeroMoveCount = 0;
    this.notify(prev);
  }
}
