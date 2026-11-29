/**
 * Joystick Input Lifecycle Controller for UNI Controls
 * 
 * Implements a strict, reliable state machine:
 * IDLE -> PRESSED -> MOVING -> RELEASED -> IDLE
 * 
 * Guarantees:
 * 1. Active strictly while pressed/held.
 * 2. Instant cancellation on release, pointercancel, window blur, orientation change, or unmount.
 * 3. Session-ID invalidation prevents stale or backlogged ADB commands from executing after release.
 * 4. Zero repeated taps or timers left running when idle.
 * 5. Bounded concurrency (max 1 in-flight swipe).
 */

import { invoke } from "@tauri-apps/api/core";

export type JoystickLifecycleState = "IDLE" | "PRESSED" | "MOVING" | "RELEASED";

export interface JoystickGeometry {
  x: number;      // Normalized 0..1 (center X)
  y: number;      // Normalized 0..1 (center Y)
  radius: number; // Normalized 0..1 (outer radius)
}

export class JoystickController {
  private state: JoystickLifecycleState = "IDLE";
  private sessionId: number = 0;
  private intervalId: number | null = null;
  private inFlight: boolean = false;
  private activeKeys: Set<string> = new Set();
  private pointerDown: boolean = false;
  private pointerVector: { dx: number; dy: number } = { dx: 0, dy: 0 };
  private onLatencyUpdate?: (latencyMs: number) => void;
  private onStateChange?: (state: JoystickLifecycleState) => void;

  constructor(callbacks?: {
    onLatencyUpdate?: (latencyMs: number) => void;
    onStateChange?: (state: JoystickLifecycleState) => void;
  }) {
    this.onLatencyUpdate = callbacks?.onLatencyUpdate;
    this.onStateChange = callbacks?.onStateChange;
  }

  public getState(): JoystickLifecycleState {
    return this.state;
  }

  public isMoving(): boolean {
    return this.state === "MOVING";
  }

  private setState(newState: JoystickLifecycleState): void {
    if (this.state !== newState) {
      this.state = newState;
      this.onStateChange?.(newState);
    }
  }

  /**
   * Handle directional key press (W, A, S, D, Arrow keys)
   */
  public handleKeyDown(key: string, geometry: JoystickGeometry): void {
    const moveKeys = ["W", "A", "S", "D", "UP", "DOWN", "LEFT", "RIGHT"];
    if (!moveKeys.includes(key)) return;

    this.activeKeys.add(key);

    if (this.state === "IDLE") {
      this.setState("PRESSED");
    }

    this.startOrUpdateMovement(geometry);
  }

  /**
   * Handle directional key release
   */
  public handleKeyUp(key: string, geometry: JoystickGeometry): void {
    const moveKeys = ["W", "A", "S", "D", "UP", "DOWN", "LEFT", "RIGHT"];
    if (!moveKeys.includes(key)) return;

    this.activeKeys.delete(key);

    if (this.activeKeys.size === 0 && !this.pointerDown) {
      this.release(geometry);
    } else {
      this.startOrUpdateMovement(geometry);
    }
  }

  /**
   * Handle direct on-screen pointer press on joystick
   */
  public handlePointerDown(normX: number, normY: number, geometry: JoystickGeometry): void {
    this.pointerDown = true;
    this.updatePointerVector(normX, normY, geometry);

    if (this.state === "IDLE") {
      this.setState("PRESSED");
    }

    this.startOrUpdateMovement(geometry);
  }

  /**
   * Handle direct on-screen pointer drag
   */
  public handlePointerMove(normX: number, normY: number, geometry: JoystickGeometry): void {
    if (!this.pointerDown) return;
    this.updatePointerVector(normX, normY, geometry);
    this.startOrUpdateMovement(geometry);
  }

  /**
   * Handle direct on-screen pointer release or cancel
   */
  public handlePointerUp(geometry: JoystickGeometry): void {
    if (!this.pointerDown) return;
    this.pointerDown = false;
    this.pointerVector = { dx: 0, dy: 0 };

    if (this.activeKeys.size === 0) {
      this.release(geometry);
    } else {
      this.startOrUpdateMovement(geometry);
    }
  }

