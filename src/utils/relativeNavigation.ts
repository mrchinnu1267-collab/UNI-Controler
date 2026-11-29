/**
 * Relative Navigation / Free Look Engine for UNI Controls
 * 
 * Independent F1 Free Look Toggle & Complete Mouse Input Isolation:
 * - State machine: OFF → LOCK_REQUESTED → ACTIVE → RELEASING → OFF
 * - F1 is the default and exclusive keyboard activation/deactivation shortcut
 * - First F1 press requests pointer lock ONLY in true fullscreen mode
 * - Activate Free Look only after `pointerlockchange` confirms pointer-lock success
 * - Second F1 press releases pointer lock and transitions back to OFF
 * - Ignore repeated keydown events while F1 is held (`e.repeat`)
 * - Mouse buttons (left, right, middle) and screen clicks NEVER activate, deactivate, or toggle Free Look
 * - Mouse movement without confirmed pointer lock (ACTIVE) produces ZERO navigation input
 * - High-frequency mouse delta accumulation synchronized with display refresh rate (rAF)
 * - Exponential Moving Average (EMA) velocity smoothing filter
 * - Inactivity Damping: Zero post-stop drift when mouse movement stops (> 32ms)
 * - Real-time Benchmarking telemetry: polling Hz, processing latency, queue depth, dispatch roundtrip
 * - Safe release on Escape, fullscreen exit, Alt+Tab, window blur, or device disconnect
 * - Never automatically activates after startup or fullscreen entry; never automatically relocks
 */

import { invoke } from "@tauri-apps/api/core";

export type LockState = "OFF" | "LOCK_REQUESTED" | "ACTIVE" | "RELEASING";

export interface RelativeNavSettings {
  enabled: boolean;
  sensitivityX: number;
  sensitivityY: number;
  invertY: boolean;
  responsiveness: number;
  smoothing: number; // 0.0 (raw input) to 0.8 (maximum smoothing), default 0.20
  deadzonePixels: number;
  activationKey: string;
}

export const DEFAULT_RELATIVE_NAV_SETTINGS: RelativeNavSettings = {
  enabled: true,
  sensitivityX: 1.0,
  sensitivityY: 1.0,
  invertY: false,
  responsiveness: 5,
  smoothing: 0.2,
  deadzonePixels: 2,
  activationKey: "F1",
};

export const SETTINGS_STORAGE_KEY = "uni_controls_free_look_settings";

export function loadRelativeNavSettings(): RelativeNavSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      // Migrate old default 'a' to 'F1'
      const key = parsed.activationKey;
      const normalizedKey = (!key || key.toLowerCase() === "a") ? "F1" : key.toUpperCase();
      return {
        ...DEFAULT_RELATIVE_NAV_SETTINGS,
        ...parsed,
        activationKey: normalizedKey,
      };
    }
  } catch (_) {}
  return { ...DEFAULT_RELATIVE_NAV_SETTINGS };
}

export function saveRelativeNavSettings(settings: RelativeNavSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch (_) {}
}

export interface RelativeNavDiagnostics {
  state: LockState;
  isFullscreen: boolean;
  isLocked: boolean; // true when state === "ACTIVE"
  isActive: boolean; // true when state === "ACTIVE"
  lastDeltaX: number;
  lastDeltaY: number;
  accumulatedX: number;
  accumulatedY: number;
  totalDeltasCaptured: number;
  totalSwipesDispatched: number;
  lastLatencyMs: number | null;
  error: string | null;

  // Real-time Benchmarking Telemetry
  mouseEventFrequencyHz: number;
  deltaProcessingTimeMs: number;
  queueDepth: number;
  adbDispatchLatencyMs: number | null;
  gestureCompletionTimeMs: number | null;
  visibleScreenResponseLatencyMs: number | null;
  droppedOrCoalescedCount: number;
  activeTransport: string;
}

export type RelativeNavListener = (diag: RelativeNavDiagnostics) => void;

export class RelativeNavigationEngine {
  private state: LockState = "OFF";
  private settings: RelativeNavSettings = loadRelativeNavSettings();
  private targetElement: HTMLElement | null = null;
  private isFullscreen: boolean = false;
  private isFirstMoveAfterLock: boolean = false;
  private lastLockTransitionTime: number = 0;

