/**
 * Unified Input Engine for UNI Controls
 * 
 * Central authoritative event processor for keyboard, mouse, and directional controls.
 * Implements:
 * - Clean Edit Mode vs Play Mode isolation
 * - Pointer Lock state machine
 * - Bounded input queues with zero-drift idle discarding
 * - Native sustained touch hold-and-release
 * - Normalized WASD + Arrow key directional loops
 * - Fail-safe auto-release on window blur / focus loss / disconnect
 */

import { invoke } from "@tauri-apps/api/core";

export type InputMode = "play" | "edit";

export interface InputEngineConfig {
  getMode: () => InputMode;
  isMouseLocked: () => boolean;
  onLatencyUpdate?: (latencyMs: number) => void;
  onError?: (err: unknown) => void;
}

export class InputEngine {
  private config: InputEngineConfig;
  private isFiring: boolean = false;
  private currentFirePos: { x: number; y: number } = { x: 0.84, y: 0.52 };
  private activeMovementKeys: Set<string> = new Set();
  private movementInterval: number | null = null;
  private isSwipeInFlight: boolean = false;
  private pendingCameraDelta: { x: number; y: number } = { x: 0, y: 0 };
  private lastMouseMoveTime: number = 0;
  private lastScopeToggleTime: number = 0;

  constructor(config: InputEngineConfig) {
    this.config = config;
  }

  public updateConfig(config: Partial<InputEngineConfig>) {
    this.config = { ...this.config, ...config };
  }

  /**
   * Normalizes raw event key to standard mapping identifier
   */
  public static normalizeKey(rawKey: string): string {
    const keyMap: Record<string, string> = {
      " ": "SPACE",
      ArrowUp: "UP",
      ArrowDown: "DOWN",
      ArrowLeft: "LEFT",
      ArrowRight: "RIGHT",
      Control: "CTRL",
      Shift: "SHIFT",
      Alt: "ALT",
      Escape: "ESC",
      Enter: "ENTER",
      Tab: "TAB",
      Backspace: "BACKSPACE",
    };
    return keyMap[rawKey] || rawKey.toUpperCase();
  }

  /**
   * Dispatches a single tap to the Android device
   */
  public async dispatchTap(normX: number, normY: number, durationMs: number = 40): Promise<void> {
    if (this.config.getMode() === "edit") return;
    const t0 = performance.now();
    try {
      await invoke("send_input_tap", { x: normX, y: normY, duration: durationMs });
      this.config.onLatencyUpdate?.(Math.max(2, Math.round(performance.now() - t0)));
    } catch (err) {
      this.config.onError?.(err);
    }
  }

  /**
   * Initiates continuous hold-to-fire via native Android motionevent DOWN
   */
  public async startFire(normX: number, normY: number): Promise<void> {
    if (this.config.getMode() === "edit" || this.isFiring) return;
    this.isFiring = true;
    this.currentFirePos = { x: normX, y: normY };
    try {
      await invoke("send_input_touch_down", { x: normX, y: normY });
    } catch (err) {
      this.isFiring = false;
      this.config.onError?.(err);
    }
  }

  /**
   * Terminates continuous hold-to-fire via native Android motionevent UP
   */
  public async stopFire(): Promise<void> {
    if (!this.isFiring) return;
    this.isFiring = false;
    try {
      await invoke("send_input_touch_up", { x: this.currentFirePos.x, y: this.currentFirePos.y });
    } catch (err) {
      this.config.onError?.(err);
    }
  }

  /**
   * Dispatches debounced scope toggle (RMB)
   */
  public async toggleScope(normX: number, normY: number): Promise<boolean> {
    if (this.config.getMode() === "edit") return false;
    const now = performance.now();
    if (now - this.lastScopeToggleTime < 250) return false;
    this.lastScopeToggleTime = now;

    try {
      await invoke("send_input_tap", { x: normX, y: normY, duration: 40 });
      return true;
    } catch (err) {
      this.config.onError?.(err);
      return false;
    }
  }

  /**
   * Accumulates relative mouse delta with bounded buffer and zero-drift idle cleanup
   */
  public handleRelativeMouseMove(movementX: number, movementY: number, anchor: { x: number; y: number }): void {
    if (this.config.getMode() === "edit" || !this.config.isMouseLocked()) return;

    this.lastMouseMoveTime = performance.now();
    const sens = 1.2;

    this.pendingCameraDelta.x += movementX * sens;
    this.pendingCameraDelta.y += movementY * sens;

    // Bound maximum single delta to prevent sudden erratic jumps
    this.pendingCameraDelta.x = Math.max(-260, Math.min(260, this.pendingCameraDelta.x));
    this.pendingCameraDelta.y = Math.max(-260, Math.min(260, this.pendingCameraDelta.y));

    this.dispatchCameraSwipeIfReady(anchor);
  }