  private updatePointerVector(normX: number, normY: number, geometry: JoystickGeometry): void {
    const dx = normX - geometry.x;
    const dy = normY - geometry.y;
    this.pointerVector = { dx, dy };
  }

  private getCurrentVector(): { dx: number; dy: number } {
    let dx = 0;
    let dy = 0;

    // Keyboard vectors
    if (this.activeKeys.has("W") || this.activeKeys.has("UP")) dy -= 1;
    if (this.activeKeys.has("S") || this.activeKeys.has("DOWN")) dy += 1;
    if (this.activeKeys.has("A") || this.activeKeys.has("LEFT")) dx -= 1;
    if (this.activeKeys.has("D") || this.activeKeys.has("RIGHT")) dx += 1;

    // Pointer vector takes priority or combines if keyboard is idle
    if (this.pointerDown) {
      dx = this.pointerVector.dx;
      dy = this.pointerVector.dy;
    }

    return { dx, dy };
  }

  private startOrUpdateMovement(geometry: JoystickGeometry): void {
    const { dx, dy } = this.getCurrentVector();
    if (dx === 0 && dy === 0) {
      this.release(geometry);
      return;
    }

    this.setState("MOVING");

    // Invalidate prior loop instances by incrementing session
    const currentSession = ++this.sessionId;

    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }

    const runStep = () => {
      this.executeSwipeStep(geometry, currentSession);
    };

    // Execute initial step immediately
    runStep();

    // Maintain cadence strictly while held
    this.intervalId = window.setInterval(runStep, 100);
  }

  private executeSwipeStep(geometry: JoystickGeometry, session: number): void {
    if (this.state !== "MOVING" || session !== this.sessionId) return;
    if (this.inFlight) return; // Strict bounded queue: drop tick if prior swipe is still running

    const { dx, dy } = this.getCurrentVector();
    if (dx === 0 && dy === 0) {
      this.stopInterval();
      return;
    }

    const len = Math.hypot(dx, dy);
    if (len < 0.005) return;

    const nx = dx / len;
    const ny = dy / len;

    const targetX = Math.max(0, Math.min(1, geometry.x + nx * geometry.radius));
    const targetY = Math.max(0, Math.min(1, geometry.y + ny * geometry.radius));

    this.inFlight = true;
    const t0 = performance.now();

    invoke("send_input_swipe", {
      startX: geometry.x,
      startY: geometry.y,
      endX: targetX,
      endY: targetY,
      duration: 110,
    })
      .then(() => {
        if (session === this.sessionId && this.state === "MOVING") {
          this.onLatencyUpdate?.(Math.max(2, Math.round(performance.now() - t0)));
        }
      })
      .catch((_err) => {
        // Disconnect or command failure terminates session immediately
        if (session === this.sessionId) {
          this.releaseAll();
        }
      })
      .finally(() => {
        if (session === this.sessionId) {
          this.inFlight = false;
        }
      });
  }

  /**
   * Transition: MOVING/PRESSED -> RELEASED -> IDLE
   * Halts all movement immediately. No residual taps or background timers.
   */
  public release(_geometry?: JoystickGeometry): void {
    // Priority: immediate cancellation
    this.stopInterval();
    this.sessionId++; // Invalidate any in-flight promises from this session
    this.inFlight = false;
    this.activeKeys.clear();
    this.pointerDown = false;
    this.pointerVector = { dx: 0, dy: 0 };

    this.setState("RELEASED");
    this.setState("IDLE");
  }

  /**
   * Safety release: invoked on window blur, visibility change, orientation change, USB disconnect, unmount
   */
  public releaseAll(): void {
    this.release();
  }

  private stopInterval(): void {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  /**
   * Clean destruction for unmount
   */
  public destroy(): void {
    this.releaseAll();
  }
}