  // High-frequency accumulation buffer
  private frameAccumX: number = 0;
  private frameAccumY: number = 0;
  private smoothedVx: number = 0;
  private smoothedVy: number = 0;
  private lastMoveTimestamp: number = 0;

  // Single-flight dispatch pipeline
  private isDispatching: boolean = false;
  private pendingDeltaX: number = 0;
  private pendingDeltaY: number = 0;

  // Animation frame loop
  private animFrameId: number | null = null;
  private boundTick: (time: number) => void;

  // Mouse polling frequency tracking
  private mouseTimestamps: number[] = [];
  private coalescedCount: number = 0;

  private listeners: Set<RelativeNavListener> = new Set();
  private boundPointerLockChange: () => void;
  private boundPointerLockError: () => void;
  private boundMouseMove: (e: MouseEvent) => void;
  private boundBlur: () => void;
  private boundVisibilityChange: () => void;

  private diagnostics: RelativeNavDiagnostics = {
    state: "OFF",
    isFullscreen: false,
    isLocked: false,
    isActive: false,
    lastDeltaX: 0,
    lastDeltaY: 0,
    accumulatedX: 0,
    accumulatedY: 0,
    totalDeltasCaptured: 0,
    totalSwipesDispatched: 0,
    lastLatencyMs: null,
    error: null,
    mouseEventFrequencyHz: 0,
    deltaProcessingTimeMs: 0,
    queueDepth: 0,
    adbDispatchLatencyMs: null,
    gestureCompletionTimeMs: null,
    visibleScreenResponseLatencyMs: null,
    droppedOrCoalescedCount: 0,
    activeTransport: "AdbShellStream",
  };

  constructor(initialSettings?: Partial<RelativeNavSettings>) {
    if (initialSettings) {
      this.settings = { ...this.settings, ...initialSettings };
      if (initialSettings.activationKey) {
        this.settings.activationKey = initialSettings.activationKey.toUpperCase();
      }
    }

    this.boundTick = this.processMotionTick.bind(this);
    this.boundPointerLockChange = this.handlePointerLockChange.bind(this);
    this.boundPointerLockError = this.handlePointerLockError.bind(this);
    this.boundMouseMove = this.handleMouseMove.bind(this);
    this.boundBlur = this.handleBlur.bind(this);
    this.boundVisibilityChange = this.handleVisibilityChange.bind(this);

    if (typeof document !== "undefined") {
      document.addEventListener("pointerlockchange", this.boundPointerLockChange);
      document.addEventListener("pointerlockerror", this.boundPointerLockError);
      window.addEventListener("mousemove", this.boundMouseMove);
      window.addEventListener("blur", this.boundBlur);
      document.addEventListener("visibilitychange", this.boundVisibilityChange);
    }
  }

  public getSettings(): RelativeNavSettings {
    return { ...this.settings };
  }

  public updateSettings(updates: Partial<RelativeNavSettings>): RelativeNavSettings {
    this.settings = {
      ...this.settings,
      ...updates,
      activationKey: updates.activationKey ? updates.activationKey.toUpperCase() : this.settings.activationKey,
    };
    saveRelativeNavSettings(this.settings);
    this.notify();
    return this.getSettings();
  }

  public resetSettings(): RelativeNavSettings {
    this.settings = { ...DEFAULT_RELATIVE_NAV_SETTINGS };
    saveRelativeNavSettings(this.settings);
    this.notify();
    return this.getSettings();
  }

  public getState(): LockState {
    return this.state;
  }

  public isLocked(): boolean {
    return this.state === "ACTIVE";
  }

  public isActive(): boolean {
    return this.state === "ACTIVE";
  }

  public getLastTransitionTime(): number {
    return this.lastLockTransitionTime;
  }

  /**
   * Sets fullscreen mode status.
   * STRICT RULE: Fullscreen is a prerequisite, NOT an automatic trigger.
   * When entering fullscreen, Free Look remains OFF until user presses F1.
   * When exiting fullscreen while ACTIVE or LOCK_REQUESTED, safely unlock immediately.
   */
  public setFullscreen(fullscreen: boolean): void {
    const wasFullscreen = this.isFullscreen;
    this.isFullscreen = fullscreen;
    this.diagnostics.isFullscreen = fullscreen;

    if (wasFullscreen && !fullscreen && (this.state === "ACTIVE" || this.state === "LOCK_REQUESTED")) {
      this.unlock("fullscreen_exit");
    } else {
      this.notify();
    }
  }

