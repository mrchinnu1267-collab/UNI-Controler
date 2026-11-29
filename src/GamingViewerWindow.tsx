import { useState, useEffect, useRef, useCallback, type PointerEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Gamepad2,
  Maximize2,
  Minimize2,
  X,
  Activity,
  RotateCcw,
  Save,
  Plus,
  Trash2,
  Eye,
  EyeOff,
  Move,
  MousePointer,
  Compass,
  Crosshair,
  Repeat,
  Hand,
  ChevronsUpDown,
  ZoomIn,
  Flame,
  Key,
  Copy,
} from "lucide-react";
import { LiveMirrorCanvas, type ScaleMode } from "./LiveMirrorCanvas";
import { type VideoRect } from "./utils/coordinates";
import { JoystickController } from "./utils/joystickController";
import { type KeyMapping, type ControlProfile, type MappingKind, getFirePosition, getScopePosition, getCameraAnchor, isBuiltinMouseAction } from "./App";

const FREE_FIRE_INDIA_PROFILE: ControlProfile = {
  id: "freefire-india-profile",
  name: "Free Fire India",
  game: "Garena Free Fire India",
  preset: "Battle Royale",
  appPackage: "com.garena.game.ffi",
  isDefault: true,
  orientation: "Landscape",
  updatedAt: new Date().toISOString(),
  mappings: [
    {
      id: 2,
      kind: "tap",
      key: "SPACE",
      action: "Jump",
      x: 92,
      y: 76,
      size: 54,
      opacity: 80,
      settings: {},
      gamepadButton: "A",
    },
    {
      id: 3,
      kind: "tap",
      key: "C",
      action: "Crouch",
      x: 84,
      y: 84,
      size: 54,
      opacity: 80,
      settings: {},
      gamepadButton: "B",
    },
    {
      id: 4,
      kind: "tap",
      key: "SHIFT",
      action: "Sprint",
      x: 28,
      y: 58,
      size: 50,
      opacity: 75,
      settings: {},
      gamepadButton: "L3",
    },
    {
      id: 5,
      kind: "tap",
      key: "R",
      action: "Reload Weapon",
      x: 82,
      y: 35,
      size: 48,
      opacity: 75,
      settings: {},
      gamepadButton: "X",
    },
    {
      id: 6,
      kind: "tap",
      key: "M",
      action: "Open Map",
      x: 10,
      y: 14,
      size: 48,
      opacity: 80,
      settings: {},
      gamepadButton: "BACK",
    },
    {
      id: 7,
      kind: "tap",
      key: "TAB",
      action: "Backpack / Inventory",
      x: 8,
      y: 84,
      size: 52,
      opacity: 80,
      settings: {},
      gamepadButton: "START",
    },
    {
      id: 8,
      kind: "tap",
      key: "F",
      action: "Interact / Loot",
      x: 74,
      y: 42,
      size: 50,
      opacity: 75,
      settings: {},
      gamepadButton: "Y",
    },
  ],
};

const EDITOR_TOOLS: {
  kind: MappingKind;
  label: string;
  key: string;
  action: string;
  icon: any;
  defaultSize: number;
}[] = [
  { kind: "tap", label: "Tap Spot", key: "E", action: "Single Tap", icon: MousePointer, defaultSize: 48 },
  { kind: "repeat", label: "Repeated Tap", key: "Q", action: "Burst Tap", icon: Repeat, defaultSize: 48 },
  { kind: "joystick", label: "Joystick", key: "WASD", action: "Analog Joystick", icon: Compass, defaultSize: 110 },
  { kind: "dpad", label: "WASD D-pad", key: "WASD", action: "4-Way Movement", icon: Move, defaultSize: 100 },
  { kind: "freeLook", label: "Aim / Look", key: "ALT", action: "Mouse Aim Camera", icon: Crosshair, defaultSize: 76 },
  { kind: "swipe", label: "Swipe Gesture", key: "G", action: "Fast Swipe", icon: Hand, defaultSize: 64 },
  { kind: "zoom", label: "Pinch Zoom", key: "Z", action: "Pinch Zoom In/Out", icon: ZoomIn, defaultSize: 64 },
  { kind: "scroll", label: "Scroll Wheel", key: "WHEEL", action: "Screen Scroll", icon: ChevronsUpDown, defaultSize: 60 },
  { kind: "mobaSkill", label: "Skill Action", key: "1", action: "Cast Skill", icon: Flame, defaultSize: 56 },
  { kind: "customKey", label: "Custom Key", key: "X", action: "Custom Action", icon: Key, defaultSize: 48 },
  { kind: "longPress", label: "Long Press", key: "H", action: "Hold & Charge", icon: Hand, defaultSize: 52 },
];