  private async dispatchCameraSwipeIfReady(anchor: { x: number; y: number }): Promise<void> {
    if (this.isSwipeInFlight || !this.config.isMouseLocked()) return;

    // Zero-drift guard: discard stale movements if mouse stopped moving > 60ms ago
    const idleTime = performance.now() - this.lastMouseMoveTime;
    if (idleTime > 60) {
      this.pendingCameraDelta = { x: 0, y: 0 };
      return;
    }

    const dx = this.pendingCameraDelta.x;
    const dy = this.pendingCameraDelta.y;
    if (Math.hypot(dx, dy) < 2) return;

    this.pendingCameraDelta = { x: 0, y: 0 };
    this.isSwipeInFlight = true;

    const t0 = performance.now();
    try {
      const normDx = Math.max(-0.20, Math.min(0.20, dx / 780));
      const normDy = Math.max(-0.20, Math.min(0.20, dy / 780));

      const startX = anchor.x;
      const startY = anchor.y;
      const endX = Math.max(0.42, Math.min(0.92, startX + normDx));
      const endY = Math.max(0.25, Math.min(0.78, startY + normDy));

      await Promise.race([
        invoke("send_input_swipe", {
          startX,
          startY,
          endX,
          endY,
          duration: 25,
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("swipe_timeout")), 180)),
      ]);

      this.config.onLatencyUpdate?.(Math.round(performance.now() - t0));
    } catch (err) {
      this.config.onError?.(err);
    } finally {
      this.isSwipeInFlight = false;
      const elapsed = performance.now() - this.lastMouseMoveTime;
      if (this.config.isMouseLocked() && elapsed <= 60 && Math.hypot(this.pendingCameraDelta.x, this.pendingCameraDelta.y) >= 2) {
        this.dispatchCameraSwipeIfReady(anchor);
      } else {
        this.pendingCameraDelta = { x: 0, y: 0 };
      }
    }
  }

  /**
   * Manages continuous directional navigation (WASD / Arrows)
   */
  public updateDirectionalKey(
    key: string,
    isDown: boolean,
    joystickCenter: { x: number; y: number; radius: number }
  ): void {
    if (this.config.getMode() === "edit") {
      this.stopDirectionalMovement(joystickCenter);
      return;
    }

    const dirKeys = ["W", "A", "S", "D", "UP", "DOWN", "LEFT", "RIGHT"];
    if (!dirKeys.includes(key)) return;

    if (isDown) {
      this.activeMovementKeys.add(key);
    } else {
      this.activeMovementKeys.delete(key);
    }

    let dx = 0;
    let dy = 0;
    if (this.activeMovementKeys.has("W") || this.activeMovementKeys.has("UP")) dy -= 1;
    if (this.activeMovementKeys.has("S") || this.activeMovementKeys.has("DOWN")) dy += 1;
    if (this.activeMovementKeys.has("A") || this.activeMovementKeys.has("LEFT")) dx -= 1;
    if (this.activeMovementKeys.has("D") || this.activeMovementKeys.has("RIGHT")) dx += 1;

    if (dx === 0 && dy === 0) {
      this.stopDirectionalMovement(joystickCenter);
      return;
    }

    const len = Math.hypot(dx, dy);
    const nx = dx / len;
    const ny = dy / len;
    const targetX = Math.max(0, Math.min(1, joystickCenter.x + nx * joystickCenter.radius));
    const targetY = Math.max(0, Math.min(1, joystickCenter.y + ny * joystickCenter.radius));

    const step = () => {
      const t0 = performance.now();
      invoke("send_input_swipe", {
        startX: joystickCenter.x,
        startY: joystickCenter.y,
        endX: targetX,
        endY: targetY,
        duration: 120,
      })
        .then(() => this.config.onLatencyUpdate?.(Math.max(2, Math.round(performance.now() - t0))))
        .catch((err) => this.config.onError?.(err));
    };

    step();
    if (this.movementInterval === null) {
      this.movementInterval = window.setInterval(step, 100);
    }
  }

  private stopDirectionalMovement(_joystickCenter?: { x: number; y: number }): void {
    if (this.movementInterval !== null) {
      window.clearInterval(this.movementInterval);
      this.movementInterval = null;
    }
    this.activeMovementKeys.clear();
  }

  /**
   * Immediate fail-safe cleanup: releases hold-to-fire, cancels swipes, stops movement loops
   */
  public releaseAll(): void {
    this.stopFire();
    this.stopDirectionalMovement();
    this.pendingCameraDelta = { x: 0, y: 0 };
    this.isSwipeInFlight = false;
    this.lastMouseMoveTime = 0;
  }
}