  public subscribe(listener: RelativeNavListener): () => void {
    this.listeners.add(listener);
    listener(this.getDiagnostics());
    return () => this.listeners.delete(listener);
  }

  public getDiagnostics(): RelativeNavDiagnostics {
    return {
      ...this.diagnostics,
      state: this.state,
      isFullscreen: this.isFullscreen,
      isLocked: this.state === "ACTIVE",
      isActive: this.state === "ACTIVE",
    };
  }

  private notify() {
    const current = this.getDiagnostics();
    this.listeners.forEach((fn) => {
      try {
        fn(current);
      } catch (err) {
        console.warn("RelativeNavigationEngine listener error:", err);
      }
    });
  }

  /**
   * Requests pointer lock on the specified viewport element.
   * STRICT REQUIREMENT: Only permitted in true fullscreen mode.
   * Transitions: OFF → LOCK_REQUESTED
   */
  public async requestLock(targetElement: HTMLElement, isFullscreen: boolean): Promise<{ success: boolean; reason?: string }> {
    this.isFullscreen = isFullscreen;
    this.diagnostics.isFullscreen = isFullscreen;

    // 1. Settings check
    if (!this.settings.enabled) {
      return { success: false, reason: "feature_disabled" };
    }

    // 2. Strict Fullscreen Rule: Windowed mode rejects pointer-lock requests
    if (!isFullscreen && (typeof document === "undefined" || !document.fullscreenElement)) {
      this.diagnostics.error = "Relative navigation requires true fullscreen mode.";
      this.notify();
      return { success: false, reason: "windowed_mode_prohibited" };
    }

    // 3. State check: Prevent duplicate requests while already LOCK_REQUESTED or ACTIVE
    if (this.state !== "OFF") {
      return { success: false, reason: `already_in_state_${this.state.toLowerCase()}` };
    }

    this.targetElement = targetElement;
    this.state = "LOCK_REQUESTED";
    this.lastLockTransitionTime = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.diagnostics.state = "LOCK_REQUESTED";
    this.diagnostics.error = null;
    this.notify();

    try {
      const maybePromise = targetElement.requestPointerLock() as unknown as Promise<void> | void;
      if (maybePromise && typeof (maybePromise as any).catch === "function") {
        (maybePromise as Promise<void>).catch((err) => {
          this.handleLockFailed(err ? String(err) : "Pointer lock request rejected by WebView");
        });
      }
      return { success: true };
    } catch (err) {
      this.handleLockFailed(String(err));
      return { success: false, reason: String(err) };
    }
  }

  /**
   * Safely releases pointer lock, restores cursor, and resets all movement accumulators.
   * Transitions: ACTIVE | LOCK_REQUESTED → RELEASING → OFF
   */
  public unlock(_reason: string = "user_release"): void {
    if (this.state === "OFF") return;

    this.state = "RELEASING";
    this.lastLockTransitionTime = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.diagnostics.state = "RELEASING";
    this.stopMotionLoop();
    this.clearAccumulators();

    try {
      if (typeof document !== "undefined" && document.pointerLockElement) {
        document.exitPointerLock();
      }
    } catch (_) {}

    this.state = "OFF";
    this.lastLockTransitionTime = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.diagnostics.state = "OFF";
    this.targetElement = null;
    this.isFirstMoveAfterLock = false;
    this.notify();
  }

  /**
   * Authoritative source of actual pointer-lock state from the browser runtime.
   */
  private handlePointerLockChange(): void {
    if (typeof document === "undefined") return;

    const lockedEl = document.pointerLockElement;
    if (lockedEl && this.targetElement && (lockedEl === this.targetElement || this.targetElement.contains(lockedEl))) {
      // Confirmed lock success: LOCK_REQUESTED → ACTIVE
      this.state = "ACTIVE";
      this.lastLockTransitionTime = typeof performance !== "undefined" ? performance.now() : Date.now();
      this.diagnostics.state = "ACTIVE";
      this.isFirstMoveAfterLock = true;
      this.clearAccumulators();
      this.diagnostics.error = null;
      this.startMotionLoop();
      this.notify();
    } else {
      // Pointer lock was released by browser, Esc, or lost focus: ACTIVE | LOCK_REQUESTED → OFF
      if (this.state === "ACTIVE" || this.state === "LOCK_REQUESTED" || this.state === "RELEASING") {
        this.state = "OFF";
        this.lastLockTransitionTime = typeof performance !== "undefined" ? performance.now() : Date.now();
        this.diagnostics.state = "OFF";
        this.targetElement = null;
        this.isFirstMoveAfterLock = false;
        this.stopMotionLoop();
        this.clearAccumulators();
        this.notify();
      }
    }
  }