export function GamingViewerWindow() {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [scaleMode, setScaleMode] = useState<ScaleMode>("fit");
  const [editMode, setEditMode] = useState(false);
  const [showOverlays, setShowOverlays] = useState(true);
  const [showHud, setShowHud] = useState(false);
  const [measuredFps, setMeasuredFps] = useState(0);
  const [inputLatency, setInputLatency] = useState(8);

  const [profiles, setProfiles] = useState<ControlProfile[]>(() => {
    try {
      const stored = localStorage.getItem("uni-controls-profiles-v2");
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (_) {}
    return [FREE_FIRE_INDIA_PROFILE];
  });

  const [videoRect, setVideoRect] = useState<VideoRect>({ left: 0, top: 0, width: 0, height: 0 });
  const [videoDims, setVideoDims] = useState<{ width: number; height: number }>({ width: 2712, height: 1220 });

  const [activeProfileId, setActiveProfileId] = useState<string>("freefire-india-profile");
  const activeProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0] || FREE_FIRE_INDIA_PROFILE;

  const [mappings, setMappings] = useState<KeyMapping[]>(activeProfile.mappings);
  const [selectedMappingId, setSelectedMappingId] = useState<number | null>(null);
  const [draggingMappingId, setDraggingMappingId] = useState<number | null>(null);
  const [pressedKeys, setPressedKeys] = useState<string[]>([]);
  const [capturingKeyId, setCapturingKeyId] = useState<number | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const activeMovementKeysRef = useRef<Set<string>>(new Set());
  const movementIntervalRef = useRef<number | null>(null);
  const joystickControllerRef = useRef<JoystickController | null>(null);
  const repeatTimersRef = useRef<Map<string, number[]>>(new Map());

  if (!joystickControllerRef.current) {
    joystickControllerRef.current = new JoystickController({
      onLatencyUpdate: (lat) => setInputLatency(lat),
    });
  }

  useEffect(() => {
    return () => {
      joystickControllerRef.current?.destroy();
      repeatTimersRef.current.forEach((timers) => {
        timers.forEach((tid) => window.clearTimeout(tid));
      });
      repeatTimersRef.current.clear();
    };
  }, []);

  // Phase 21.15: Controlled Camera Look, Zero-Drift Stopping, Hold-to-Fire & WASD
  const [mouseLocked, setMouseLocked] = useState(false);
  const mouseLockedRef = useRef(false);
  mouseLockedRef.current = mouseLocked;

  const [isScopeActive, setIsScopeActive] = useState(false);
  const lastScopeToggleTimeRef = useRef<number>(0);
  const isFiringRef = useRef(false);
  const fireIntervalRef = useRef<number | null>(null);

  const pendingCameraDeltaRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const isSwipeInFlightRef = useRef<boolean>(false);
  const lastMouseMoveTimeRef = useRef<number>(0);
  const [detectedHz, setDetectedHz] = useState<number>(144);
  const [renderFps, setRenderFps] = useState<number>(144);

  // Measure host display refresh rate and render rate via requestAnimationFrame
  useEffect(() => {
    let frameCount = 0;
    let lastTime = performance.now();
    let animId: number;

    const measureFrame = (now: number) => {
      frameCount++;
      const elapsed = now - lastTime;
      if (elapsed >= 1000) {
        const measured = Math.round((frameCount * 1000) / elapsed);
        setRenderFps(measured);
        if (measured >= 135) setDetectedHz(144);
        else if (measured >= 110) setDetectedHz(120);
        else if (measured >= 80) setDetectedHz(90);
        else setDetectedHz(60);
        frameCount = 0;
        lastTime = now;
      }
      animId = requestAnimationFrame(measureFrame);
    };

    animId = requestAnimationFrame(measureFrame);
    return () => cancelAnimationFrame(animId);
  }, []);

  const dispatchCameraSwipeIfReady = useCallback(async () => {
    if (isSwipeInFlightRef.current || !mouseLockedRef.current) return;

    // Zero-Drift Protection: If the physical mouse stopped moving (> 60ms ago),
    // immediately discard any residual backlog so the camera stops dead in its tracks!
    const now = performance.now();
    const idleTime = now - lastMouseMoveTimeRef.current;
    if (idleTime > 60) {
      pendingCameraDeltaRef.current = { x: 0, y: 0 };
      return;
    }

    const dx = pendingCameraDeltaRef.current.x;
    const dy = pendingCameraDeltaRef.current.y;
    const mag = Math.hypot(dx, dy);

    if (mag < 2) return;

    pendingCameraDeltaRef.current = { x: 0, y: 0 };
    isSwipeInFlightRef.current = true;

    const t0 = performance.now();
    try {
      const anchor = getCameraAnchor(mappings);

      // Relative motion conversion:
      // dx < 0 -> swipe left -> camera turns left
      // dx > 0 -> swipe right -> camera turns right
      // dy < 0 -> swipe up -> camera looks up
      // dy > 0 -> swipe down -> camera looks down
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

      const roundTrip = Math.round(performance.now() - t0);
      setInputLatency(roundTrip);
    } catch (err) {
      console.warn("Camera swipe dispatch error:", err);
    } finally {
      isSwipeInFlightRef.current = false;
      const elapsedSinceMove = performance.now() - lastMouseMoveTimeRef.current;
      if (
        mouseLockedRef.current &&
        elapsedSinceMove <= 60 &&
        Math.hypot(pendingCameraDeltaRef.current.x, pendingCameraDeltaRef.current.y) >= 2
      ) {
        dispatchCameraSwipeIfReady();
      } else {
        pendingCameraDeltaRef.current = { x: 0, y: 0 };
      }
    }
  }, [mappings]);

  const exitMouseLock = useCallback(() => {
    try {
      if (document.pointerLockElement) {
        document.exitPointerLock();
      }
    } catch (_) {}
    setMouseLocked(false);
    mouseLockedRef.current = false;
    if (isFiringRef.current) {
      isFiringRef.current = false;
      const firePos = getFirePosition(mappings);
      invoke("send_input_touch_up", { x: firePos.x, y: firePos.y }).catch(console.warn);
    }
    if (fireIntervalRef.current !== null) {
      window.clearInterval(fireIntervalRef.current);
      fireIntervalRef.current = null;
    }
    pendingCameraDeltaRef.current = { x: 0, y: 0 };
    isSwipeInFlightRef.current = false;
    lastMouseMoveTimeRef.current = 0;
  }, [mappings]);

  const enterMouseLock = useCallback(() => {
    if (editMode) return;
    try {
      if (stageRef.current) {
        stageRef.current.requestPointerLock();
      }
    } catch (err) {
      console.warn("requestPointerLock failed:", err);
    }
  }, [editMode]);

  useEffect(() => {
    // Initialize fullscreen state accurately from window
    getCurrentWindow().isFullscreen().then(setIsFullscreen).catch(() => {});

    invoke("start_video_stream", { port: 28101, mode: "reuse" }).catch(() => {});
    invoke("request_stream_keyframe").catch(() => {});

    const handleKeyDown = async (e: KeyboardEvent) => {
      if (e.key === "F11") {
        e.preventDefault();
        try {
          const win = getCurrentWindow();
          const cur = await win.isFullscreen();
          await win.setFullscreen(!cur);
          setIsFullscreen(!cur);
        } catch (_) {}
      } else if (e.key === "F1") {
        e.preventDefault();
        e.stopPropagation();
        if (mouseLockedRef.current) {
          exitMouseLock();
        } else {
          enterMouseLock();
        }
      } else if (e.key === "Escape") {
        if (mouseLockedRef.current) {
          // Priority 1: Escape unlocks the mouse and keeps it unlocked
          e.preventDefault();
          e.stopPropagation();
          exitMouseLock();
        } else if (editMode) {
          setEditMode(false);
        } else {
          try {
            const win = getCurrentWindow();
            const cur = await win.isFullscreen();
            if (cur) {
              await win.setFullscreen(false);
              setIsFullscreen(false);
            }
          } catch (_) {}
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [editMode, enterMouseLock, exitMouseLock]);

  // Phase 21.14: Mouse Lock Event Listeners in GamingViewerWindow
  useEffect(() => {
    const handlePointerLockChange = () => {
      const isLocked = document.pointerLockElement === stageRef.current;
      setMouseLocked(isLocked);
      mouseLockedRef.current = isLocked;
      if (!isLocked) {
        isFiringRef.current = false;
        if (fireIntervalRef.current !== null) {
          window.clearInterval(fireIntervalRef.current);
          fireIntervalRef.current = null;
        }
        pendingCameraDeltaRef.current = { x: 0, y: 0 };
        isSwipeInFlightRef.current = false;
        lastMouseMoveTimeRef.current = 0;
      }
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!mouseLockedRef.current) return;

      lastMouseMoveTimeRef.current = performance.now();

      const sens = 1.2;
      pendingCameraDeltaRef.current.x += e.movementX * sens;
      pendingCameraDeltaRef.current.y += e.movementY * sens;

      pendingCameraDeltaRef.current.x = Math.max(-260, Math.min(260, pendingCameraDeltaRef.current.x));
      pendingCameraDeltaRef.current.y = Math.max(-260, Math.min(260, pendingCameraDeltaRef.current.y));

      dispatchCameraSwipeIfReady();
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (!mouseLockedRef.current) return;

      if (e.button === 0) {
        // Left Click -> HOLD-TO-FIRE (native MotionEvent.ACTION_DOWN)
        e.preventDefault();
        isFiringRef.current = true;
        const firePos = getFirePosition(mappings);
        invoke("send_input_touch_down", { x: firePos.x, y: firePos.y }).catch(console.warn);
      } else if (e.button === 2) {
        // Right Click -> SCOPE TOGGLE (deduped single action)
        e.preventDefault();
        e.stopPropagation();
        const now = performance.now();
        if (now - lastScopeToggleTimeRef.current < 250) return;
        lastScopeToggleTimeRef.current = now;

        setIsScopeActive((prev) => !prev);
        const scopePos = getScopePosition(mappings);
        invoke("send_input_tap", { x: scopePos.x, y: scopePos.y, duration: 40 }).catch(console.warn);
      }
    };

    const handleMouseUp = (e: MouseEvent) => {
      if (e.button === 0 && isFiringRef.current) {
        isFiringRef.current = false;
        const firePos = getFirePosition(mappings);
        invoke("send_input_touch_up", { x: firePos.x, y: firePos.y }).catch(console.warn);
      }
    };

    const handleSafetyRelease = () => {
      if (mouseLockedRef.current) {
        exitMouseLock();
      }
      if (isFiringRef.current) {
        isFiringRef.current = false;
        const firePos = getFirePosition(mappings);
        invoke("send_input_touch_up", { x: firePos.x, y: firePos.y }).catch(console.warn);
      }
      activeMovementKeysRef.current.clear();
      if (movementIntervalRef.current !== null) {
        window.clearInterval(movementIntervalRef.current);
        movementIntervalRef.current = null;
      }
      joystickControllerRef.current?.releaseAll();
      repeatTimersRef.current.forEach((timers) => {
        timers.forEach((tid) => window.clearTimeout(tid));
      });
      repeatTimersRef.current.clear();
      setPressedKeys([]);
    };

    document.addEventListener("pointerlockchange", handlePointerLockChange);
    document.addEventListener("visibilitychange", handleSafetyRelease);
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("blur", handleSafetyRelease);
    window.addEventListener("pagehide", handleSafetyRelease);

    return () => {
      document.removeEventListener("pointerlockchange", handlePointerLockChange);
      document.removeEventListener("visibilitychange", handleSafetyRelease);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("blur", handleSafetyRelease);
      window.removeEventListener("pagehide", handleSafetyRelease);
    };
  }, [mappings, exitMouseLock, dispatchCameraSwipeIfReady]);

  // Sync profile mappings
  useEffect(() => {
    setMappings(activeProfile.mappings);
    setSelectedMappingId(null);
  }, [activeProfileId]);

  // Keyboard controls handler
  useEffect(() => {
    if (editMode) return;

    const normalizeKey = (k: string) => {
      const map: Record<string, string> = {
        " ": "SPACE",
        ArrowUp: "UP",
        ArrowDown: "DOWN",
        ArrowLeft: "LEFT",
        ArrowRight: "RIGHT",
        Control: "CTRL",
        Shift: "SHIFT",
        Alt: "ALT",
        Escape: "ESC",
      };
      return map[k] || k.toUpperCase();
    };

    const joystick = mappings.find((m) => m.kind === "joystick" || m.kind === "dpad");
    const jCenter = joystick
      ? {
          x: joystick.x / 100,
          y: joystick.y / 100,
          radius: Number(joystick.settings?.radius || 80) / 1000,
        }
      : {
          x: 0.18,
          y: 0.72,
          radius: 0.08,
        };

    const handleDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      const key = normalizeKey(event.key);
      setPressedKeys((cur) => (cur.includes(key) ? cur : [...cur, key]));

      if (["TAB", "SPACE", "ALT"].includes(key)) {
        event.preventDefault();
      }

      // Check movement
      if (["W", "A", "S", "D", "UP", "DOWN", "LEFT", "RIGHT"].includes(key) && jCenter) {
        activeMovementKeysRef.current.add(key);
        joystickControllerRef.current?.handleKeyDown(key, jCenter);
      }

      // Match other mappings
      const nonMove = mappings.filter(
        (m) => m.kind !== "joystick" && m.kind !== "dpad" && m.key.toUpperCase() === key
      );

      for (const m of nonMove) {
        const normX = m.x / 100;
        const normY = m.y / 100;
        const t0 = performance.now();

        if (m.kind === "tap" || m.kind === "customKey" || m.kind === "mobaSkill") {
          invoke("send_input_tap", { x: normX, y: normY, duration: 40 })
            .then(() => setInputLatency(Math.max(2, Math.round(performance.now() - t0))))
            .catch(console.warn);
        } else if (m.kind === "repeat") {
          const existing = repeatTimersRef.current.get(key);
          if (existing) {
            existing.forEach((tid) => window.clearTimeout(tid));
            repeatTimersRef.current.delete(key);
          }
          const timerIds: number[] = [];
          for (let i = 0; i < 3; i++) {
            const tid = window.setTimeout(() => {
              invoke("send_input_tap", { x: normX, y: normY, duration: 35 }).catch(console.warn);
              const cur = repeatTimersRef.current.get(key);
              if (cur) {
                const next = cur.filter((id) => id !== tid);
                if (next.length === 0) repeatTimersRef.current.delete(key);
                else repeatTimersRef.current.set(key, next);
              }
            }, i * 90);
            timerIds.push(tid);
          }
          repeatTimersRef.current.set(key, timerIds);
        } else if (m.kind === "longPress") {
          invoke("send_input_long_press", { x: normX, y: normY, duration: 600 })
            .then(() => setInputLatency(Math.max(2, Math.round(performance.now() - t0))))
            .catch(console.warn);
        } else if (m.kind === "swipe") {
          invoke("send_input_swipe", { startX: normX, startY: normY, endX: normX, endY: Math.max(0, normY - 0.15), duration: 120 })
            .then(() => setInputLatency(Math.max(2, Math.round(performance.now() - t0))))
            .catch(console.warn);
        }
      }
    };

    const handleUp = (event: KeyboardEvent) => {
      const key = normalizeKey(event.key);
      setPressedKeys((cur) => cur.filter((k) => k !== key));

      // Cancel pending repeat taps immediately when key is released
      const pendingTimers = repeatTimersRef.current.get(key);
      if (pendingTimers) {
        pendingTimers.forEach((tid) => window.clearTimeout(tid));
        repeatTimersRef.current.delete(key);
      }

      if (activeMovementKeysRef.current.has(key)) {
        activeMovementKeysRef.current.delete(key);
        if (jCenter) {
          joystickControllerRef.current?.handleKeyUp(key, jCenter);
        }
      }
    };

    const clearAll = () => {
      setPressedKeys([]);
      activeMovementKeysRef.current.clear();
      joystickControllerRef.current?.releaseAll();
      repeatTimersRef.current.forEach((timers) => {
        timers.forEach((tid) => window.clearTimeout(tid));
      });
      repeatTimersRef.current.clear();
    };

    window.addEventListener("keydown", handleDown);
    window.addEventListener("keyup", handleUp);
    window.addEventListener("blur", clearAll);
    window.addEventListener("focus", clearAll);

    return () => {
      clearAll();
      window.removeEventListener("keydown", handleDown);
      window.removeEventListener("keyup", handleUp);
      window.removeEventListener("blur", clearAll);
      window.removeEventListener("focus", clearAll);
    };
  }, [editMode, mappings]);

  // Key capture for editor
  useEffect(() => {
    if (capturingKeyId === null) return;
    const handleKeyCapture = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const normalize = (k: string) => {
        if (k === " ") return "SPACE";
        if (k === "Control") return "CTRL";
        if (k === "Shift") return "SHIFT";
        if (k === "Alt") return "ALT";
        return k.toUpperCase();
      };
      const keyName = normalize(e.key);
      setMappings((cur) =>
        cur.map((m) => (m.id === capturingKeyId ? { ...m, key: keyName } : m))
      );
      setCapturingKeyId(null);
    };

    window.addEventListener("keydown", handleKeyCapture, { once: true });
    return () => window.removeEventListener("keydown", handleKeyCapture);
  }, [capturingKeyId]);

  const addTool = (tool: typeof EDITOR_TOOLS[0]) => {
    const nextId = mappings.reduce((max, m) => Math.max(max, m.id), 0) + 1;
    const newMapping: KeyMapping = {
      id: nextId,
      kind: tool.kind,
      key: tool.key,
      action: tool.action,
      x: 50,
      y: 50,
      size: tool.defaultSize,
      opacity: 80,
      settings: {},
      gamepadButton: "",
    };
    setMappings((cur) => [...cur, newMapping]);
    setSelectedMappingId(nextId);
  };

  const deleteMapping = (id: number) => {
    setMappings((cur) => cur.filter((m) => m.id !== id));
    if (selectedMappingId === id) setSelectedMappingId(null);
  };

  const saveProfile = () => {
    const updated = profiles.map((p) =>
      p.id === activeProfileId
        ? {
            ...p,
            mappings,
            orientation: (videoDims.width > videoDims.height ? "Landscape" : "Portrait") as "Landscape" | "Portrait",
            updatedAt: new Date().toISOString(),
          }
        : p
    );
    setProfiles(updated);
    try {
      localStorage.setItem("uni-controls-profiles-v2", JSON.stringify(updated));
    } catch (_) {}
    setEditMode(false);
  };

  const resetProfile = () => {
    if (activeProfileId === "freefire-india-profile") {
      setMappings(FREE_FIRE_INDIA_PROFILE.mappings);
    } else {
      const orig = profiles.find((p) => p.id === activeProfileId);
      if (orig) setMappings(orig.mappings);
    }
  };

  const handlePointerDownMapping = (e: PointerEvent<HTMLDivElement>, id: number) => {
    if (!editMode) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingMappingId(id);
    setSelectedMappingId(id);
  };

  const handlePointerMoveMapping = (e: PointerEvent<HTMLDivElement>, id: number) => {
    if (draggingMappingId !== id || !stageRef.current) return;
    const stageBounding = stageRef.current.getBoundingClientRect();
    const effectiveW = videoRect.width > 0 ? videoRect.width : stageBounding.width;
    const effectiveH = videoRect.height > 0 ? videoRect.height : stageBounding.height;
    const videoLeft = stageBounding.left + (videoRect.width > 0 ? videoRect.left : 0);
    const videoTop = stageBounding.top + (videoRect.height > 0 ? videoRect.top : 0);

    const x = Math.max(2, Math.min(98, ((e.clientX - videoLeft) / effectiveW) * 100));
    const y = Math.max(2, Math.min(98, ((e.clientY - videoTop) / effectiveH) * 100));
    setMappings((cur) =>
      cur.map((m) => (m.id === id ? { ...m, x: Math.round(x), y: Math.round(y) } : m))
    );
  };

  const handlePointerUpMapping = (e: PointerEvent<HTMLDivElement>) => {
    if (draggingMappingId !== null) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch (_) {}
      setDraggingMappingId(null);
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "#020408",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        userSelect: "none",
        fontFamily: "'Inter', system-ui, sans-serif",
      }}
    >
      {/* Phase 21.12: Emulator-Style Mouse Lock / Shooting Mode HUD Indicator */}
      <div
        style={{
          position: "absolute",
          top: 14,
          left: "50%",
          transform: "translateX(-50%)",
          zIndex: 100,
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "6px 14px",
          borderRadius: 20,
          backgroundColor: mouseLocked ? "rgba(16, 185, 129, 0.22)" : "rgba(15, 23, 42, 0.82)",
          border: mouseLocked ? "1px solid rgba(16, 185, 129, 0.55)" : "1px solid rgba(148, 163, 184, 0.3)",
          backdropFilter: "blur(8px)",
          color: mouseLocked ? "#34d399" : "#94a3b8",
          fontSize: "12px",
          fontWeight: 600,
          letterSpacing: "0.02em",
          cursor: "pointer",
          userSelect: "none",
          boxShadow: mouseLocked ? "0 0 16px rgba(16, 185, 129, 0.3)" : "0 4px 12px rgba(0,0,0,0.4)",
          transition: "all 0.2s ease",
        }}
        onClick={() => {
          if (mouseLocked) exitMouseLock();
          else enterMouseLock();
        }}
        title="Click or press [F1] to toggle Mouse Lock (Shooting Mode)"
      >
        <div
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            backgroundColor: mouseLocked ? "#10b981" : "#f59e0b",
            boxShadow: mouseLocked ? "0 0 8px #10b981" : "none",
          }}
        />
        <span>{mouseLocked ? "SHOOTING MODE LOCKED" : "MOUSE UNLOCKED"}</span>
        <span style={{ fontSize: "11px", color: mouseLocked ? "#a7f3d0" : "#64748b", fontWeight: 400 }}>
          {mouseLocked
            ? isScopeActive
              ? "[ESC] Unlock | [LMB] Fire | [RMB] Scope ON"
              : "[ESC] Unlock | [LMB] Fire | [RMB] Scope"
            : "[F1] Lock Mouse | Normal Cursor Active"}
        </span>
      </div>

      {/* Live Video Mirror Canvas Background */}
      <div
        ref={stageRef}
        className={mouseLocked ? "mouse-locked" : undefined}
        style={{
          flex: 1,
          position: "relative",
          width: "100%",
          height: "100%",
          cursor: mouseLocked ? "none" : undefined,
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <LiveMirrorCanvas
          isMirroring={true}
          scaleMode={scaleMode}
          targetFps={120}
          onMeasuredFpsUpdate={setMeasuredFps}
          onOrientationChange={(_orient, dims) => {
            setVideoDims(dims);
            joystickControllerRef.current?.releaseAll();
          }}
          onVideoRectChange={setVideoRect}
          onTap={(coords) => {
            if (editMode || mouseLockedRef.current) return;
            const t0 = performance.now();
            invoke("send_input_tap", { x: coords.normX, y: coords.normY, duration: 40 })
              .then(() => setInputLatency(Math.max(2, Math.round(performance.now() - t0))))
              .catch(console.warn);
          }}
          showDebugOverlay={showHud}
        />

        {/* Visual Key Mappings Overlay (Positioned exactly over active video rectangle) */}
        {showOverlays && (
          <div
            style={{
              position: "absolute",
              left: videoRect.width > 0 ? videoRect.left : 0,
              top: videoRect.height > 0 ? videoRect.top : 0,
              width: videoRect.width > 0 ? videoRect.width : "100%",
              height: videoRect.height > 0 ? videoRect.height : "100%",
              pointerEvents: editMode ? "auto" : "none",
            }}
          >
            {mappings.filter((m) => !isBuiltinMouseAction(m)).map((m) => {
              const isSelected = selectedMappingId === m.id;
              const isPressed = pressedKeys.includes(m.key);
              const isJoystick = m.kind === "joystick" || m.kind === "dpad";
              const jGeom = {
                x: m.x / 100,
                y: m.y / 100,
                radius: Number(m.settings?.radius || 80) / 1000,
              };

              return (
                <div
                  key={m.id}
                  onPointerDown={(e) => {
                    if (editMode) {
                      handlePointerDownMapping(e, m.id);
                      return;
                    }
                    if (isJoystick && e.button === 0) {
                      try { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); } catch (_) {}
                      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      const clickX = (e.clientX - rect.left) / rect.width - 0.5;
                      const clickY = (e.clientY - rect.top) / rect.height - 0.5;
                      joystickControllerRef.current?.handlePointerDown(
                        jGeom.x + clickX * jGeom.radius * 2,
                        jGeom.y + clickY * jGeom.radius * 2,
                        jGeom
                      );
                    }
                  }}
                  onPointerMove={(e) => {
                    if (editMode) {
                      handlePointerMoveMapping(e, m.id);
                      return;
                    }
                    if (isJoystick && e.buttons === 1) {
                      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      const clickX = (e.clientX - rect.left) / rect.width - 0.5;
                      const clickY = (e.clientY - rect.top) / rect.height - 0.5;
                      joystickControllerRef.current?.handlePointerMove(
                        jGeom.x + clickX * jGeom.radius * 2,
                        jGeom.y + clickY * jGeom.radius * 2,
                        jGeom
                      );
                    }
                  }}
                  onPointerUp={(e) => {
                    if (editMode) {
                      handlePointerUpMapping(e);
                      return;
                    }
                    if (isJoystick) {
                      try { (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); } catch (_) {}
                      joystickControllerRef.current?.handlePointerUp(jGeom);
                    }
                  }}
                  onPointerCancel={(e) => {
                    if (editMode) return;
                    if (isJoystick) {
                      try { (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); } catch (_) {}
                      joystickControllerRef.current?.handlePointerUp(jGeom);
                    }
                  }}
                  style={{
                    position: "absolute",
                    left: `${m.x}%`,
                    top: `${m.y}%`,
                    width: isJoystick ? 110 : m.size || 48,
                    height: isJoystick ? 110 : m.size || 48,
                    transform: "translate(-50%, -50%)",
                    borderRadius: isJoystick ? "50%" : "12px",
                    opacity: isSelected ? 1 : ((m.opacity ?? 80) / 100),
                    backgroundColor: isPressed
                      ? "rgba(59, 130, 246, 0.75)"
                      : isSelected
                      ? "rgba(234, 179, 8, 0.45)"
                      : "rgba(15, 23, 42, 0.65)",
                    border: isSelected
                      ? "2px solid #eab308"
                      : isPressed
                      ? "2px solid #60a5fa"
                      : "1.5px solid rgba(255, 255, 255, 0.35)",
                    boxShadow: isPressed
                      ? "0 0 16px rgba(59, 130, 246, 0.8)"
                      : "0 4px 12px rgba(0,0,0,0.5)",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: editMode ? "grab" : isJoystick ? "pointer" : "default",
                    pointerEvents: editMode || isJoystick ? "auto" : "none",
                    color: "#ffffff",
                    zIndex: isSelected ? 50 : 20,
                    backdropFilter: "blur(4px)",
                    userSelect: "none",
                    touchAction: "none",
                  }}
                >
                  {isJoystick ? (
                    <div style={{ textAlign: "center", fontSize: "11px", fontWeight: "bold" }}>
                      <div style={{ color: "#93c5fd" }}>▲ W</div>
                      <div style={{ display: "flex", gap: "10px", justifyContent: "center" }}>
                        <span>◄ A</span>
                        <span>D ►</span>
                      </div>
                      <div style={{ color: "#93c5fd" }}>▼ S</div>
                    </div>
                  ) : (
                    <>
                      <span
                        style={{
                          fontSize: (m.size || 48) > 50 ? "14px" : "12px",
                          fontWeight: 700,
                          letterSpacing: "0.5px",
                        }}
                      >
                        {m.key}
                      </span>
                      <span
                        style={{
                          fontSize: "9px",
                          color: "#cbd5e1",
                          maxWidth: "90%",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {m.action}
                      </span>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Floating Gaming Controls Toolbar */}
      <div
        style={{
          position: "absolute",
          top: 14,
          left: "50%",
          transform: "translateX(-50%)",
          display: "flex",
          alignItems: "center",
          gap: "8px",
          backgroundColor: "rgba(10, 15, 30, 0.88)",
          backdropFilter: "blur(14px)",
          border: "1px solid rgba(255, 255, 255, 0.15)",
          borderRadius: "24px",
          padding: "6px 14px",
          boxShadow: "0 8px 32px rgba(0, 0, 0, 0.6)",
          zIndex: 1000,
        }}
      >
        {/* Game Profile Indicator & Switcher */}
        <div style={{ display: "flex", alignItems: "center", gap: "6px", paddingRight: "8px", borderRight: "1px solid rgba(255,255,255,0.12)" }}>
          <Gamepad2 size={16} color="#60a5fa" />
          <select
            value={activeProfileId}
            onChange={(e) => setActiveProfileId(e.target.value)}
            style={{
              backgroundColor: "transparent",
              border: "none",
              color: "#e2e8f0",
              fontSize: "12px",
              fontWeight: 600,
              cursor: "pointer",
              outline: "none",
            }}
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id} style={{ backgroundColor: "#0f172a", color: "#ffffff" }}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        {/* Edit Controls Mode Toggle */}
        <button
          onClick={() => setEditMode((e) => !e)}
          style={{
            ...pillBtnStyle,
            backgroundColor: editMode ? "#eab308" : "rgba(59, 130, 246, 0.2)",
            color: editMode ? "#000000" : "#60a5fa",
          }}
        >
          {editMode ? "Done Editing" : "Controls Editor"}
        </button>

        {/* Toggle Overlays */}
        <button
          title={showOverlays ? "Hide Keycaps Overlay" : "Show Keycaps Overlay"}
          onClick={() => setShowOverlays((o) => !o)}
          style={{ ...iconBtnStyle, color: showOverlays ? "#60a5fa" : "#64748b" }}
        >
          {showOverlays ? <Eye size={15} /> : <EyeOff size={15} />}
        </button>

        {/* Toggle HUD */}
        <button
          title="Toggle Performance HUD"
          onClick={() => setShowHud((h) => !h)}
          style={{ ...iconBtnStyle, color: showHud ? "#10b981" : "#64748b" }}
        >
          <Activity size={15} />
        </button>

        {/* Scale Mode */}
        <div style={{ display: "flex", gap: "2px" }}>
          {(["fit", "fill", "stretch"] as ScaleMode[]).map((mode) => (
            <button
              key={mode}
              onClick={() => setScaleMode(mode)}
              style={{
                ...pillBtnStyle,
                backgroundColor: scaleMode === mode ? "rgba(59, 130, 246, 0.5)" : "transparent",
                color: scaleMode === mode ? "#60a5fa" : "#94a3b8",
              }}
            >
              {mode.toUpperCase()}
            </button>
          ))}
        </div>

        {/* Fullscreen Toggle */}
        <button
          title={isFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen (F11)"}
          onClick={async () => {
            const win = getCurrentWindow();
            const cur = await win.isFullscreen();
            await win.setFullscreen(!cur);
            setIsFullscreen(!cur);
          }}
          style={iconBtnStyle}
        >
          {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>

        {/* Close */}
        <button
          title="Close Gaming Screen"
          onClick={async () => {
            const win = getCurrentWindow();
            await win.close();
          }}
          style={{ ...iconBtnStyle, color: "#f87171" }}
        >
          <X size={15} />
        </button>
      </div>

      {/* BlueStacks-Style Floating Controls Editor Toolbar (When editMode = true) */}
      {editMode && (
        <div
          style={{
            position: "absolute",
            right: 18,
            top: 70,
            width: "240px",
            backgroundColor: "rgba(15, 23, 42, 0.95)",
            backdropFilter: "blur(16px)",
            border: "1px solid rgba(255, 255, 255, 0.15)",
            borderRadius: "16px",
            boxShadow: "0 12px 40px rgba(0,0,0,0.7)",
            padding: "14px",
            display: "flex",
            flexDirection: "column",
            gap: "12px",
            zIndex: 1000,
            maxHeight: "80vh",
            overflowY: "auto",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: "13px", fontWeight: 700, color: "#f8fafc" }}>
              Control Elements
            </span>
            <div style={{ display: "flex", gap: "6px" }}>
              <button
                title="Reset Profile to Defaults"
                onClick={resetProfile}
                style={{ ...iconBtnStyle, color: "#94a3b8" }}
              >
                <RotateCcw size={14} />
              </button>
              <button
                title="Save Profile"
                onClick={saveProfile}
                style={{ ...iconBtnStyle, color: "#10b981" }}
              >
                <Save size={14} />
              </button>
            </div>
          </div>

          <div style={{ fontSize: "11px", color: "#94a3b8" }}>
            Click any tool below to add it to the screen. Drag elements to position them.
          </div>

          {/* List of 12 Control Tools */}
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            {EDITOR_TOOLS.map((tool) => {
              const Icon = tool.icon;
              return (
                <button
                  key={tool.kind}
                  onClick={() => addTool(tool)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "10px",
                    padding: "8px 10px",
                    borderRadius: "8px",
                    backgroundColor: "rgba(30, 41, 59, 0.7)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    color: "#e2e8f0",
                    fontSize: "12px",
                    cursor: "pointer",
                    textAlign: "left",
                    transition: "background-color 0.15s",
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = "rgba(59, 130, 246, 0.25)")}
                  onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = "rgba(30, 41, 59, 0.7)")}
                >
                  <Icon size={16} color="#60a5fa" />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600 }}>{tool.label}</div>
                    <div style={{ fontSize: "10px", color: "#94a3b8" }}>{tool.action}</div>
                  </div>
                  <Plus size={14} color="#94a3b8" />
                </button>
              );
            })}
          </div>

          {/* Selected Element Editor Properties */}
          {selectedMappingId !== null && (
            <div
              style={{
                marginTop: "6px",
                paddingTop: "12px",
                borderTop: "1px solid rgba(255, 255, 255, 0.1)",
                display: "flex",
                flexDirection: "column",
                gap: "8px",
              }}
            >
              {(() => {
                const sel = mappings.find((m) => m.id === selectedMappingId);
                if (!sel) return null;
                return (
                  <>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontSize: "11px", fontWeight: 700, color: "#eab308" }}>
                        Selected: #{sel.id} ({sel.kind})
                      </span>
                      <div style={{ display: "flex", gap: "6px" }}>
                        <button
                          title="Duplicate Element"
                          onClick={() => {
                            const nextId = mappings.reduce((max, m) => Math.max(max, m.id), 0) + 1;
                            const dup: KeyMapping = {
                              ...sel,
                              id: nextId,
                              x: Math.min(95, sel.x + 4),
                              y: Math.min(95, sel.y + 4),
                            };
                            setMappings((cur) => [...cur, dup]);
                            setSelectedMappingId(nextId);
                          }}
                          style={{ ...iconBtnStyle, color: "#60a5fa" }}
                        >
                          <Copy size={13} />
                        </button>
                        <button
                          title="Delete Element"
                          onClick={() => deleteMapping(sel.id)}
                          style={{ ...iconBtnStyle, color: "#f87171" }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>

                    {/* Key Assign */}
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontSize: "11px", color: "#94a3b8" }}>Assigned Key:</span>
                      <button
                        onClick={() => setCapturingKeyId(sel.id)}
                        style={{
                          backgroundColor: capturingKeyId === sel.id ? "#ef4444" : "rgba(30, 41, 59, 0.9)",
                          border: "1px solid #eab308",
                          borderRadius: "6px",
                          color: "#ffffff",
                          fontSize: "11px",
                          fontWeight: 700,
                          padding: "3px 10px",
                          cursor: "pointer",
                        }}
                      >
                        {capturingKeyId === sel.id ? "Press Any Key..." : sel.key}
                      </button>
                    </div>

                    {/* Size Slider */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "10px", color: "#94a3b8" }}>
                        <span>Size:</span>
                        <span>{sel.size || 48}px</span>
                      </div>
                      <input
                        type="range"
                        min={36}
                        max={140}
                        value={sel.size || 48}
                        onChange={(e) => {
                          const size = Number(e.target.value);
                          setMappings((cur) =>
                            cur.map((m) => (m.id === sel.id ? { ...m, size } : m))
                          );
                        }}
                        style={{ width: "100%", accentColor: "#eab308" }}
                      />
                    </div>

                    {/* Opacity Slider */}
                    <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: "10px", color: "#94a3b8" }}>
                        <span>Opacity:</span>
                        <span>{sel.opacity ?? 80}%</span>
                      </div>
                      <input
                        type="range"
                        min={20}
                        max={100}
                        value={sel.opacity ?? 80}
                        onChange={(e) => {
                          const opacity = Number(e.target.value);
                          setMappings((cur) =>
                            cur.map((m) => (m.id === sel.id ? { ...m, opacity } : m))
                          );
                        }}
                        style={{ width: "100%", accentColor: "#eab308" }}
                      />
                    </div>
                  </>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* Floating Performance Indicator */}
      <div
        style={{
          position: "absolute",
          bottom: 12,
          right: 14,
          backgroundColor: "rgba(10, 15, 30, 0.75)",
          backdropFilter: "blur(6px)",
          border: "1px solid rgba(255, 255, 255, 0.08)",
          borderRadius: "16px",
          padding: "4px 10px",
          display: "flex",
          alignItems: "center",
          gap: "8px",
          fontSize: "11px",
          color: "#94a3b8",
          pointerEvents: "none",
          fontFamily: "monospace",
        }}
      >
        <span style={{ color: "#10b981" }}>● Physical Stream</span>
        <span>Capture: 60 FPS | Decode: {measuredFps || 60} FPS | Render: {renderFps || detectedHz} FPS ({detectedHz} Hz Display)</span>
        <span>{inputLatency}ms Input</span>
      </div>
    </div>
  );
}

const iconBtnStyle: React.CSSProperties = {
  background: "none",
  border: "none",
  color: "#94a3b8",
  cursor: "pointer",
  padding: "4px",
  borderRadius: "6px",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const pillBtnStyle: React.CSSProperties = {
  border: "none",
  borderRadius: "12px",
  fontSize: "11px",
  fontWeight: 600,
  padding: "4px 10px",
  cursor: "pointer",
};
