/**
 * Click Engine for UNI Controls
 * 
 * Provides an authoritative, predictable single left-click lifecycle for Android interaction:
 * - IDLE -> CLICK_PENDING -> COMPLETED / FAILED -> IDLE
 * - Strict bounding to actual rendered video rectangle
 * - Clamping to physical Android device resolution
 * - Duplicate & overlapping click suppression
 * - Comprehensive latency & diagnostic telemetry
 */

import { invoke } from "@tauri-apps/api/core";
import {
  mapClickToDevice,
  type ScaleMode,
  type ClickMappingResult,
} from "./coordinates.ts";

export type ClickLifecycleState = "IDLE" | "CLICK_PENDING" | "COMPLETED" | "FAILED";

export interface ClickDiagnostics {
  state: ClickLifecycleState;
  lastClientX: number | null;
  lastClientY: number | null;
  lastNormX: number | null;
  lastNormY: number | null;
  lastDeviceX: number | null;
  lastDeviceY: number | null;
  isInsideVideo: boolean | null;
  latencyMs: number | null;
  error: string | null;
  totalClicksAccepted: number;
  totalClicksRejected: number;
  totalClicksExecuted: number;
  totalClicksFailed: number;
}

export interface InteractionSettings {
  mouseInputEnabled: boolean;
  leftClickEnabled: boolean;
  scaleMode: ScaleMode;
}

export const DEFAULT_INTERACTION_SETTINGS: InteractionSettings = {
  mouseInputEnabled: true,
  leftClickEnabled: true,
  scaleMode: "fit",
};

export type DiagnosticListener = (diag: ClickDiagnostics) => void;

export class ClickEngine {
  private settings: InteractionSettings = { ...DEFAULT_INTERACTION_SETTINGS };
  private state: ClickLifecycleState = "IDLE";
  private resetTimer: number | null = null;
  private listeners: Set<DiagnosticListener> = new Set();

  private diagnostics: ClickDiagnostics = {
    state: "IDLE",
    lastClientX: null,
    lastClientY: null,
    lastNormX: null,
    lastNormY: null,
    lastDeviceX: null,
    lastDeviceY: null,
    isInsideVideo: null,
    latencyMs: null,
    error: null,
    totalClicksAccepted: 0,
    totalClicksRejected: 0,
    totalClicksExecuted: 0,
    totalClicksFailed: 0,
  };

  constructor(initialSettings?: Partial<InteractionSettings>) {
    if (initialSettings) {
      this.settings = { ...this.settings, ...initialSettings };
    }
  }

  public getSettings(): InteractionSettings {
    return { ...this.settings };
  }

  public updateSettings(updates: Partial<InteractionSettings>) {
    this.settings = { ...this.settings, ...updates };
  }

  public resetSettings(): InteractionSettings {
    this.settings = { ...DEFAULT_INTERACTION_SETTINGS };
    return this.getSettings();
  }

  public getDiagnostics(): ClickDiagnostics {
    return { ...this.diagnostics, state: this.state };
  }

  public subscribe(listener: DiagnosticListener): () => void {
    this.listeners.add(listener);
    listener(this.getDiagnostics());
    return () => this.listeners.delete(listener);
  }

  private notify() {
    const current = this.getDiagnostics();
    this.listeners.forEach((fn) => {
      try {
        fn(current);
      } catch (err) {
        console.warn("ClickEngine listener error:", err);
      }
    });
  }

  /**
   * Processes a physical left-click event.
   * Returns whether click was accepted and dispatched to Android ADB.
   */
  public async handleLeftClick(
    clientX: number,
    clientY: number,
    containerRect: DOMRect | { left: number; top: number; width: number; height: number },
    videoW: number,
    videoH: number,
    physicalWidth: number,
    physicalHeight: number,
    isLandscape: boolean,
    button: number = 0
  ): Promise<{ handled: boolean; reason?: string; mapping?: ClickMappingResult }> {
    // 1. Strict button check: Left click (button 0) only
    if (button !== 0) {
      return { handled: false, reason: "only_left_click_supported" };
    }

    // 2. Settings check
    if (!this.settings.mouseInputEnabled) {
      return { handled: false, reason: "mouse_input_disabled" };
    }
    if (!this.settings.leftClickEnabled) {
      return { handled: false, reason: "left_click_disabled" };
    }

    // 3. Concurrency check: prevent overlapping / duplicate ADB command execution
    if (this.state === "CLICK_PENDING") {
      this.diagnostics.totalClicksRejected++;
      this.notify();
      return { handled: false, reason: "command_already_in_flight" };
    }

    // 4. Transform coordinates & check active video boundaries
    const mapping = mapClickToDevice(
      clientX,
      clientY,
      containerRect,
      videoW,
      videoH,
      this.settings.scaleMode,
      physicalWidth,
      physicalHeight,
      isLandscape
    );

    this.diagnostics.lastClientX = Math.round(clientX);
    this.diagnostics.lastClientY = Math.round(clientY);
    this.diagnostics.isInsideVideo = mapping.isInside;

    if (!mapping.isInside) {
      // Ignored: clicked in letterbox / pillarbox black bars
      this.diagnostics.totalClicksRejected++;
      this.notify();
      return { handled: false, reason: "outside_video_bounds", mapping };
    }

    // 5. Accepted click: initiate CLICK_PENDING lifecycle
    if (this.resetTimer !== null) {
      window.clearTimeout(this.resetTimer);
      this.resetTimer = null;
    }

    this.state = "CLICK_PENDING";
    this.diagnostics.state = "CLICK_PENDING";
    this.diagnostics.lastNormX = parseFloat(mapping.normX.toFixed(4));
    this.diagnostics.lastNormY = parseFloat(mapping.normY.toFixed(4));
    this.diagnostics.lastDeviceX = mapping.deviceX;
    this.diagnostics.lastDeviceY = mapping.deviceY;
    this.diagnostics.error = null;
    this.diagnostics.totalClicksAccepted++;
    this.notify();

    const t0 = performance.now();
    try {
      await invoke("send_input_tap", {
        x: mapping.normX,
        y: mapping.normY,
        duration: 40,
      });

      const elapsed = Math.max(1, Math.round(performance.now() - t0));
      this.state = "COMPLETED";
      this.diagnostics.state = "COMPLETED";
      this.diagnostics.latencyMs = elapsed;
      this.diagnostics.totalClicksExecuted++;
      this.notify();

      this.resetTimer = window.setTimeout(() => {
        this.state = "IDLE";
        this.diagnostics.state = "IDLE";
        this.notify();
        this.resetTimer = null;
      }, 350);

      return { handled: true, mapping };
    } catch (err) {
      const errMsg = typeof err === "string" ? err : String(err || "ADB tap failed");
      this.state = "FAILED";
      this.diagnostics.state = "FAILED";
      this.diagnostics.error = errMsg;
      this.diagnostics.totalClicksFailed++;
      this.notify();

      this.resetTimer = window.setTimeout(() => {
        this.state = "IDLE";
        this.diagnostics.state = "IDLE";
        this.notify();
        this.resetTimer = null;
      }, 1500);

      return { handled: false, reason: errMsg, mapping };
    }
  }

  public resetLifecycle() {
    if (this.resetTimer !== null) {
      window.clearTimeout(this.resetTimer);
      this.resetTimer = null;
    }
    this.state = "IDLE";
    this.diagnostics.state = "IDLE";
    this.diagnostics.error = null;
    this.notify();
  }

  public destroy() {
    this.resetLifecycle();
    this.listeners.clear();
  }
}