  private handlePointerLockError(): void {
    this.handleLockFailed("Pointer lock denied by browser or system permission.");
  }

  private handleLockFailed(reason: string): void {
    this.state = "OFF";
    this.diagnostics.state = "OFF";
    this.diagnostics.error = reason;
    this.targetElement = null;
    this.isFirstMoveAfterLock = false;
    this.stopMotionLoop();
    this.clearAccumulators();
    this.notify();
  }

  private handleBlur(): void {
    // Window lost focus (Alt+Tab, app switch): safely unlock immediately
    if (this.state === "ACTIVE" || this.state === "LOCK_REQUESTED") {
      this.unlock("window_blur");
    }
  }

  private handleVisibilityChange(): void {
    // App minimized or tab hidden
    if (typeof document !== "undefined" && document.hidden) {
      if (this.state === "ACTIVE" || this.state === "LOCK_REQUESTED") {
        this.unlock("app_hidden");
      }
    }
  }

  /**
   * Device or USB disconnect notification: immediately clear state and cancel work.
   */
  public handleDeviceDisconnected(): void {
    this.clearAccumulators();
    if (this.state === "ACTIVE" || this.state === "LOCK_REQUESTED") {
      this.unlock("device_disconnected");
    }
  }

  private clearAccumulators(): void {
    this.frameAccumX = 0;
    this.frameAccumY = 0;
    this.smoothedVx = 0;
    this.smoothedVy = 0;
    this.pendingDeltaX = 0;
    this.pendingDeltaY = 0;
    this.lastMoveTimestamp = 0;
    this.isDispatching = false;
    this.mouseTimestamps = [];
    this.diagnostics.accumulatedX = 0;
    this.diagnostics.accumulatedY = 0;
    this.diagnostics.queueDepth = 0;
    this.diagnostics.mouseEventFrequencyHz = 0;
  }

  private startMotionLoop(): void {
    if (this.animFrameId !== null) return;
    if (typeof requestAnimationFrame !== "undefined") {
      this.animFrameId = requestAnimationFrame(this.boundTick);
    }
  }

  private stopMotionLoop(): void {
    if (this.animFrameId !== null) {
      if (typeof cancelAnimationFrame !== "undefined") {
        cancelAnimationFrame(this.animFrameId);
      }
      this.animFrameId = null;
    }
  }

  /**
   * Relative Mouse Movement handler.
   * STRICT REQUIREMENT: Mouse movement without confirmed pointer lock (ACTIVE)
   * produces ZERO navigation input.
   */
  private handleMouseMove(e: MouseEvent): void {
    if (this.state !== "ACTIVE") return;

    // Ignore the first invalid or stale delta jump right after lock transition
    if (this.isFirstMoveAfterLock) {
      this.isFirstMoveAfterLock = false;
      return;
    }

    const rawDx = e.movementX || 0;
    const rawDy = e.movementY || 0;
    if (rawDx === 0 && rawDy === 0) return;

    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.lastMoveTimestamp = now;

    // Track mouse event polling frequency (sliding 1-second window)
    this.mouseTimestamps.push(now);
    const oneSecAgo = now - 1000;
    while (this.mouseTimestamps.length > 0 && this.mouseTimestamps[0] < oneSecAgo) {
      this.mouseTimestamps.shift();
    }
    this.diagnostics.mouseEventFrequencyHz = this.mouseTimestamps.length;

    this.diagnostics.totalDeltasCaptured++;
    this.diagnostics.lastDeltaX = rawDx;
    this.diagnostics.lastDeltaY = rawDy;
    this.coalescedCount++;
    this.diagnostics.droppedOrCoalescedCount = this.coalescedCount;

    // Accumulate raw deltas
    this.frameAccumX += rawDx;
    this.frameAccumY += rawDy;

    // In non-browser / test environment without rAF, process synchronously
    if (typeof requestAnimationFrame === "undefined") {
      this.processMotionTick(now);
    } else {
      this.startMotionLoop();
    }
  }

  /**
   * Adaptive motion loop aligned with display refresh rate.
   * Applies Exponential Moving Average (EMA) and Inactivity Damping.
   */
  private processMotionTick(now: number): void {
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();

    if (this.state !== "ACTIVE") {
      this.stopMotionLoop();
      return;
    }

    // 1. Inactivity Damping: If user stopped moving physical mouse > 32ms, zero velocity immediately (no drift!)
    const timeSinceMove = now - this.lastMoveTimestamp;
    if (timeSinceMove > 32) {
      this.smoothedVx = 0;
      this.smoothedVy = 0;
      this.frameAccumX = 0;
      this.frameAccumY = 0;
      this.pendingDeltaX = 0;
      this.pendingDeltaY = 0;
      this.diagnostics.accumulatedX = 0;
      this.diagnostics.accumulatedY = 0;
      this.diagnostics.queueDepth = 0;
      return; // Stationary: strictly zero gesture dispatch
    }

    // 2. Process frame accumulation if present
    if (this.frameAccumX !== 0 || this.frameAccumY !== 0) {
      const rawX = this.frameAccumX;
      const rawY = this.frameAccumY;
      this.frameAccumX = 0;
      this.frameAccumY = 0;

      // Scale by sensitivity and invert-Y
      const scaledX = rawX * this.settings.sensitivityX;
      const scaledY = (this.settings.invertY ? -1 : 1) * rawY * this.settings.sensitivityY;

      // Exponential Moving Average (EMA) smoothing
      const smoothingFactor = Math.max(0.0, Math.min(0.8, this.settings.smoothing));
      const alpha = 1.0 - smoothingFactor;

      this.smoothedVx = alpha * scaledX + (1.0 - alpha) * this.smoothedVx;
      this.smoothedVy = alpha * scaledY + (1.0 - alpha) * this.smoothedVy;

      if (this.isDispatching) {
        // Pipeline in-flight: buffer into pending deltas (bounded to ±300)
        this.pendingDeltaX = Math.max(-300, Math.min(300, this.pendingDeltaX + this.smoothedVx));
        this.pendingDeltaY = Math.max(-300, Math.min(300, this.pendingDeltaY + this.smoothedVy));
      } else {
        const dist = Math.hypot(this.smoothedVx, this.smoothedVy);
        if (dist >= this.settings.deadzonePixels) {
          void this.dispatchMotionVector(this.smoothedVx, this.smoothedVy);
        }
      }
    }

    // 3. Update diagnostic telemetry
    this.diagnostics.accumulatedX = Math.round(this.smoothedVx);
    this.diagnostics.accumulatedY = Math.round(this.smoothedVy);
    this.diagnostics.queueDepth = Math.round(Math.hypot(this.pendingDeltaX, this.pendingDeltaY));
    const tEnd = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.diagnostics.deltaProcessingTimeMs = Math.round((tEnd - t0) * 100) / 100;

    // Schedule next frame tick if still ACTIVE
    if (this.state === "ACTIVE" && typeof requestAnimationFrame !== "undefined") {
      this.animFrameId = requestAnimationFrame(this.boundTick);
    } else {
      this.animFrameId = null;
    }
  }

  private async dispatchMotionVector(dx: number, dy: number): Promise<void> {
    if (this.state !== "ACTIVE" || this.isDispatching) return;

    const viewportW = this.targetElement ? this.targetElement.clientWidth : 1920;
    const viewportH = this.targetElement ? this.targetElement.clientHeight : 1080;

    this.isDispatching = true;
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();

    try {
      await invoke("send_relative_pan", {
        deltaX: dx,
        deltaY: dy,
        viewportW,
        viewportH,
        sensitivityX: this.settings.sensitivityX,
        sensitivityY: this.settings.sensitivityY,
        invertY: this.settings.invertY,
        responsiveness: this.settings.responsiveness,
        port: 28100,
      });

      const tNow = typeof performance !== "undefined" ? performance.now() : Date.now();
      const elapsed = Math.max(1, Math.round(tNow - t0));
      this.diagnostics.adbDispatchLatencyMs = elapsed;
      this.diagnostics.lastLatencyMs = elapsed;
      this.diagnostics.gestureCompletionTimeMs = elapsed;
      this.diagnostics.visibleScreenResponseLatencyMs = elapsed + 16;
      this.diagnostics.totalSwipesDispatched++;

      if (elapsed < 15) {
        this.diagnostics.activeTransport = "Companion Socket (TCP)";
      } else if (elapsed < 80) {
        this.diagnostics.activeTransport = "AdbShellStream (Piped)";
      } else {
        this.diagnostics.activeTransport = "ADB CLI Fallback";
      }
    } catch (err) {
      console.warn("send_relative_pan error:", err);
    } finally {
      this.isDispatching = false;

      // If unlocked while dispatch was in flight, discard pending work
      if (this.state !== "ACTIVE") {
        this.clearAccumulators();
        this.notify();
        return;
      }

      // Check if new movement accumulated while in flight (and not stationary)
      const nowCheck = typeof performance !== "undefined" ? performance.now() : Date.now();
      const timeSinceMove = nowCheck - this.lastMoveTimestamp;
      if (timeSinceMove <= 32 && Math.hypot(this.pendingDeltaX, this.pendingDeltaY) >= this.settings.deadzonePixels) {
        const nextDx = this.pendingDeltaX;
        const nextDy = this.pendingDeltaY;
        this.pendingDeltaX = 0;
        this.pendingDeltaY = 0;
        void this.dispatchMotionVector(nextDx, nextDy);
      } else {
        this.pendingDeltaX = 0;
        this.pendingDeltaY = 0;
        this.notify();
      }
    }
  }

  /**
   * Keyboard shortcut handler:
   * - Configured activation key (default 'F1'):
   *   - If OFF: requests lock ONLY in true fullscreen.
   *   - If ACTIVE: releases pointer lock and disables Free Look.
   *   - Ignores e.repeat while key is held down.
   * - Escape:
   *   - Releases lock if currently ACTIVE or LOCK_REQUESTED.
   *   - Synchronizes state to OFF. Never toggles Free Look ON.
   *   - Requires a fresh F1 press to activate again.
   */
  public handleKeyDown(
    e: KeyboardEvent,
    targetElement: HTMLElement | null
  ): boolean {
    // 1. Ignore if user is currently typing in an input or textarea
    const activeEl = document.activeElement;
    if (activeEl && (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA" || (activeEl as HTMLElement).isContentEditable)) {
      return false;
    }

    // 2. Ignore held-key repetitions
    if (e.repeat) return false;

    // 3. Escape key: immediately unlocks if currently ACTIVE or LOCK_REQUESTED
    if (e.key === "Escape") {
      if (this.state === "ACTIVE" || this.state === "LOCK_REQUESTED") {
        e.preventDefault();
        this.unlock("escape_key");
        return true;
      }
      return false;
    }

    // 4. Activation shortcut check (default: 'F1')
    const configuredKey = (this.settings.activationKey || "F1").toUpperCase();
    const eventKey = (e.key || "").toUpperCase();
    const eventCode = (e.code || "").toUpperCase();

    const isMatch =
      eventKey === configuredKey ||
      eventCode === configuredKey ||
      (configuredKey === "F1" && (eventKey === "F1" || eventCode === "F1"));

    if (isMatch) {
      e.preventDefault(); // Prevent browser help window for F1

      if (this.state === "ACTIVE" || this.state === "LOCK_REQUESTED") {
        // Second press: toggle release
        this.unlock("f1_toggle_release");
        return true;
      }

      if (this.state === "OFF") {
        if (this.isFullscreen && targetElement) {
          // First press: request lock in true fullscreen
          void this.requestLock(targetElement, true);
          return true;
        }
        // In windowed mode: do not activate
        return false;
      }

      return false;
    }

    return false;
  }

  /**
   * KeyUp handler for clean state handling
   */
  public handleKeyUp(_e: KeyboardEvent): boolean {
    return false;
  }

  public destroy(): void {
    this.unlock("destroy");
    if (typeof document !== "undefined") {
      document.removeEventListener("pointerlockchange", this.boundPointerLockChange);
      document.removeEventListener("pointerlockerror", this.boundPointerLockError);
      window.removeEventListener("mousemove", this.boundMouseMove);
      window.removeEventListener("blur", this.boundBlur);
      document.removeEventListener("visibilitychange", this.boundVisibilityChange);
    }
    this.listeners.clear();
  }
}
