import {
  useState,
  useEffect,
  useRef,
  useCallback,
  type ReactNode,
  type DragEvent,
  type PointerEvent,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  LayoutDashboard,
  Smartphone,
  Monitor,
  Gamepad2,
  Layers,
  Settings,
  ChevronRight,
  Search,
  Bell,
  RefreshCw,
  Plus,
  Play,
  Power,
  RotateCcw,
  Save,
  Download,
  Upload,
  CircleHelp,
  Trash2,
  Check,
  Activity,
  Maximize2,
  Minimize2,
  ShieldCheck,
  Target,
  ChevronLeft,
  X,
  SlidersHorizontal,
  Edit3,
  Crosshair,
} from "lucide-react";
import { LiveMirrorCanvas } from "./LiveMirrorCanvas";
import { ScreenViewerWindow } from "./ScreenViewerWindow";
import { GamingViewerWindow } from "./GamingViewerWindow";
import { JoystickController } from "./utils/joystickController";
import { AuthService, type AuthUserProfile } from "./utils/authService";
import { CloudSyncService } from "./utils/cloudSync";
import "./App.css";

// ==========================================
// TYPES & DEFINITIONS
// ==========================================

export type Section =
  | "Dashboard"
  | "My Device"
  | "Mirroring"
  | "Gaming"
  | "Profiles"
  | "Settings";

export type Connection = "USB" | "Wi-Fi";
export type InputMode = "keyboardMouse" | "gamepad";

export type AndroidDevice = {
  serial: string;
  state: string;
  authorized: boolean;
  model: string | null;
  product: string | null;
  device: string | null;
  transport_id: string | null;
};

export type AdbForwardEntry = {
  serial: string;
  local: string;
  remote: string;
};

export type AdbForwardResult = {
  success: boolean;
  message: string;
};

export type CompanionCapabilities = {
  screenCapture: boolean;
  inputInjection: boolean;
};

export type CompanionHandshakeAck = {
  type: string;
  protocolVersion: number;
  companionVersion: string;
  capabilities: CompanionCapabilities;
  videoPort?: number;
};

export type MappingKind =
  | "joystick"
  | "dpad"
  | "tap"
  | "longPress"
  | "repeat"
  | "freeLook"
  | "swipe"
  | "zoom"
  | "mobaDpad"
  | "mobaSkill"
  | "scroll"
  | "customKey";

export type SettingValue = string | number | boolean;

export type KeyMapping = {
  id: number;
  kind: MappingKind;
  key: string;
  mouseButton?: "LEFT CLICK" | "RIGHT CLICK" | "MIDDLE CLICK";
  action: string;
  x: number; // percentage 0-100
  y: number; // percentage 0-100
  size: number;
  opacity: number;
  settings: Record<string, SettingValue>;
  gamepadButton: string;
};

export type ControlProfile = {
  id: string;
  name: string;
  game: string;
  preset: string;
  mappings: KeyMapping[];
  overlayOpacity?: number;
  overlaysVisible?: boolean;
  appPackage?: string; // Linked Android package name for auto game detection
  isDefault?: boolean;
  orientation?: "Portrait" | "Landscape";
  updatedAt: string;
};

const PROFILE_STORAGE_KEY = "uni-controls-profiles-v2";
const GLOBAL_GAME_SETTINGS_KEY = "uni-controls-global-game-settings-v1";
const SELECTED_PROFILE_STORAGE_KEY = "uni-controls-selected-profile-v1";

export type GlobalGameSettings = {
  gameControlsEnabled: boolean;
  overlaysVisible: boolean;
  showControlLabels: boolean;
  overlayOpacity: number;
  inputMode: InputMode;
  mouseSensitivityX: number;
  mouseSensitivityY: number;
  autoGameDetection: boolean;
};

function loadGlobalGameSettings(): GlobalGameSettings {
  const defaults: GlobalGameSettings = {
    gameControlsEnabled: true,
    overlaysVisible: true,
    showControlLabels: true,
    overlayOpacity: 45,
    inputMode: "keyboardMouse",
    mouseSensitivityX: 1,
    mouseSensitivityY: 1,
    autoGameDetection: true,
  };
  try {
    const raw = window.localStorage.getItem(GLOBAL_GAME_SETTINGS_KEY);
    if (!raw) return defaults;
    const value = JSON.parse(raw) as Partial<GlobalGameSettings>;
    return {
      gameControlsEnabled: typeof value.gameControlsEnabled === "boolean" ? value.gameControlsEnabled : defaults.gameControlsEnabled,
      overlaysVisible: typeof value.overlaysVisible === "boolean" ? value.overlaysVisible : defaults.overlaysVisible,
      showControlLabels: typeof value.showControlLabels === "boolean" ? value.showControlLabels : defaults.showControlLabels,
      overlayOpacity: Number.isFinite(value.overlayOpacity) ? Number(value.overlayOpacity) : defaults.overlayOpacity,
      inputMode: value.inputMode === "gamepad" ? "gamepad" : "keyboardMouse",
      mouseSensitivityX: Number.isFinite(value.mouseSensitivityX) ? Number(value.mouseSensitivityX) : defaults.mouseSensitivityX,
      mouseSensitivityY: Number.isFinite(value.mouseSensitivityY) ? Number(value.mouseSensitivityY) : defaults.mouseSensitivityY,
      autoGameDetection: typeof value.autoGameDetection === "boolean" ? value.autoGameDetection : defaults.autoGameDetection,
    };
  } catch {
    return defaults;
  }
}

export const CONTROL_TOOLS: {
  kind: MappingKind;
  label: string;
  description: string;
  key: string;
  action: string;
}[] = [
  { kind: "joystick", label: "Joystick", description: "Analog WASD movement", key: "WASD", action: "Movement joystick" },
  { kind: "dpad", label: "D-pad", description: "Four-way directional movement", key: "ARROWS", action: "Directional pad" },
  { kind: "tap", label: "Tap spot", description: "Single screen tap", key: "E", action: "Tap action" },
  { kind: "longPress", label: "Long press", description: "Hold screen tap (600ms+)", key: "H", action: "Long press action" },
  { kind: "repeat", label: "Repeated tap", description: "Fast burst tap", key: "F", action: "Repeated burst tap" },
  { kind: "freeLook", label: "Free look", description: "Mouse camera navigation", key: "ALT", action: "Free look camera" },
  { kind: "swipe", label: "Swipe", description: "Directional swipe gesture", key: "G", action: "Swipe gesture" },
  { kind: "zoom", label: "Zoom", description: "Pinch zoom gesture", key: "Z", action: "Zoom control" },
  { kind: "mobaDpad", label: "MOBA D-pad", description: "Right-click point-to-move", key: "RIGHT CLICK", action: "MOBA movement" },
  { kind: "mobaSkill", label: "MOBA skill", description: "Skill aim & cast", key: "Q", action: "Skill pad" },
];

function defaultControlSize(kind: MappingKind): number {
  switch (kind) {
    case "joystick": return 112;
    case "dpad": return 96;
    case "mobaDpad": return 104;
    case "mobaSkill": return 84;
    case "freeLook": return 68;
    case "swipe": return 66;
    case "zoom": return 64;
    default: return 58;
  }
}

function defaultSettings(kind: MappingKind): Record<string, SettingValue> {
  switch (kind) {
    case "joystick":
    case "dpad":
      return {
        upKey: "W", downKey: "S", leftKey: "A", rightKey: "D",
        radius: 72, speed: 150, deadZone: 15,
      };
    case "longPress":
      return { duration: 600 };
    case "repeat":
      return { count: 3, interval: 120 };
    case "freeLook":
      return {
        activationKey: "ALT", sensitivity: 100, device: "Mouse",
      };
    case "swipe":
      return {
        direction: "Up", radius: 50, speed: 150,
      };
    case "zoom":
      return {
        zoomInKey: "+", zoomOutKey: "-", speed: 100,
      };
    case "mobaDpad":
      return {
        movementButton: "RIGHT CLICK", radius: 100,
      };
    case "mobaSkill":
      return {
        activateKey: "Q", radius: 85,
      };
    default:
      return {};
  }
}

function isMappingKind(kind: unknown): kind is MappingKind {
  return [
    "joystick", "dpad", "tap", "longPress", "repeat", "freeLook",
    "swipe", "zoom", "mobaDpad", "mobaSkill"
  ].includes(String(kind));
}

function makeMapping(
  id: number,
  key: string,
  action: string,
  x: number,
  y: number,
  kind: MappingKind
): KeyMapping {
  return {
    id,
    key,
    gamepadButton: "A",
    action,
    x,
    y,
    kind,
    size: defaultControlSize(kind),
    opacity: 85,
    settings: defaultSettings(kind),
  };
}

function normalizeMapping(raw: unknown, index: number): KeyMapping | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const rawKind = item.kind;

  const migratedKind: MappingKind | null =
    rawKind === "movement" ? "joystick" :
    rawKind === "touch" ? "tap" :
    rawKind === "freelook" ? "freeLook" :
    isMappingKind(rawKind) ? rawKind : null;

  if (!migratedKind) return null;

  const rawSettings = item.settings && typeof item.settings === "object"
    ? (item.settings as Record<string, SettingValue>)
    : {};
  const settings = {
    ...defaultSettings(migratedKind),
    ...rawSettings,
  };

  return {
    id: typeof item.id === "number" && Number.isFinite(item.id) ? item.id : index + 1,
    key: typeof item.key === "string" ? item.key : "E",
    mouseButton: typeof item.mouseButton === "string" ? (item.mouseButton as any) : undefined,
    gamepadButton: typeof item.gamepadButton === "string" ? item.gamepadButton : "A",
    action: typeof item.action === "string" ? item.action : "Tap action",
    x: typeof item.x === "number" && Number.isFinite(item.x) ? item.x : 50,
    y: typeof item.y === "number" && Number.isFinite(item.y) ? item.y : 50,
    kind: migratedKind,
    size: typeof item.size === "number" && Number.isFinite(item.size) ? item.size : defaultControlSize(migratedKind),
    opacity: typeof item.opacity === "number" && Number.isFinite(item.opacity) ? item.opacity : 85,
    settings,
  };
}

function createDefaultProfile(): ControlProfile {
  return {
    id: "default-profile",
    name: "Default Profile",
    game: "Android System",
    preset: "Standard",
    appPackage: "",
    isDefault: true,
    orientation: "Portrait",
    mappings: [
      makeMapping(1, "WASD", "Movement joystick", 14, 72, "joystick"),
      makeMapping(2, "E", "Tap action", 83, 76, "tap"),
      makeMapping(3, "H", "Long press action", 72, 76, "longPress"),
      makeMapping(4, "F", "Repeated tap", 72, 64, "repeat"),
      makeMapping(5, "SPACE", "Jump / Action", 85, 88, "tap"),
    ],
    overlayOpacity: 45,
    overlaysVisible: true,
    updatedAt: new Date().toISOString(),
  };
}

function createSampleProfiles(): ControlProfile[] {
  return [
    createDefaultProfile(),
    {
      id: "calculator-profile",
      name: "Calculator Controls",
      game: "Google Calculator",
      preset: "Utility",
      appPackage: "com.google.android.calculator",
      isDefault: false,
      orientation: "Portrait",
      mappings: [
        makeMapping(1, "7", "Digit 7", 13, 58, "tap"),
        makeMapping(2, "8", "Digit 8", 38, 58, "tap"),
        makeMapping(3, "+", "Plus operation", 87, 79, "tap"),
        makeMapping(4, "5", "Digit 5", 38, 68, "tap"),
        makeMapping(5, "=", "Equals result", 87, 90, "tap"),
      ],
      overlayOpacity: 50,
      overlaysVisible: true,
      updatedAt: new Date().toISOString(),
    },
    {
      id: "settings-profile",
      name: "Settings Navigator",
      game: "Android Settings",
      preset: "Navigation",
      appPackage: "com.android.settings",
      isDefault: false,
      orientation: "Portrait",
      mappings: [
        makeMapping(1, "W", "Scroll Up", 50, 25, "swipe"),
        makeMapping(2, "S", "Scroll Down", 50, 75, "swipe"),
      ],
      overlayOpacity: 40,
      overlaysVisible: true,
      updatedAt: new Date().toISOString(),
    },
    {
      id: "freefire-profile",
      name: "Free Fire Shooter",
      game: "Free Fire",
      preset: "Shooter",
      appPackage: "com.dts.freefireth",
      isDefault: false,
      orientation: "Landscape",
      mappings: [
        makeMapping(1, "SPACE", "Jump", 88, 70, "tap"),
        makeMapping(2, "C", "Crouch", 88, 86, "tap"),
        makeMapping(3, "Z", "Prone", 80, 88, "tap"),
        makeMapping(4, "SHIFT", "Sprint", 25, 50, "tap"),
        makeMapping(5, "R", "Reload Weapon", 76, 86, "tap"),
        makeMapping(6, "F", "Interact / Loot", 65, 42, "tap"),
        makeMapping(7, "TAB", "Bag / Inventory", 10, 62, "tap"),
      ],
      overlayOpacity: 45,
      overlaysVisible: true,
      updatedAt: new Date().toISOString(),
    },
    {
      id: "freefire-india-profile",
      name: "Free Fire India",
      game: "Garena Free Fire India",
      preset: "Battle Royale",
      appPackage: "com.garena.game.ffi",
      isDefault: false,
      orientation: "Landscape",
      mappings: [
        makeMapping(1, "SPACE", "Jump", 93.7, 60.7, "tap"),
        makeMapping(2, "SHIFT", "Sprint", 24.9, 49.6, "tap"),
        makeMapping(3, "C", "Crouch", 91.5, 86.9, "tap"),
        makeMapping(4, "Z", "Prone", 82, 88, "tap"),
        makeMapping(5, "F", "Interact / Loot", 65, 42, "tap"),
        makeMapping(6, "R", "Reload Weapon", 82, 35, "tap"),
        makeMapping(7, "TAB", "Bag / Inventory", 9.2, 61.9, "tap"),
        makeMapping(8, "M", "Map", 10.1, 12.3, "tap"),
        makeMapping(9, "4", "Medkit / Heal", 10.0, 40.0, "tap"),
      ],
      overlayOpacity: 50,
      overlaysVisible: true,
      updatedAt: new Date().toISOString(),
    },
  ];
}

export function getFirePosition(mappings: KeyMapping[]): { x: number; y: number } {
  const m = mappings.find(
    (item) =>
      item.action.toLowerCase().includes("fire") ||
      item.action.toLowerCase().includes("shoot") ||
      item.mouseButton === "LEFT CLICK" ||
      item.key.toUpperCase() === "LEFT CLICK" ||
      item.key.toUpperCase() === "FIRE"
  );
  if (m) {
    return { x: m.x / 100, y: m.y / 100 };
  }
  return { x: 0.84, y: 0.52 };
}

export function getScopePosition(mappings: KeyMapping[]): { x: number; y: number } {
  const m = mappings.find(
    (item) =>
      item.action.toLowerCase().includes("scope") ||
      item.action.toLowerCase().includes("aim") ||
      item.mouseButton === "RIGHT CLICK" ||
      item.key.toUpperCase() === "RIGHT CLICK" ||
      item.key.toUpperCase() === "SCOPE"
  );
  if (m) {
    return { x: m.x / 100, y: m.y / 100 };
  }
  return { x: 0.72, y: 0.54 };
}

export function isBuiltinMouseAction(m: KeyMapping): boolean {
  const k = (m.key || "").toUpperCase();
  const b = (m.mouseButton || "").toUpperCase();
  const a = (m.action || "").toLowerCase();
  const kd = m.kind || "";
  return (
    k === "LEFT CLICK" ||
    k === "RIGHT CLICK" ||
    b === "LEFT CLICK" ||
    b === "RIGHT CLICK" ||
    k === "FIRE" ||
    k === "SCOPE" ||
    a === "fire" ||
    a === "fire / shoot" ||
    a === "shoot" ||
    a === "scope" ||
    a === "scope / aim" ||
    a === "aim / scope" ||
    kd === "freeLook" ||
    a.includes("free look") ||
    a.includes("camera") ||
    (kd === "joystick" && (k === "WASD" || a.includes("joystick")))
  );
}

export function getCameraAnchor(mappings: KeyMapping[]): { x: number; y: number } {
  const m = mappings.find(
    (item) =>
      item.kind === "freeLook" ||
      item.action.toLowerCase().includes("camera") ||
      item.action.toLowerCase().includes("free look") ||
      item.action.toLowerCase().includes("aim")
  );
  if (m) {
    return { x: m.x / 100, y: m.y / 100 };
  }
  return { x: 0.68, y: 0.50 };
}

function loadProfiles(): ControlProfile[] {
  const fallback = createSampleProfiles();
  try {
    const stored =
      window.localStorage.getItem(PROFILE_STORAGE_KEY) ??
      window.localStorage.getItem("uni-controls-profiles-v1");
    if (!stored) return fallback;
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return fallback;

    const validProfiles: ControlProfile[] = [];
    parsed.forEach((raw) => {
      if (!raw || typeof raw !== "object") return;
      const item = raw as Partial<ControlProfile>;
      if (
        typeof item.id !== "string" ||
        typeof item.name !== "string" ||
        !Array.isArray(item.mappings)
      ) return;

      const mappings = item.mappings
        .map((mapping, mappingIndex) => normalizeMapping(mapping, mappingIndex))
        .filter((mapping): mapping is KeyMapping => mapping !== null);

      validProfiles.push({
        id: item.id,
        name: item.name,
        game: typeof item.game === "string" ? item.game : "Other Android game",
        preset: typeof item.preset === "string" ? item.preset : "Custom",
        mappings,
        overlayOpacity: Number.isFinite(item.overlayOpacity) ? Number(item.overlayOpacity) : 45,
        overlaysVisible: typeof item.overlaysVisible === "boolean" ? item.overlaysVisible : true,
        appPackage: typeof item.appPackage === "string" ? item.appPackage : "",
        isDefault: typeof item.isDefault === "boolean" ? item.isDefault : item.id === "default-profile",
        orientation: item.orientation === "Landscape" ? "Landscape" : "Portrait",
        updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : new Date().toISOString(),
      });
    });

    // Safely add Free Fire India profile if not already present in stored profiles
    const hasFfi = validProfiles.some(
      (p) => p.id === "freefire-india-profile" || p.appPackage === "com.garena.game.ffi"
    );
    if (!hasFfi) {
      const ffiProfile = fallback.find((p) => p.appPackage === "com.garena.game.ffi");
      if (ffiProfile) {
        validProfiles.push(ffiProfile);
      }
    }

    return validProfiles.length ? validProfiles : fallback;
  } catch {
    return fallback;
  }
}

const navigation = [
  { label: "Dashboard" as Section, icon: LayoutDashboard },
  { label: "My Device" as Section, icon: Smartphone },
  { label: "Mirroring" as Section, icon: Monitor },
  { label: "Gaming" as Section, icon: Gamepad2 },
  { label: "Profiles" as Section, icon: Layers },
  { label: "Settings" as Section, icon: Settings },
];

// ==========================================
// SHARED COMPONENTS
// ==========================================

function PageHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p className="page-subtitle">{description}</p>
      </div>
      {action}
    </div>
  );
}

function Panel({
  title,
  eyebrow,
  children,
}: {
  title: string;
  eyebrow?: string;
  children: ReactNode;
}) {
  return (
    <section className="glass-panel content-panel">
      <div className="panel-header">
        <div>
          {eyebrow && <div className="panel-eyebrow">{eyebrow}</div>}
          <h2>{title}</h2>
        </div>
      </div>
      {children}
    </section>
  );
}

function PhonePreview() {
  return (
    <div className="phone-screen" aria-label="Simulated phone screen">
      <div className="phone-notch" />
      <div className="phone-content">
        <span className="phone-tag">UNI CONTROLS</span>
        <div className="phone-placeholder-app">
          <Smartphone size={32} />
          <span>Screen Ready</span>
          <small>Start mirroring or gaming studio</small>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// ONBOARDING & SETUP WIZARD
// ==========================================

function OnboardingModal({
  isOpen,
  onClose,
  selectedDevice,
  onNavigate,
}: {
  isOpen: boolean;
  onClose: () => void;
  selectedDevice: AndroidDevice | null;
  onNavigate: (section: Section) => void;
}) {
  const [step, setStep] = useState(1);
  const [dontShowAgain, setDontShowAgain] = useState(false);

  if (!isOpen) return null;

  const handleFinish = () => {
    if (dontShowAgain) {
      try {
        window.localStorage.setItem("uni_controls_onboarded", "true");
      } catch {}
    }
    onClose();
  };

  return (
    <div className="onboarding-overlay">
      <div className="onboarding-card">
        <div className="onboarding-header">
          <div className="onboarding-brand">
            <div className="onboarding-logo-badge">
              <Gamepad2 size={20} />
            </div>
            <div className="onboarding-title-group">
              <h2>Welcome to UNI Controls</h2>
              <p>v0.1.0 Release · Emulator-Grade Gaming &amp; Screen Mirroring</p>
            </div>
          </div>
          <div className="onboarding-progress-pills">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className={`onboarding-pill ${step === i ? "active" : step > i ? "completed" : ""}`}
              />
            ))}
          </div>
        </div>

        <div className="onboarding-body">
          {step === 1 && (
            <div>
              <div className="onboarding-step-hero">
                <h3>High-Performance Android Control Platform</h3>
                <p>
                  UNI Controls mirrors your physical Android device directly to your Windows PC with low-latency hardware H.264 video encoding and maps keyboard &amp; mouse inputs into native Android gestures.
                </p>
              </div>
              <div className="onboarding-guide-list">
                <div className="onboarding-guide-item">
                  <span className="onboarding-item-num">1</span>
                  <div className="onboarding-item-content">
                    <strong>Zero Second Emulator Overhead</strong>
                    <p>All mobile games run natively on your physical phone hardware while displayed at smooth 30–40 FPS on your PC.</p>
                  </div>
                </div>
                <div className="onboarding-guide-item">
                  <span className="onboarding-item-num">2</span>
                  <div className="onboarding-item-content">
                    <strong>Official Android Integration</strong>
                    <p>Uses official Android AccessibilityService and MediaProjection without root access, bots, or anti-cheat modifications.</p>
                  </div>
                </div>
                <div className="onboarding-guide-item">
                  <span className="onboarding-item-num">3</span>
                  <div className="onboarding-item-content">
                    <strong>USB &amp; Wi-Fi Freedom</strong>
                    <p>Play tethered over a high-speed USB cable or untethered across your local 5GHz Wi-Fi network.</p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div>
              <div className="onboarding-step-hero">
                <h3>Step 1: Connect Your Android Phone</h3>
                <p>Follow these quick steps to pair your phone using USB debugging.</p>
              </div>
              <div className="onboarding-guide-list">
                <div className="onboarding-guide-item">
                  <span className="onboarding-item-num">A</span>
                  <div className="onboarding-item-content">
                    <strong>Enable Developer Options</strong>
                    <p>Go to phone Settings &gt; About Phone &gt; tap "Build Number" 7 times.</p>
                  </div>
                </div>
                <div className="onboarding-guide-item">
                  <span className="onboarding-item-num">B</span>
                  <div className="onboarding-item-content">
                    <strong>Enable USB Debugging</strong>
                    <p>Open phone Settings &gt; System &gt; Developer Options &gt; toggle ON "USB Debugging".</p>
                  </div>
                </div>
                <div className="onboarding-guide-item">
                  <span className="onboarding-item-num">C</span>
                  <div className="onboarding-item-content">
                    <strong>Authorize Your PC</strong>
                    <p>Connect USB cable. On your phone screen, check "Always allow from this computer" and tap Allow.</p>
                  </div>
                </div>
              </div>
              <div className={`onboarding-device-badge ${selectedDevice ? "" : "waiting"}`}>
                <Smartphone size={16} />
                {selectedDevice
                  ? `✓ Connected: ${selectedDevice.model || selectedDevice.device || "Android Device"} (${selectedDevice.serial})`
                  : "Waiting for phone connection... Plug in your USB cable."}
              </div>
            </div>
          )}

          {step === 3 && (
            <div>
              <div className="onboarding-step-hero">
                <h3>Step 2: Android Companion &amp; Permissions</h3>
                <p>UNI Controls requires two official Android permissions to stream and control your games.</p>
              </div>
              <div className="onboarding-guide-list">
                <div className="onboarding-guide-item">
                  <span className="onboarding-item-num">1</span>
                  <div className="onboarding-item-content">
                    <strong>Screen Sharing Permission (MediaProjection)</strong>
                    <p>In the companion app on your phone, tap "Start Screen Share". When the system dialog appears, choose "Entire screen" &gt; "Start now".</p>
                  </div>
                </div>
                <div className="onboarding-guide-item">
                  <span className="onboarding-item-num">2</span>
                  <div className="onboarding-item-content">
                    <strong>Input Injection (Accessibility Service)</strong>
                    <p>Go to phone Settings &gt; Accessibility &gt; Downloaded apps &gt; "UNI Controls Input Service", and toggle it ON.</p>
                  </div>
                </div>
              </div>
              <p style={{ fontSize: "11px", color: "#64748b", marginTop: "14px", fontStyle: "italic" }}>
                Tip: The companion APK is pre-bundled in the desktop installer and can be installed in one click from the My Device tab.
              </p>
            </div>
          )}

          {step === 4 && (
            <div>
              <div className="onboarding-step-hero">
                <h3>Step 3: Ready to Stream and Play!</h3>
                <p>Your UNI Controls workstation is fully configured. Choose where you want to start:</p>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginTop: "16px" }}>
                <div
                  className="quick-action-card"
                  onClick={() => {
                    handleFinish();
                    onNavigate("Mirroring");
                  }}
                  style={{ cursor: "pointer", padding: "16px", borderRadius: "10px", border: "1px solid #e2e8f0", background: "#f8fafc" }}
                >
                  <Monitor size={24} color="#1677ff" style={{ marginBottom: "8px" }} />
                  <strong style={{ display: "block", fontSize: "13px", color: "#0f172a" }}>Live Screen Mirroring</strong>
                  <p style={{ margin: "4px 0 0", fontSize: "11px", color: "#64748b" }}>Watch your phone screen in real-time at 720p 30-40 FPS.</p>
                </div>
                <div
                  className="quick-action-card"
                  onClick={() => {
                    handleFinish();
                    onNavigate("Gaming");
                  }}
                  style={{ cursor: "pointer", padding: "16px", borderRadius: "10px", border: "1px solid #e2e8f0", background: "#f8fafc" }}
                >
                  <Gamepad2 size={24} color="#ff1744" style={{ marginBottom: "8px" }} />
                  <strong style={{ display: "block", fontSize: "13px", color: "#0f172a" }}>Gaming Studio</strong>
                  <p style={{ margin: "4px 0 0", fontSize: "11px", color: "#64748b" }}>Custom keymaps, WASD analog joystick, mouse aiming, and auto-detect.</p>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="onboarding-footer">
          <label className="onboarding-footer-left">
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => setDontShowAgain(e.target.checked)}
            />
            <span>Don't show this setup wizard on launch</span>
          </label>
          <div className="onboarding-footer-actions">
            {step > 1 && (
              <button className="secondary-button" onClick={() => setStep((s) => s - 1)}>
                Back
              </button>
            )}
            <button className="secondary-button" onClick={handleFinish}>
              {step === 4 ? "Close" : "Skip Setup"}
            </button>
            {step < 4 && (
              <button className="primary-button" onClick={() => setStep((s) => s + 1)}>
                Next Step
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// AUTHENTICATION & USER PROFILE MODAL
// ==========================================

function AuthModal({
  isOpen,
  currentUser,
  syncStatus,
  syncMessage,
  lastSyncTime,
  onClose,
  onUserChange,
  onTriggerSync,
}: {
  isOpen: boolean;
  currentUser: AuthUserProfile | null;
  syncStatus: "synced" | "syncing" | "offline" | "conflict";
  syncMessage: string;
  lastSyncTime: string;
  onClose: () => void;
  onUserChange: (user: AuthUserProfile | null) => void;
  onTriggerSync: () => Promise<void>;
}) {
  const [email, setEmail] = useState("");
  const [otpToken, setOtpToken] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [isError, setIsError] = useState(false);

  if (!isOpen) return null;

  async function handleSendCode() {
    if (!email.trim() || !email.includes("@")) {
      setIsError(true);
      setStatusMessage("Please enter a valid email address.");
      return;
    }
    setLoading(true);
    setIsError(false);
    setStatusMessage("Sending verification code to your email...");

    const res = await AuthService.sendOtp(email);
    setLoading(false);
    if (res.success) {
      setOtpSent(true);
      setIsError(false);
      setStatusMessage(res.message);
    } else {
      setIsError(true);
      setStatusMessage(res.message);
    }
  }

  async function handleVerifyCode() {
    if (!otpToken.trim()) {
      setIsError(true);
      setStatusMessage("Please enter the verification code.");
      return;
    }
    setLoading(true);
    setIsError(false);
    setStatusMessage("Verifying code...");

    const res = await AuthService.verifyOtp(email, otpToken);
    setLoading(false);
    if (res.success && res.user) {
      onUserChange(res.user);
      setIsError(false);
      setStatusMessage("Signed in successfully! Restoring HUD settings...");
      setTimeout(() => {
        onClose();
      }, 1200);
    } else {
      setIsError(true);
      setStatusMessage(res.message);
    }
  }

  async function handleSignOut() {
    setLoading(true);
    await AuthService.signOut();
    onUserChange(null);
    setLoading(false);
    setOtpSent(false);
    setEmail("");
    setOtpToken("");
    setStatusMessage("Signed out. Local configurations remain active.");
  }

  return (
    <div className="onboarding-overlay" onClick={onClose}>
      <div
        className="onboarding-modal"
        style={{ maxWidth: 480 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="onboarding-header">
          <div>
            <h2>{currentUser ? "User Profile & Cloud Sync" : "Passwordless Email Sign-In"}</h2>
            <p>
              {currentUser
                ? "Your HUD profiles and keymaps are synced securely to your personal cloud profile."
                : "No password required. Enter your email to automatically sign in or create an account."}
            </p>
          </div>
          <button className="icon-button" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="onboarding-body" style={{ minHeight: "auto", padding: "20px 24px" }}>
          {currentUser ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "12px",
                  padding: "14px",
                  borderRadius: "10px",
                  backgroundColor: "#f8fafc",
                  border: "1px solid #e2e8f0",
                }}
              >
                <div
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: "50%",
                    backgroundColor: "#2563eb",
                    color: "#fff",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontWeight: 700,
                    fontSize: "18px",
                  }}
                >
                  {currentUser.email.charAt(0).toUpperCase()}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: "11px", color: "#64748b", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                    Verified Account Email
                  </div>
                  <strong style={{ fontSize: "14px", color: "#0f172a", wordBreak: "break-all" }}>
                    {currentUser.email}
                  </strong>
                  <div style={{ fontSize: "11px", color: "#94a3b8", marginTop: "2px" }}>
                    Account ID: {currentUser.id.slice(0, 16)}...
                  </div>
                </div>
              </div>

              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: "8px",
                  backgroundColor: syncStatus === "synced" ? "#ecfdf5" : "#f1f5f9",
                  border: `1px solid ${syncStatus === "synced" ? "#a7f3d0" : "#cbd5e1"}`,
                  display: "flex",
                  flexDirection: "column",
                  gap: "4px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span style={{ fontSize: "12px", fontWeight: 600, color: syncStatus === "synced" ? "#065f46" : "#334155" }}>
                    HUD Cloud Sync: {syncStatus.toUpperCase()}
                  </span>
                  <span style={{ fontSize: "11px", color: "#64748b" }}>
                    {lastSyncTime ? `Last synced: ${new Date(lastSyncTime).toLocaleTimeString()}` : "Active"}
                  </span>
                </div>
                <span style={{ fontSize: "11px", color: "#64748b" }}>
                  {syncMessage || "All custom keymaps and global game settings are protected."}
                </span>
              </div>

              <div style={{ display: "flex", gap: "10px", marginTop: "8px" }}>
                <button
                  className="primary-button"
                  style={{ flex: 1 }}
                  disabled={loading}
                  onClick={() => onTriggerSync()}
                >
                  <RefreshCw size={14} className={loading ? "spin" : ""} /> Sync Now
                </button>
                <button
                  className="secondary-button"
                  style={{ color: "#ef4444", borderColor: "#fecaca" }}
                  disabled={loading}
                  onClick={handleSignOut}
                >
                  Sign Out
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
              {!otpSent ? (
                <div>
                  <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "#334155", marginBottom: "6px" }}>
                    Email Address
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    style={{
                      width: "100%",
                      padding: "10px 12px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      fontSize: "13px",
                      outline: "none",
                      boxSizing: "border-box",
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleSendCode();
                    }}
                  />
                  <p style={{ margin: "6px 0 0", fontSize: "11px", color: "#64748b" }}>
                    We'll send a secure one-time code to verify your identity. No password needed.
                  </p>
                </div>
              ) : (
                <div>
                  <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "#334155", marginBottom: "6px" }}>
                    Enter 6-Digit Verification Code
                  </label>
                  <input
                    type="text"
                    value={otpToken}
                    maxLength={10}
                    onChange={(e) => setOtpToken(e.target.value)}
                    placeholder="Enter code (e.g. 123456)"
                    style={{
                      width: "100%",
                      padding: "10px 12px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      fontSize: "15px",
                      letterSpacing: "2px",
                      textAlign: "center",
                      outline: "none",
                      boxSizing: "border-box",
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleVerifyCode();
                    }}
                  />
                  <div style={{ display: "flex", justifyContent: "space-between", marginTop: "6px" }}>
                    <span style={{ fontSize: "11px", color: "#64748b" }}>Sent to: {email}</span>
                    <button
                      style={{ background: "none", border: "none", color: "#2563eb", fontSize: "11px", cursor: "pointer", padding: 0 }}
                      onClick={() => setOtpSent(false)}
                    >
                      Change email
                    </button>
                  </div>
                </div>
              )}

              {statusMessage && (
                <div
                  style={{
                    padding: "8px 12px",
                    borderRadius: "6px",
                    fontSize: "12px",
                    backgroundColor: isError ? "#fef2f2" : "#f0fdf4",
                    color: isError ? "#b91c1c" : "#15803d",
                    border: `1px solid ${isError ? "#fecaca" : "#bbf7d0"}`,
                  }}
                >
                  {statusMessage}
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "8px" }}>
                <button className="secondary-button" onClick={onClose}>
                  Cancel
                </button>
                {!otpSent ? (
                  <button className="primary-button" disabled={loading} onClick={handleSendCode}>
                    {loading ? "Sending..." : "Continue"}
                  </button>
                ) : (
                  <button className="primary-button" disabled={loading} onClick={handleVerifyCode}>
                    {loading ? "Verifying..." : "Verify & Sign In"}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ==========================================
// 1. DASHBOARD
// ==========================================

function DashboardPage({
  onNavigate,
  onOpenOnboarding,
  selectedDevice,
  forwardActive,
  handshakeData,
  activeProfileName,
  detectedApp,
}: {
  onNavigate: (section: Section) => void;
  onOpenOnboarding: () => void;
  selectedDevice: AndroidDevice | null;
  forwardActive: boolean;
  handshakeData: CompanionHandshakeAck | null;
  activeProfileName: string;
  detectedApp: string;
}) {
  return (
    <>

      <PageHeading
        eyebrow="EMULATOR GAMING PLATFORM"
        title="Dashboard"
        description="Monitor device transport, live screen mirroring, and active gaming profile."
        action={
          <span className="status-pill">
            <span className={`status-dot ${selectedDevice ? "ready" : "offline"}`} />
            {selectedDevice ? `${selectedDevice.model || "Device"} Connected` : "No Device"}
          </span>
        }
      />

      <div className="overview-row">
        <div className="overview-card glass-panel">
          <div className="overview-icon green"><Smartphone size={19} /></div>
          <div className="overview-info">
            <span>CONNECTED DEVICE</span>
            <strong>{selectedDevice ? (selectedDevice.model || selectedDevice.device || selectedDevice.serial) : "None"}</strong>
            <small>{selectedDevice ? `Authorized · ID: ••••${selectedDevice.serial.slice(-4)}` : "Waiting for connection"}</small>
          </div>
        </div>

        <div className="overview-card glass-panel">
          <div className="overview-icon blue"><Activity size={19} /></div>
          <div className="overview-info">
            <span>COMPANION BRIDGE</span>
            <strong>{handshakeData ? "Handshake Verified" : forwardActive ? "Port Forwarded" : selectedDevice ? "Device Ready" : "Inactive"}</strong>
            <small>{handshakeData ? `Protocol v${handshakeData.protocolVersion} · Companion v${handshakeData.companionVersion}` : forwardActive ? "tcp:28100 bridge active" : "Waiting for companion"}</small>
          </div>
        </div>

        <div className="overview-card glass-panel">
          <div className="overview-icon amber"><Gamepad2 size={19} /></div>
          <div className="overview-info">
            <span>GAMING PROFILE</span>
            <strong>{activeProfileName}</strong>
            <small>{detectedApp ? `Auto: ${detectedApp.split('.').pop()}` : "Manual selection"}</small>
          </div>
        </div>
      </div>

      <div className="workspace-grid">
        <Panel title="Device preview" eyebrow="LIVE WORKSPACE">
          <div className="dashboard-preview">
            <PhonePreview />
            <div className="preview-caption">
              <span className={`status-dot ${selectedDevice ? "ready" : "offline"}`} />
              {selectedDevice ? `SIGNAL READY: ${selectedDevice.model || "ANDROID"}` : "NO DEVICE SIGNAL"}
            </div>
          </div>
          <div className="preview-footer">
            <div><span className="muted-text">Transport</span><strong>{selectedDevice ? "ADB Bridge" : "—"}</strong></div>
            <div><span className="muted-text">Companion</span><strong>{handshakeData ? `v${handshakeData.companionVersion}` : "Not Handshaked"}</strong></div>
            <div><span className="muted-text">Forwarding</span><strong>{forwardActive ? "tcp:28100" : "Inactive"}</strong></div>
          </div>
        </Panel>

        <Panel title="Quick access" eyebrow="GET STARTED">
          <div className="quick-links">
            <button onClick={onOpenOnboarding}>
              <CircleHelp size={19} />
              <span><strong>Setup Wizard & Guide</strong><small>Step-by-step onboarding walkthrough</small></span>
              <ChevronRight size={16} />
            </button>
            <button onClick={() => onNavigate("My Device")}>
              <Smartphone size={19} />
              <span><strong>Connect a device</strong><small>USB, ADB bridge & companion setup</small></span>
              <ChevronRight size={16} />
            </button>
            <button onClick={() => onNavigate("Mirroring")}>
              <Monitor size={19} />
              <span><strong>Open mirroring</strong><small>View your phone screen with WebCodecs</small></span>
              <ChevronRight size={16} />
            </button>
            <button onClick={() => onNavigate("Gaming")}>
              <Gamepad2 size={19} />
              <span><strong>Gaming Studio</strong><small>WASD, mouse, auto game detection & keymaps</small></span>
              <ChevronRight size={16} />
            </button>
            <button onClick={() => onNavigate("Profiles")}>
              <Layers size={19} />
              <span><strong>Manage profiles</strong><small>Linked Android games & custom layouts</small></span>
              <ChevronRight size={16} />
            </button>
          </div>
        </Panel>
      </div>
    </>
  );
}

// ==========================================
// 2. MY DEVICE
// ==========================================

function DevicePage({
  connection,
  setConnection,
  selectedDevice,
  onSelectDevice,
  onDisconnectDevice,
  forwardActive,
  forwardPort,
  onToggleForward,
  forwardLoading,
  forwardMessage,
  handshakeData,
  onInstallCompanion,
  onLaunchCompanion,
  onTestHandshake,
  companionLoading,
  companionMessage,
}: {
  connection: Connection;
  setConnection: (c: Connection) => void;
  selectedDevice: AndroidDevice | null;
  onSelectDevice: (d: AndroidDevice) => void;
  onDisconnectDevice: () => void;
  forwardActive: boolean;
  forwardPort: number;
  onToggleForward: (enable: boolean) => void;
  forwardLoading: boolean;
  forwardMessage: string | null;
  handshakeData: CompanionHandshakeAck | null;
  onInstallCompanion: () => void;
  onLaunchCompanion: () => void;
  onTestHandshake: () => void;
  companionLoading: boolean;
  companionMessage: string | null;
}) {
  const [devices, setDevices] = useState<AndroidDevice[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [wirelessIp, setWirelessIp] = useState("192.168.0.111:5555");
  const [wirelessConnecting, setWirelessConnecting] = useState(false);
  const [wirelessMessage, setWirelessMessage] = useState<string | null>(null);

  const connectWireless = async () => {
    if (!wirelessIp.trim()) return;
    setWirelessConnecting(true);
    setWirelessMessage(null);
    try {
      const msg = await invoke<string>("connect_wireless_device", { address: wirelessIp.trim() });
      setWirelessMessage(`✓ ${msg}`);
      await scanDevices();
    } catch (err) {
      setWirelessMessage(`Connection error: ${String(err)}`);
    } finally {
      setWirelessConnecting(false);
    }
  };

  const scanDevices = async () => {
    setScanning(true);
    setScanError(null);
    try {
      const raw = await invoke<any>("scan_android_devices");
      const list: AndroidDevice[] = Array.isArray(raw) ? raw : (raw?.devices ?? []);
      setDevices(list);
      if (list.length > 0 && !selectedDevice) {
        const authorized = list.find((d) => d.authorized);
        if (authorized) {
          onSelectDevice(authorized);
        }
      }
    } catch (err) {
      setScanError(String(err));
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    void scanDevices();
  }, []);

  return (
    <>

      <PageHeading
        eyebrow="DEVICE CONNECTIVITY"
        title="My Device"
        description="Pair and manage your physical Android phone using the official ADB bridge."
        action={
          <button className="primary-button" onClick={() => void scanDevices()} disabled={scanning}>
            <RefreshCw size={15} className={scanning ? "spin" : ""} />
            {scanning ? "Scanning devices..." : "Scan ADB Devices"}
          </button>
        }
      />

      <div className="tab-row">
        {(["USB", "Wi-Fi"] as Connection[]).map((mode) => (
          <button
            key={mode}
            className={`tab-pill ${connection === mode ? "tab-active" : ""}`}
            onClick={() => setConnection(mode)}
          >
            {mode} Connection
          </button>
        ))}
      </div>

      {connection === "Wi-Fi" && (
        <div style={{ marginBottom: "16px" }}>
          <Panel title="Wireless Pairing (ADB over Wi-Fi)" eyebrow="WIRELESS TRANSPORT">
            <p style={{ fontSize: "12px", color: "var(--text-muted)", marginBottom: "12px" }}>
              Connect your phone wirelessly over local Wi-Fi. Ensure ADB TCP/IP mode is active on your device (default port 5555).
            </p>
            <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
              <input
                type="text"
                placeholder="192.168.0.111:5555"
                value={wirelessIp}
                onChange={(e) => setWirelessIp(e.target.value)}
                style={{ flex: 1, padding: "8px 12px", fontSize: "13px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg-card)", color: "var(--text-main)" }}
              />
              <button
                className="primary-button"
                onClick={() => void connectWireless()}
                disabled={wirelessConnecting || !wirelessIp.trim()}
              >
                {wirelessConnecting ? "Connecting..." : "Connect Wi-Fi"}
              </button>
            </div>
            {wirelessMessage && (
              <div className="status-notice info" style={{ marginTop: "10px" }}>
                {wirelessMessage}
              </div>
            )}
          </Panel>
        </div>
      )}

      <div className="workspace-grid">
        <Panel title="Detected devices" eyebrow="DEVICE SELECTOR">
          {scanError && (
            <div className="status-notice warning">
              <strong>Scan error:</strong> {scanError}
            </div>
          )}

          {devices.length === 0 ? (
            <div className="empty-state">
              <Smartphone size={32} />
              <h3>No Android device detected</h3>
              <p>Connect your phone via USB with USB debugging enabled in Developer Options.</p>
              <button className="secondary-button" onClick={() => void scanDevices()}>
                Refresh device list
              </button>
            </div>
          ) : (
            <div className="device-list">
              {devices.map((device) => {
                const isSelected = selectedDevice?.serial === device.serial;
                return (
                  <div
                    key={device.serial}
                    className={`device-item ${isSelected ? "device-item-selected" : ""}`}
                    onClick={() => {
                      if (device.authorized) {
                        onSelectDevice(device);
                      }
                    }}
                  >
                    <div className="device-item-icon">
                      <Smartphone size={20} />
                    </div>
                    <div className="device-item-info">
                      <div className="device-item-name">
                        <strong>{device.model || device.device || "Android Device"}</strong>
                        {isSelected && <span className="badge-active">Selected</span>}
                      </div>
                      <div className="device-item-meta">
                        <span>Serial: {device.serial}</span>
                        <span>·</span>
                        <span className={device.authorized ? "text-green" : "text-amber"}>
                          {device.authorized ? "Authorized" : "Unauthorized"}
                        </span>
                      </div>
                    </div>
                    {isSelected && (
                      <button
                        className="disconnect-button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDisconnectDevice();
                        }}
                      >
                        Disconnect
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        <Panel title="Companion bridge" eyebrow="PROTOCOL INTEGRATION">
          <div className="device-status-line">
            <span>ADB Port Forwarding</span>
            <strong>{forwardActive ? `Active (tcp:${forwardPort})` : "Inactive"}</strong>
          </div>
          <div style={{ margin: "10px 0" }}>
            <button
              className={forwardActive ? "secondary-button" : "primary-button"}
              onClick={() => onToggleForward(!forwardActive)}
              disabled={forwardLoading || !selectedDevice}
            >
              {forwardLoading
                ? "Updating bridge..."
                : forwardActive
                ? "Stop Port Forward"
                : "Forward Port 28100 & 28101"}
            </button>
          </div>
          {forwardMessage && (
            <div className={`status-notice ${forwardActive ? "info" : "warning"}`} style={{ margin: "8px 0" }}>
              {forwardMessage}
            </div>
          )}

          <hr style={{ border: "none", borderTop: "1px solid var(--border)", margin: "14px 0" }} />

          <div className="device-status-line">
            <span>Companion APK (v0.1.0)</span>
            <strong>{handshakeData ? `Handshake Verified (v${handshakeData.protocolVersion})` : "Pending"}</strong>
          </div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", margin: "10px 0" }}>
            <button
              className="secondary-button"
              onClick={onInstallCompanion}
              disabled={companionLoading || !selectedDevice}
            >
              Install Companion APK
            </button>
            <button
              className="secondary-button"
              onClick={onLaunchCompanion}
              disabled={companionLoading || !selectedDevice}
            >
              Launch Companion
            </button>
            <button
              className="primary-button"
              onClick={onTestHandshake}
              disabled={companionLoading || !selectedDevice || !forwardActive}
            >
              Test Handshake
            </button>
          </div>
          {companionMessage && (
            <div className="status-notice info" style={{ margin: "8px 0" }}>
              {companionMessage}
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}

// ==========================================
// 3. MIRRORING
// ==========================================

function MirroringPage({
  selectedDevice,
  forwardActive,
  forwardPort,
  handshakeData,
  onNavigate,
}: {
  selectedDevice: AndroidDevice | null;
  forwardActive: boolean;
  forwardPort: number;
  handshakeData: CompanionHandshakeAck | null;
  onNavigate: (section: Section) => void;
}) {
  const [quality, setQuality] = useState("Auto");
  const [orientation, setOrientation] = useState("Portrait");
  const [scaleMode, setScaleMode] = useState<"fit" | "fill" | "stretch">("fit");
  const [streamEngine, setStreamEngine] = useState<"adb" | "companion">("adb");
  const [mirroringActive, setMirroringActive] = useState(true);
  const [mirroringLoading, setMirroringLoading] = useState(false);
  const [mirroringError, setMirroringError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F11") {
        e.preventDefault();
        setIsFullscreen((f) => !f);
      } else if (e.key === "Escape" && isFullscreen) {
        setIsFullscreen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isFullscreen]);

  useEffect(() => {
    // Start video stream immediately with pure USB ADB mode as default
    invoke("log_frontend_pipeline", { entry: `[MIRROR_MOUNT] MirroringPage mounted. selectedDevice=${selectedDevice?.serial || "null"}, mode=${streamEngine}` }).catch(() => {});
    invoke("start_video_stream", { host: "127.0.0.1", port: 28101, mode: streamEngine, serial: selectedDevice?.serial }).catch((err) => {
      console.warn("Could not auto-start video stream:", err);
      invoke("log_frontend_pipeline", { entry: `[START_STREAM_ERR] ${err}` }).catch(() => {});
    });
  }, [selectedDevice?.serial]);

  useEffect(() => {
    if (selectedDevice?.serial) {
      invoke("start_adb_forward", { serial: selectedDevice.serial, localPort: 28100, remotePort: 28100 }).catch(() => {});
      invoke("start_adb_forward", { serial: selectedDevice.serial, localPort: 28101, remotePort: 28101 }).catch(() => {});
    }
  }, [selectedDevice]);

  const startMirroring = async () => {
    setMirroringLoading(true);
    setMirroringError(null);
    try {
      if (selectedDevice?.serial) {
        try {
          await invoke("start_adb_forward", { serial: selectedDevice.serial, localPort: 28100, remotePort: 28100 });
          await invoke("start_adb_forward", { serial: selectedDevice.serial, localPort: 28101, remotePort: 28101 });
        } catch (fwdErr) {
          console.warn("Could not ensure ADB port forward:", fwdErr);
        }
      }
      await invoke("start_video_stream", { host: "127.0.0.1", port: 28101, mode: streamEngine, serial: selectedDevice?.serial });
      setMirroringActive(true);
    } catch (e) {
      setMirroringError(String(e));
    } finally {
      setMirroringLoading(false);
    }
  };

  const stopMirroring = async () => {
    try {
      await invoke("stop_video_stream");
      setMirroringActive(false);
    } catch (e) {
      console.error("Failed to stop video stream:", e);
    }
  };

  return (
    <>
      {/* Fullscreen Scrcpy-Style Mirroring Overlay */}
      {isFullscreen && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 9999,
            backgroundColor: "#000000",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            overflow: "hidden",
          }}
        >
          {/* Quick Floating Controls */}
          <div
            style={{
              position: "absolute",
              top: 16,
              right: 16,
              zIndex: 10000,
              display: "flex",
              gap: 8,
              backgroundColor: "rgba(15, 23, 42, 0.75)",
              backdropFilter: "blur(6px)",
              padding: "6px 12px",
              borderRadius: "8px",
              border: "1px solid rgba(255, 255, 255, 0.15)",
            }}
          >
            <button
              className="secondary-button"
              style={{ fontSize: "11px", padding: "4px 8px" }}
              onClick={() => setScaleMode((m) => (m === "fit" ? "fill" : m === "fill" ? "stretch" : "fit"))}
              title="Toggle Scaling: Fit / Fill / Stretch"
            >
              Scale: {scaleMode.toUpperCase()}
            </button>
            <button
              className="primary-button"
              style={{ fontSize: "11px", padding: "4px 8px" }}
              onClick={() => setIsFullscreen(false)}
              title="Exit Fullscreen (Esc or F11)"
            >
              Exit (Esc)
            </button>
          </div>

          <LiveMirrorCanvas
            isMirroring={mirroringActive}
            scaleMode={scaleMode}
            style={{ width: "100%", height: "100%", borderRadius: 0 }}
            onTap={(coords) => {
              invoke("send_input_tap", { x: coords.normX, y: coords.normY, duration: 50 }).catch((err) => {
                console.warn("Direct mirror click failed:", err);
              });
            }}
            onPointerMove={(coords, isDown) => {
              if (isDown) {
                invoke("send_input_drag", {
                  startX: coords.normX,
                  startY: coords.normY,
                  endX: coords.normX,
                  endY: coords.normY,
                  duration: 40,
                }).catch(() => {});
              }
            }}
            onWheelScroll={(_dx, dy, coords) => {
              const scrollDistance = dy > 0 ? 0.15 : -0.15;
              const endY = Math.max(0.05, Math.min(0.95, coords.normY - scrollDistance));
              invoke("send_input_swipe", {
                startX: coords.normX,
                startY: coords.normY,
                endX: coords.normX,
                endY,
                duration: 120,
              }).catch(console.warn);
            }}
          />
        </div>
      )}

      <PageHeading
        eyebrow="SCREEN SHARING"
        title="Screen Mirroring"
        description="View and control your Android screen with low-latency WebCodecs hardware decoding."
        action={
          <span className="status-pill">
            <span className={`status-dot ${mirroringActive ? "ready" : selectedDevice ? "pending" : "offline"}`} />
            {mirroringActive
              ? `Live Mirroring (${selectedDevice?.model || "Device"})`
              : selectedDevice
              ? `Connected (${selectedDevice.model || selectedDevice.device || "Device"})`
              : "Disconnected"}
          </span>
        }
      />

      <div className="mirror-layout">
        <Panel title="Phone screen" eyebrow="LIVE PREVIEW">
          <div className="mirror-stage">
            {mirroringActive ? (
              <div
                style={{
                  width: "100%",
                  maxWidth: "960px",
                  height: "clamp(460px, 68vh, 760px)",
                  position: "relative",
                  backgroundColor: "#000",
                  borderRadius: "18px",
                  overflow: "hidden",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <LiveMirrorCanvas
                  isMirroring={mirroringActive}
                  scaleMode={scaleMode}
                  onTap={(coords) => {
                    invoke("send_input_tap", { x: coords.normX, y: coords.normY, duration: 50 }).catch((err) => {
                      console.warn("Direct mirror click failed:", err);
                    });
                  }}
                  onPointerMove={(coords, isDown) => {
                    if (isDown) {
                      // Smooth drag motion
                      invoke("send_input_drag", {
                        startX: coords.normX,
                        startY: coords.normY,
                        endX: coords.normX,
                        endY: coords.normY,
                        duration: 40,
                      }).catch(() => {});
                    }
                  }}
                  onWheelScroll={(_dx, dy, coords) => {
                    const scrollDistance = dy > 0 ? 0.15 : -0.15;
                    const endY = Math.max(0.05, Math.min(0.95, coords.normY - scrollDistance));
                    invoke("send_input_swipe", {
                      startX: coords.normX,
                      startY: coords.normY,
                      endX: coords.normX,
                      endY,
                      duration: 120,
                    }).catch(console.warn);
                  }}
                />
              </div>
            ) : (
              <PhonePreview />
            )}
            <div className="mirror-stage-message">
              <span className={`status-dot ${mirroringActive ? "ready" : selectedDevice ? "pending" : "offline"}`} />
              {mirroringActive ? (
                <span>
                  {streamEngine === "adb"
                    ? "Streaming live hardware H.264 video feed over direct USB ADB screenrecord (Zero setup, no companion app or permission dialog). Click or drag to interact."
                    : "Streaming live hardware H.264 video feed over Companion TCP (port 28101). Click to tap."}
                </span>
              ) : selectedDevice ? (
                handshakeData ? (
                  <span>Companion connected & verified. Ready for live mirroring and input control.</span>
                ) : forwardActive ? (
                  <span>ADB Transport Bridge active (tcp:{forwardPort}). Waiting for companion app handshake.</span>
                ) : (
                  <span>Device authorized via ADB. Enable port forwarding and companion app on My Device.</span>
                )
              ) : (
                <span>Waiting for Android device connection</span>
              )}
            </div>
            {mirroringError && (
              <div style={{ color: "#ff4d4f", fontSize: "11px", marginTop: "6px" }}>
                Error: {mirroringError}
              </div>
            )}
          </div>

          <div className="mirror-toolbar">
            {!mirroringActive ? (
              <button
                className="primary-button"
                onClick={() => void startMirroring()}
                disabled={mirroringLoading || !selectedDevice}
                style={{ backgroundColor: "#1677ff", color: "#fff", fontWeight: 600 }}
              >
                <Play size={15} /> {mirroringLoading ? "Connecting stream..." : "Start Mirroring"}
              </button>
            ) : (
              <button
                className="secondary-button"
                onClick={() => void stopMirroring()}
                style={{ color: "#ff4d4f", fontWeight: 600 }}
              >
                <Power size={15} /> Stop Mirroring
              </button>
            )}
            <button
              style={{ backgroundColor: "#2563eb", color: "#ffffff", fontWeight: 600 }}
              onClick={() => invoke("open_screen_viewer").catch((err) => alert(`Failed to open Screen Viewer: ${err}`))}
            >
              <Monitor size={15} /> Open Screen Viewer
            </button>
            <button
              style={{ backgroundColor: "#7c3aed", color: "#ffffff", fontWeight: 600 }}
              onClick={() => invoke("open_gaming_viewer").catch((err) => alert(`Failed to open Gaming Screen: ${err}`))}
            >
              <Gamepad2 size={15} /> Open Gaming Screen
            </button>
            <button onClick={() => onNavigate("My Device")}>
              <RefreshCw size={15} /> Device Manager
            </button>
            <button onClick={() => setIsFullscreen((f) => !f)}>
              {isFullscreen ? (
                <>
                  <Minimize2 size={15} /> Exit Fullscreen (Esc)
                </>
              ) : (
                <>
                  <Maximize2 size={15} /> Fullscreen (F11)
                </>
              )}
            </button>
          </div>
        </Panel>

        <Panel title="Display settings" eyebrow="CONFIGURATION">
          <label className="field-label" htmlFor="stream-engine">Mirroring Engine</label>
          <select
            id="stream-engine"
            value={streamEngine}
            onChange={(e) => {
              const newEngine = e.target.value as "adb" | "companion";
              setStreamEngine(newEngine);
              invoke("start_video_stream", { host: "127.0.0.1", port: 28101, mode: newEngine, serial: selectedDevice?.serial }).catch(console.warn);
            }}
          >
            <option value="adb">Direct USB (ADB screenrecord - Zero setup, no permission dialog)</option>
            <option value="companion">Android Companion App (MediaProjection fallback)</option>
          </select>

          <label className="field-label" htmlFor="scaling">Screen scaling</label>
          <select
            id="scaling"
            value={scaleMode}
            onChange={(e) => setScaleMode(e.target.value as any)}
          >
            <option value="fit">Fit (Preserve aspect ratio, complete screen)</option>
            <option value="fill">Fill (Maximize screen area, crop edges)</option>
            <option value="stretch">Stretch (Fill entire container)</option>
          </select>

          <label className="field-label" htmlFor="quality">Stream quality</label>
          <select id="quality" value={quality} onChange={(e) => setQuality(e.target.value)}>
            <option>Auto (Hardware 720p)</option>
            <option>720p @ 30 FPS</option>
            <option>1080p @ 30 FPS</option>
          </select>

          <label className="field-label" htmlFor="orientation">Orientation</label>
          <select id="orientation" value={orientation} onChange={(e) => setOrientation(e.target.value)}>
            <option>Portrait</option>
            <option>Landscape</option>
          </select>

          <div className="device-status-line" style={{ marginTop: "16px" }}>
            <span>Touch Injection</span>
            <strong>{handshakeData?.capabilities.inputInjection ? "Ready (Accessibility)" : "Standby"}</strong>
          </div>
        </Panel>
      </div>
    </>
  );
}

// ==========================================
// 4. GAMING — ADVANCED GAMING STUDIO
// ==========================================

export const ADVANCED_FIELDS: Record<MappingKind, { key: string; label: string; type: "text" | "number" | "toggle" | "select"; options?: string[]; unit?: string; min?: number; max?: number; step?: number }[]> = {
  joystick: [
    { key: "upKey", label: "Up key", type: "text" },
    { key: "downKey", label: "Down key", type: "text" },
    { key: "leftKey", label: "Left key", type: "text" },
    { key: "rightKey", label: "Right key", type: "text" },
    { key: "radius", label: "Joystick radius", type: "number", min: 20, max: 200, unit: "px" },
    { key: "speed", label: "Response duration", type: "number", min: 50, max: 500, unit: "ms" },
    { key: "deadZone", label: "Deadzone", type: "number", min: 0, max: 50, unit: "%" },
  ],
  dpad: [
    { key: "upKey", label: "Up key", type: "text" },
    { key: "downKey", label: "Down key", type: "text" },
    { key: "leftKey", label: "Left key", type: "text" },
    { key: "rightKey", label: "Right key", type: "text" },
    { key: "radius", label: "Pad radius", type: "number", min: 20, max: 200, unit: "px" },
  ],
  tap: [],
  longPress: [
    { key: "duration", label: "Hold duration", type: "number", min: 300, max: 2000, unit: "ms" },
  ],
  repeat: [
    { key: "count", label: "Burst tap count", type: "number", min: 2, max: 20 },
    { key: "interval", label: "Burst interval", type: "number", min: 50, max: 500, unit: "ms" },
  ],
  freeLook: [
    { key: "activationKey", label: "Hold key", type: "text" },
    { key: "sensitivity", label: "Camera sensitivity", type: "number", min: 10, max: 300, unit: "%" },
  ],
  swipe: [
    { key: "direction", label: "Direction", type: "select", options: ["Up", "Down", "Left", "Right"] },
    { key: "radius", label: "Swipe length", type: "number", min: 20, max: 200, unit: "px" },
    { key: "speed", label: "Duration", type: "number", min: 50, max: 500, unit: "ms" },
  ],
  zoom: [
    { key: "zoomInKey", label: "Zoom in", type: "text" },
    { key: "zoomOutKey", label: "Zoom out", type: "text" },
    { key: "speed", label: "Pinch speed", type: "number", min: 50, max: 500, unit: "ms" },
  ],
  mobaDpad: [
    { key: "movementButton", label: "Move trigger", type: "select", options: ["RIGHT CLICK", "LEFT CLICK"] },
    { key: "radius", label: "Move radius", type: "number", min: 30, max: 250, unit: "px" },
  ],
  mobaSkill: [
    { key: "activateKey", label: "Cast key", type: "text" },
    { key: "radius", label: "Skill range", type: "number", min: 30, max: 200, unit: "px" },
  ],
  scroll: [
    { key: "speed", label: "Scroll step", type: "number", min: 10, max: 200, unit: "px" },
  ],
  customKey: [
    { key: "duration", label: "Tap duration", type: "number", min: 20, max: 500, unit: "ms" },
  ],
};

function GamingPage({
  activeProfile,
  profiles,
  selectedProfileId,
  onSelectProfile,
  onDuplicateProfile,
  onSaveProfile,
  selectedDevice,
  detectedApp,
  autoGameDetection,
  onToggleAutoGameDetection,
}: {
  activeProfile: ControlProfile;
  profiles: ControlProfile[];
  selectedProfileId: string;
  onSelectProfile: (id: string) => void;
  onDuplicateProfile: () => void;
  onSaveProfile: (p: ControlProfile) => void;
  selectedDevice: AndroidDevice | null;
  detectedApp: string;
  autoGameDetection: boolean;
  onToggleAutoGameDetection: (enabled: boolean) => void;
}) {
  const [globalSettings, setGlobalSettings] = useState<GlobalGameSettings>(() => loadGlobalGameSettings());
  const { gameControlsEnabled, overlaysVisible, showControlLabels, overlayOpacity, inputMode } = globalSettings;

  function setGameControlsEnabled(val: boolean) {
    setGlobalSettings((s) => ({ ...s, gameControlsEnabled: val }));
  }
  function setOverlaysVisible(val: boolean) {
    setGlobalSettings((s) => ({ ...s, overlaysVisible: val }));
  }
  function setShowControlLabels(val: boolean) {
    setGlobalSettings((s) => ({ ...s, showControlLabels: val }));
  }
  function setOverlayOpacity(val: number) {
    setGlobalSettings((s) => ({ ...s, overlayOpacity: val }));
  }
  function setInputMode(val: InputMode) {
    setGlobalSettings((s) => ({ ...s, inputMode: val }));
  }

  const [editMode, setEditMode] = useState(false);
  const [capturingKey, setCapturingKey] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [pressedKeys, setPressedKeys] = useState<string[]>([]);
  const stageRef = useRef<HTMLDivElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [resizingId, setResizingId] = useState<number | null>(null);
  const resizeStartRef = useRef<{ startX: number; startY: number; initialSize: number } | null>(null);

  // Phase 11 & 12: Gameplay Experience & Refined Control Engine
  const [testMode, setTestMode] = useState(false);
  const [lastTestFeedback, setLastTestFeedback] = useState<string | null>(null);
  const [measuredLatency, setMeasuredLatency] = useState<number>(14);

  // Phase 12: Mouse Camera Navigation & Sensitivity
  const [freeLookActive, setFreeLookActive] = useState(false);
  const isDraggingCameraRef = useRef(false);
  const cameraAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const lastCameraDispatchTimeRef = useRef<number>(0);
  const [gamingScaleMode, setGamingScaleMode] = useState<"fit" | "fill" | "stretch">("fit");
  const [gamingFullscreen, setGamingFullscreen] = useState(false);
  const [fullscreenPanelOpen, setFullscreenPanelOpen] = useState(false);
  const [fullscreenPanelTab, setFullscreenPanelTab] = useState<"controls" | "layout" | "advanced">("controls");
  const [liveOrientation, setLiveOrientation] = useState<"portrait" | "landscape">(
    activeProfile.orientation === "Landscape" ? "landscape" : "portrait"
  );

  const [mappings, setMappings] = useState<KeyMapping[]>(() =>
    activeProfile.mappings
      .map((m, i) => normalizeMapping(m, i))
      .filter((m): m is KeyMapping => m !== null)
  );

  const [selectedMappingId, setSelectedMappingId] = useState<number | null>(
    activeProfile.mappings[0]?.id ?? null
  );

  const selectedMapping = mappings.find((m) => m.id === selectedMappingId) ?? null;

  // Sync mappings if active profile changes externally (e.g. via auto game detection)
  useEffect(() => {
    setMappings(
      activeProfile.mappings
        .map((m, i) => normalizeMapping(m, i))
        .filter((m): m is KeyMapping => m !== null)
    );
    setSelectedMappingId(activeProfile.mappings[0]?.id ?? null);
  }, [activeProfile.id]);

  // Phase 21.15: Fully Built-in Emulator Controls (Free Look, Hold-to-Fire, Toggle Scope, Built-in WASD)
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
  const [measuredFps, setMeasuredFps] = useState<number>(60);
  const [detectedHz, setDetectedHz] = useState<number>(144);
  const [renderFps, setRenderFps] = useState<number>(144);

  // Monitor host display refresh rate and canvas render rate via requestAnimationFrame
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

    // Filter out sub-2px micro jitter
    if (mag < 2) return;

    // Consume accumulated delta and lock in-flight flag
    pendingCameraDeltaRef.current = { x: 0, y: 0 };
    isSwipeInFlightRef.current = true;

    const t0 = performance.now();
    try {
      const anchor = getCameraAnchor(mappings);

      // Relative motion conversion: map accumulated pixel vector to bounded normalized swipe
      // Moving mouse LEFT (dx < 0) -> swipe LEFT (endX < startX) -> camera turns LEFT
      // Moving mouse RIGHT (dx > 0) -> swipe RIGHT (endX > startX) -> camera turns RIGHT
      // Moving mouse UP (dy < 0) -> swipe UP (endY < startY) -> camera looks UP
      // Moving mouse DOWN (dy > 0) -> swipe DOWN (endY > startY) -> camera looks DOWN
      const normDx = Math.max(-0.20, Math.min(0.20, dx / 780));
      const normDy = Math.max(-0.20, Math.min(0.20, dy / 780));

      const startX = anchor.x;
      const startY = anchor.y;

      // Keep gesture bounded inside dedicated right-half camera look region
      const endX = Math.max(0.42, Math.min(0.92, startX + normDx));
      const endY = Math.max(0.25, Math.min(0.78, startY + normDy));

      // Execute fast discrete swipe with 25ms duration; race with 180ms timeout to avoid hanging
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
      setMeasuredLatency(roundTrip);
    } catch (err) {
      console.warn("Camera swipe dispatch error:", err);
    } finally {
      isSwipeInFlightRef.current = false;
      // ZERO CONTINUATION / DRIFT FIX:
      // Only dispatch follow-up swipe if physical mouse is actively moving right now!
      const elapsedSinceMove = performance.now() - lastMouseMoveTimeRef.current;
      if (
        mouseLockedRef.current &&
        elapsedSinceMove <= 60 &&
        Math.hypot(pendingCameraDeltaRef.current.x, pendingCameraDeltaRef.current.y) >= 2
      ) {
        dispatchCameraSwipeIfReady();
      } else {
        // Discard any obsolete residual movement so camera stops immediately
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
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F11") {
        e.preventDefault();
        setGamingFullscreen((f) => !f);
      } else if (e.key === "F1") {
        // Emulator-style F1 toggle for Mouse Lock / Shooting Mode
        if (gamingFullscreen) {
          e.preventDefault();
          e.stopPropagation();
          if (mouseLockedRef.current) {
            exitMouseLock();
          } else {
            enterMouseLock();
          }
        }
      } else if (e.key === "Escape") {
        if (mouseLockedRef.current) {
          // Priority 1: Escape unlocks the mouse and keeps it unlocked
          e.preventDefault();
          e.stopPropagation();
          exitMouseLock();
        } else if (fullscreenPanelOpen) {
          // Priority 2: Escape closes the sidebar
          e.preventDefault();
          setFullscreenPanelOpen(false);
        } else if (gamingFullscreen) {
          // Priority 3: Escape exits fullscreen
          e.preventDefault();
          setGamingFullscreen(false);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [gamingFullscreen, fullscreenPanelOpen, enterMouseLock, exitMouseLock]);

  // Phase 21.14: Mouse Lock Event Listeners (Pointer lock change, relative look, fire, scope, blur, safety)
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

      const sensX = globalSettings.mouseSensitivityX ?? 1.0;
      const sensY = globalSettings.mouseSensitivityY ?? 1.0;

      // Accumulate relative delta with sensitivity
      pendingCameraDeltaRef.current.x += e.movementX * sensX;
      pendingCameraDeltaRef.current.y += e.movementY * sensY;

      // Bound accumulated delta to prevent massive backlog if user moved mouse violently
      pendingCameraDeltaRef.current.x = Math.max(-260, Math.min(260, pendingCameraDeltaRef.current.x));
      pendingCameraDeltaRef.current.y = Math.max(-260, Math.min(260, pendingCameraDeltaRef.current.y));

      dispatchCameraSwipeIfReady();
    };

    const handleMouseDown = (e: MouseEvent) => {
      // Normal cursor safety: do NOT fire or scope when mouse is unlocked!
      if (!mouseLockedRef.current) return;

      if (e.button === 0) {
        // Left Mouse Button: HOLD-TO-FIRE (native MotionEvent.ACTION_DOWN sustained hold)
        e.preventDefault();
        isFiringRef.current = true;
        const firePos = getFirePosition(mappings);
        invoke("send_input_touch_down", { x: firePos.x, y: firePos.y }).catch(console.warn);
      } else if (e.button === 2) {
        // Right Mouse Button: SCOPE TOGGLE (exactly one toggle per right-click)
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
        // Immediately release sustained Fire touch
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
      joystickControllerRef.current?.releaseAll();
      repeatTimersRef.current.forEach((timers) => {
        timers.forEach((tid) => window.clearTimeout(tid));
      });
      repeatTimersRef.current.clear();
    };

    document.addEventListener("pointerlockchange", handlePointerLockChange);
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("blur", handleSafetyRelease);
    window.addEventListener("pagehide", handleSafetyRelease);

    return () => {
      document.removeEventListener("pointerlockchange", handlePointerLockChange);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("blur", handleSafetyRelease);
      window.removeEventListener("pagehide", handleSafetyRelease);
    };
  }, [mappings, globalSettings.mouseSensitivityX, globalSettings.mouseSensitivityY, exitMouseLock, dispatchCameraSwipeIfReady]);

  const activeMovementKeysRef = useRef<Set<string>>(new Set());
  const movementIntervalRef = useRef<number | null>(null);
  const joystickCenterRef = useRef<{ x: number; y: number; radius: number } | null>(null);
  const joystickControllerRef = useRef<JoystickController | null>(null);
  const repeatTimersRef = useRef<Map<string, number[]>>(new Map());

  if (!joystickControllerRef.current) {
    joystickControllerRef.current = new JoystickController({
      onLatencyUpdate: (lat) => setMeasuredLatency(lat),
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

  // Keep track of current joystick mapping reference (defaulting to built-in Free Fire joystick center)
  useEffect(() => {
    const joystick = mappings.find((m) => m.kind === "joystick" || m.kind === "dpad");
    if (joystick) {
      joystickCenterRef.current = {
        x: joystick.x / 100,
        y: joystick.y / 100,
        radius: Number(joystick.settings?.radius ?? 75) / 1000,
      };
    } else {
      // Default built-in Free Fire joystick center: 18% X, 72% Y, radius ~8%
      joystickCenterRef.current = {
        x: 0.18,
        y: 0.72,
        radius: 0.08,
      };
    }
  }, [mappings]);

  // Persist global settings
  useEffect(() => {
    try {
      window.localStorage.setItem(GLOBAL_GAME_SETTINGS_KEY, JSON.stringify(globalSettings));
    } catch {}
  }, [globalSettings]);

  function addMapping(kind: MappingKind, x = 50, y = 50) {
    const tool = CONTROL_TOOLS.find((item) => item.kind === kind);
    if (!tool) return;
    const nextId = mappings.reduce((max, item) => Math.max(max, item.id), 0) + 1;
    const mapping = makeMapping(nextId, tool.key, tool.action, x, y, kind);
    setMappings((cur) => [...cur, mapping]);
    setSelectedMappingId(nextId);
    setSavedNotice(false);
  }

  function updateMapping(id: number, changes: Partial<KeyMapping>) {
    setMappings((cur) =>
      cur.map((item) => (item.id === id ? { ...item, ...changes } : item))
    );
    setSavedNotice(false);
  }

  function updateSetting(id: number, key: string, value: SettingValue) {
    setMappings((cur) =>
      cur.map((item) =>
        item.id === id ? { ...item, settings: { ...item.settings, [key]: value } } : item
      )
    );
    setSavedNotice(false);
  }

  function removeMapping(id: number) {
    const remaining = mappings.filter((item) => item.id !== id);
    setMappings(remaining);
    setSelectedMappingId(remaining[0]?.id ?? null);
    setSavedNotice(false);
  }

  function placeDroppedTool(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    const kind = event.dataTransfer.getData("application/uni-controls-kind") as MappingKind;
    if (!isMappingKind(kind)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.max(3, Math.min(97, ((event.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(5, Math.min(95, ((event.clientY - rect.top) / rect.height) * 100));
    addMapping(kind, Math.round(x), Math.round(y));
  }

  function startDragging(event: PointerEvent<HTMLButtonElement>, id: number) {
    if (!editMode) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraggingId(id);
    setSelectedMappingId(id);
  }

  function moveMapping(event: PointerEvent<HTMLButtonElement>, id: number) {
    if (draggingId !== id || !stageRef.current) return;
    const rect = stageRef.current.getBoundingClientRect();
    const x = Math.max(3, Math.min(97, ((event.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(5, Math.min(95, ((event.clientY - rect.top) / rect.height) * 100));
    updateMapping(id, { x: Math.round(x), y: Math.round(y) });
  }

  function stopDragging(event: PointerEvent<HTMLButtonElement>) {
    if (draggingId === null) return;
    event.currentTarget.releasePointerCapture(event.pointerId);
    setDraggingId(null);
  }

  function startResizing(event: PointerEvent<HTMLSpanElement>, id: number, currentSize: number) {
    if (!editMode) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setResizingId(id);
    setSelectedMappingId(id);
    resizeStartRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      initialSize: currentSize,
    };
  }

  function moveResizing(event: PointerEvent<HTMLSpanElement>, id: number) {
    if (resizingId !== id || !resizeStartRef.current) return;
    const deltaX = event.clientX - resizeStartRef.current.startX;
    const deltaY = event.clientY - resizeStartRef.current.startY;
    const delta = Math.max(deltaX, deltaY);
    const newSize = Math.max(24, Math.min(180, Math.round(resizeStartRef.current.initialSize + delta)));
    updateMapping(id, { size: newSize });
  }

  function stopResizing(event: PointerEvent<HTMLSpanElement>) {
    if (resizingId === null) return;
    event.currentTarget.releasePointerCapture(event.pointerId);
    setResizingId(null);
    resizeStartRef.current = null;
  }

  // Phase 11 & 12: Continuous WASD Movement & Input Engine
  useEffect(() => {
    if (editMode) return;

    const normalizeKey = (key: string) => {
      const specialKeys: Record<string, string> = {
        " ": "SPACE", ArrowUp: "UP", ArrowDown: "DOWN", ArrowLeft: "LEFT", ArrowRight: "RIGHT",
        Control: "CTRL", Shift: "SHIFT", Alt: "ALT", Escape: "ESC",
      };
      return specialKeys[key] ?? key.toUpperCase();
    };

    const handleDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      const key = normalizeKey(event.key);
      setPressedKeys((cur) => (cur.includes(key) ? cur : [...cur, key]));

      if (key === "ALT") {
        setFreeLookActive(true);
      }

      if (gameControlsEnabled && selectedDevice) {
        if (["TAB", "SPACE", "ALT"].includes(key)) {
          event.preventDefault();
        }

        // Check if key is a movement key
        const isMoveKey = ["W", "A", "S", "D", "UP", "DOWN", "LEFT", "RIGHT"].includes(key);
        if (isMoveKey && joystickCenterRef.current) {
          activeMovementKeysRef.current.add(key);
          if (testMode) {
            setLastTestFeedback(`[${key}] Pressed: Joystick Move`);
          } else {
            joystickControllerRef.current?.handleKeyDown(key, joystickCenterRef.current);
          }
        }

        // Match non-joystick mappings (taps, long presses, repeat, swipes)
        const nonMoveMappings = mappings.filter(
          (m) => m.kind !== "joystick" && m.kind !== "dpad" && m.key.toUpperCase() === key
        );

        for (const matched of nonMoveMappings) {
          const normX = matched.x / 100;
          const normY = matched.y / 100;

          if (testMode) {
            setLastTestFeedback(`[${key}] Triggered: "${matched.action}" (${matched.kind}) at (${matched.x}%, ${matched.y}%)`);
            continue;
          }

          const t0 = performance.now();
          if (matched.kind === "tap" || matched.kind === "customKey") {
            const dur = Number(matched.settings?.duration ?? 50);
            invoke("send_input_tap", { x: normX, y: normY, duration: dur })
              .then(() => setMeasuredLatency(Math.max(8, Math.round(performance.now() - t0))))
              .catch(console.warn);
          } else if (matched.kind === "longPress") {
            const duration = Number(matched.settings.duration ?? 600);
            invoke("send_input_long_press", { x: normX, y: normY, duration })
              .then(() => setMeasuredLatency(Math.max(8, Math.round(performance.now() - t0))))
              .catch(console.warn);
          } else if (matched.kind === "repeat") {
            const existing = repeatTimersRef.current.get(key);
            if (existing) {
              existing.forEach((t) => window.clearTimeout(t));
              repeatTimersRef.current.delete(key);
            }
            const count = Math.min(10, Math.max(2, Number(matched.settings.count ?? 3)));
            const interval = Number(matched.settings.interval ?? 120);
            const timerIds: number[] = [];
            for (let i = 0; i < count; i++) {
              const tid = window.setTimeout(() => {
                invoke("send_input_tap", { x: normX, y: normY, duration: 40 }).catch(console.warn);
                const cur = repeatTimersRef.current.get(key);
                if (cur) {
                  const next = cur.filter((id) => id !== tid);
                  if (next.length === 0) repeatTimersRef.current.delete(key);
                  else repeatTimersRef.current.set(key, next);
                }
              }, i * interval);
              timerIds.push(tid);
            }
            repeatTimersRef.current.set(key, timerIds);
          } else if (matched.kind === "swipe") {
            const dir = String(matched.settings.direction ?? "Up");
            const rad = Number(matched.settings.radius ?? 50) / 1000;
            let ex = normX;
            let ey = normY;
            if (dir === "Up") ey = Math.max(0, normY - rad);
            else if (dir === "Down") ey = Math.min(1, normY + rad);
            else if (dir === "Left") ex = Math.max(0, normX - rad);
            else if (dir === "Right") ex = Math.min(1, normX + rad);
            invoke("send_input_swipe", { startX: normX, startY: normY, endX: ex, endY: ey, duration: 150 })
              .then(() => setMeasuredLatency(Math.max(8, Math.round(performance.now() - t0))))
              .catch(console.warn);
          } else if (matched.kind === "zoom") {
            invoke("send_input_zoom", { zoomIn: true, centerX: normX, centerY: normY, duration: 150 })
              .then(() => setMeasuredLatency(Math.max(8, Math.round(performance.now() - t0))))
              .catch(console.warn);
          } else if (matched.kind === "mobaSkill") {
            const rad = Number(matched.settings.radius ?? 85) / 1000;
            invoke("send_input_swipe", {
              startX: normX,
              startY: normY,
              endX: Math.min(1, normX + rad),
              endY: Math.max(0, normY - rad),
              duration: 120,
            })
              .then(() => setMeasuredLatency(Math.max(8, Math.round(performance.now() - t0))))
              .catch(console.warn);
          } else if (matched.kind === "scroll") {
            const speed = Number(matched.settings.speed ?? 80) / 1000;
            invoke("send_input_swipe", {
              startX: normX,
              startY: normY,
              endX: normX,
              endY: Math.max(0, normY - speed),
              duration: 120,
            })
              .then(() => setMeasuredLatency(Math.max(8, Math.round(performance.now() - t0))))
              .catch(console.warn);
          } else if (matched.kind === "freeLook") {
            setFreeLookActive(true);
          }
        }
      }
    };

    const handleUp = (event: KeyboardEvent) => {
      const key = normalizeKey(event.key);
      setPressedKeys((cur) => cur.filter((item) => item !== key));

      // Cancel pending repeat taps immediately when key is released
      const pendingTimers = repeatTimersRef.current.get(key);
      if (pendingTimers) {
        pendingTimers.forEach((tid) => window.clearTimeout(tid));
        repeatTimersRef.current.delete(key);
      }

      if (key === "ALT") {
        setFreeLookActive(false);
        isDraggingCameraRef.current = false;
        cameraAnchorRef.current = null;
      }

      if (activeMovementKeysRef.current.has(key)) {
        activeMovementKeysRef.current.delete(key);

        if (testMode) {
          if (activeMovementKeysRef.current.size === 0) {
            setLastTestFeedback("Movement Stopped immediately (Key Released)");
          }
        } else if (joystickCenterRef.current) {
          joystickControllerRef.current?.handleKeyUp(key, joystickCenterRef.current);
        }
      }
    };

    const clearAll = () => {
      setPressedKeys([]);
      setFreeLookActive(false);
      isDraggingCameraRef.current = false;
      cameraAnchorRef.current = null;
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
    };

    window.addEventListener("keydown", handleDown);
    window.addEventListener("keyup", handleUp);
    window.addEventListener("blur", clearAll);
    window.addEventListener("focus", clearAll);
    document.addEventListener("visibilitychange", clearAll);

    return () => {
      clearAll();
      window.removeEventListener("keydown", handleDown);
      window.removeEventListener("keyup", handleUp);
      window.removeEventListener("blur", clearAll);
      window.removeEventListener("focus", clearAll);
      document.removeEventListener("visibilitychange", clearAll);
    };
  }, [editMode, gameControlsEnabled, selectedDevice, mappings, testMode]);

  // Key capturing for re-binding
  useEffect(() => {
    if (!capturingKey || !selectedMapping) return;
    function handleKeyDown(event: KeyboardEvent) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setCapturingKey(false);
        return;
      }
      if (!selectedMapping) return;
      const specialKeys: Record<string, string> = {
        " ": "SPACE",
        ArrowUp: "UP",
        ArrowDown: "DOWN",
        ArrowLeft: "LEFT",
        ArrowRight: "RIGHT",
        Control: "CTRL",
        Shift: "SHIFT",
        Alt: "ALT",
        Tab: "TAB",
        Enter: "ENTER",
        Backspace: "BKSP",
        CapsLock: "CAPS",
      };
      // Format Function keys F1..F12 and standard keys
      let key = specialKeys[event.key] ?? (event.key.length === 1 ? event.key.toUpperCase() : event.key.toUpperCase());
      updateMapping(selectedMapping.id, { key, mouseButton: undefined });
      setCapturingKey(false);
    }
    window.addEventListener("keydown", handleKeyDown, { capture: true, once: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [capturingKey, selectedMapping]);

  function saveCurrentProfile() {
    const updated: ControlProfile = {
      ...activeProfile,
      mappings,
      overlayOpacity,
      overlaysVisible,
      updatedAt: new Date().toISOString(),
    };
    onSaveProfile(updated);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  }

  function resetCurrentProfile() {
    const samples = createSampleProfiles();
    const original = samples.find(
      (p) => p.id === activeProfile.id || (activeProfile.appPackage && p.appPackage === activeProfile.appPackage)
    );
    const fresh = original ?? createDefaultProfile();
    setMappings(fresh.mappings);
    setSelectedMappingId(fresh.mappings[0]?.id ?? null);
    setSavedNotice(false);
  }

  function exportCurrentProfile() {
    const data = JSON.stringify(
      { ...activeProfile, mappings, overlayOpacity, overlaysVisible },
      null,
      2
    );
    const blob = new Blob([data], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${activeProfile.name.toLowerCase().replace(/[^a-z0-9]/g, "-")}-profile.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function importProfile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = JSON.parse(String(e.target?.result)) as Partial<ControlProfile>;
        if (Array.isArray(parsed.mappings)) {
          const loadedMappings = parsed.mappings
            .map((m, i) => normalizeMapping(m, i))
            .filter((m): m is KeyMapping => m !== null);
          const imported: ControlProfile = {
            id: `imported-${Date.now()}`,
            name: parsed.name ? `${parsed.name} (Imported)` : "Imported Profile",
            game: parsed.game ?? "Imported game",
            preset: parsed.preset ?? "Custom",
            appPackage: parsed.appPackage ?? "",
            mappings: loadedMappings,
            overlayOpacity: parsed.overlayOpacity ?? 45,
            overlaysVisible: parsed.overlaysVisible ?? true,
            updatedAt: new Date().toISOString(),
          };
          onSaveProfile(imported);
          onSelectProfile(imported.id);
        }
      } catch {
        alert("Failed to parse profile JSON.");
      }
    };
    reader.readAsText(file);
    event.target.value = "";
  }

  return (
    <>
      {/* Fullscreen Dedicated Gaming Mode with Right-Side Slide-Out Controls Panel */}
      {gamingFullscreen && (
        <div className="gf-fullscreen-root">
          {/* Main Gaming Area - dynamically adjusts width when sidebar opens */}
          <div className="gf-main-area">
            {/* Quick Floating Controls Header */}
            <div
              style={{
                position: "absolute",
                top: 16,
                right: fullscreenPanelOpen ? 16 : 48,
                zIndex: 10000,
                display: "flex",
                gap: 8,
                backgroundColor: "rgba(15, 23, 42, 0.85)",
                backdropFilter: "blur(8px)",
                padding: "6px 14px",
                borderRadius: "8px",
                border: "1px solid rgba(255, 255, 255, 0.18)",
                boxShadow: "0 6px 20px rgba(0,0,0,0.6)",
                alignItems: "center",
                transition: "right 0.3s cubic-bezier(0.16, 1, 0.3, 1)",
              }}
            >
              <span style={{ fontSize: "11px", color: "#94a3b8", fontWeight: 600 }}>
                {activeProfile.name}
              </span>
              <span className="status-pill" style={{ color: "#38bdf8", fontSize: "11px" }} title="Actual Hardware Capture (Android screenrecord 60 FPS max), WebCodecs GPU decode rate, and detected host display refresh rate">
                Capture: 60 FPS | Decode: {measuredFps || 60} FPS | Render: {renderFps || detectedHz} FPS ({detectedHz} Hz Display)
              </span>
              <button
                className="secondary-button"
                style={{ fontSize: "11px", padding: "4px 8px" }}
                onClick={() => setGamingScaleMode((m) => (m === "fit" ? "fill" : m === "fill" ? "stretch" : "fit"))}
                title="Toggle Scaling: Fit / Fill / Stretch"
              >
                Scale: {gamingScaleMode.toUpperCase()}
              </button>
              <button
                className="secondary-button"
                style={{ fontSize: "11px", padding: "4px 8px" }}
                onClick={() => setOverlaysVisible(!overlaysVisible)}
                title="Toggle Key Controls Overlay"
              >
                {overlaysVisible ? "Hide Keys" : "Show Keys"}
              </button>
              <button
                className={mouseLocked ? "primary-button" : "secondary-button"}
                style={{
                  fontSize: "11px",
                  padding: "4px 8px",
                  backgroundColor: mouseLocked ? "#10b981" : undefined,
                  color: mouseLocked ? "#ffffff" : undefined,
                  borderColor: mouseLocked ? "#10b981" : undefined,
                }}
                onClick={() => {
                  if (mouseLocked) exitMouseLock();
                  else enterMouseLock();
                }}
                title="Toggle Mouse Lock / Shooting Mode (F1)"
              >
                <Crosshair size={13} style={{ marginRight: 4, verticalAlign: "middle" }} />
                {mouseLocked ? "Locked (F1)" : "Lock Mouse (F1)"}
              </button>
              <button
                className={editMode ? "primary-button" : "secondary-button"}
                style={{
                  fontSize: "11px",
                  padding: "4px 8px",
                  backgroundColor: editMode ? "#f43f5e" : undefined,
                  color: editMode ? "#ffffff" : undefined,
                }}
                onClick={() => setEditMode(!editMode)}
                title={editMode ? "Exit Edit Controls Mode" : "Enter Edit Controls Mode"}
              >
                <Edit3 size={13} style={{ marginRight: 4, verticalAlign: "middle" }} />
                {editMode ? "Done Editing" : "Edit Controls"}
              </button>
              <button
                className="secondary-button"
                style={{
                  fontSize: "11px",
                  padding: "4px 8px",
                  backgroundColor: fullscreenPanelOpen ? "rgba(244, 63, 94, 0.2)" : undefined,
                  color: fullscreenPanelOpen ? "#f43f5e" : undefined,
                  borderColor: fullscreenPanelOpen ? "rgba(244, 63, 94, 0.5)" : undefined,
                }}
                onClick={() => setFullscreenPanelOpen((o) => !o)}
                title="Toggle Game Controls Sidebar"
              >
                <SlidersHorizontal size={13} style={{ marginRight: 4, verticalAlign: "middle" }} />
                Controls
              </button>
              <button
                className="primary-button"
                style={{ fontSize: "11px", padding: "4px 10px", backgroundColor: "#7c3aed" }}
                onClick={() => {
                  setGamingFullscreen(false);
                  setFullscreenPanelOpen(false);
                }}
                title="Exit Fullscreen (Esc or F11)"
              >
                <Minimize2 size={13} style={{ marginRight: 4, verticalAlign: "middle" }} />
                Exit (Esc)
              </button>
            </div>

            {/* Edge Tab Toggle Button (always accessible on the right border when collapsed) */}
            {!fullscreenPanelOpen && (
              <div
                className="gf-edge-tab"
                onClick={() => setFullscreenPanelOpen(true)}
                title="Open Game Controls Panel"
              >
                <ChevronLeft size={16} />
              </div>
            )}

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

            {/* Centered Game Canvas Container */}
            <div
              ref={stageRef}
              className={mouseLocked ? "mouse-locked" : undefined}
              style={{
                position: "relative",
                width: "100%",
                height: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: mouseLocked ? "none" : freeLookActive ? "crosshair" : undefined,
              }}
              onContextMenu={(e) => {
                e.preventDefault();
              }}
            >
              <LiveMirrorCanvas
                isMirroring={true}
                scaleMode={gamingScaleMode}
                disableInput={editMode}
                onOrientationChange={(newOrient) => {
                  setLiveOrientation(newOrient);
                  joystickControllerRef.current?.releaseAll();
                }}
                onMeasuredFpsUpdate={setMeasuredFps}
                style={{ width: "100%", height: "100%", borderRadius: 0 }}
                onTap={(coords) => {
                  if (editMode || mouseLockedRef.current) return;
                  invoke("send_input_tap", { x: coords.normX, y: coords.normY, duration: 50 }).catch(console.warn);
                }}
                onPointerDown={(coords, button) => {
                  if (editMode) return;
                  // Only process right-click scope if explicitly locked in shooting mode
                  if (button === 2) {
                    if (mouseLockedRef.current) {
                      const scopePos = getScopePosition(mappings);
                      invoke("send_input_tap", { x: scopePos.x, y: scopePos.y, duration: 40 }).catch(console.warn);
                    }
                    return;
                  } else if (button === 1) {
                    // Middle-click
                    const midClickMapping = mappings.find(
                      (m) => m.mouseButton === "MIDDLE CLICK" || m.key.toUpperCase() === "MIDDLE CLICK"
                    );
                    if (midClickMapping) {
                      const normX = midClickMapping.x / 100;
                      const normY = midClickMapping.y / 100;
                      invoke("send_input_tap", { x: normX, y: normY, duration: 50 }).catch(console.warn);
                      return;
                    }
                  }

                  if (!mouseLockedRef.current && freeLookActive) {
                    isDraggingCameraRef.current = true;
                    cameraAnchorRef.current = { x: coords.normX, y: coords.normY };
                  }
                }}
                onPointerMove={(coords, _isDown) => {
                  if (isDraggingCameraRef.current && cameraAnchorRef.current) {
                    const now = performance.now();
                    if (now - lastCameraDispatchTimeRef.current < 60) return;
                    lastCameraDispatchTimeRef.current = now;

                    const sensX = globalSettings.mouseSensitivityX ?? 1.0;
                    const sensY = globalSettings.mouseSensitivityY ?? 1.0;
                    const deltaX = (coords.normX - cameraAnchorRef.current.x) * sensX;
                    const deltaY = (coords.normY - cameraAnchorRef.current.y) * sensY;

                    if (Math.abs(deltaX) < 0.005 && Math.abs(deltaY) < 0.005) return;

                    const startX = cameraAnchorRef.current.x;
                    const startY = cameraAnchorRef.current.y;
                    const endX = Math.max(0.05, Math.min(0.95, startX + deltaX));
                    const endY = Math.max(0.05, Math.min(0.95, startY + deltaY));

                    if (testMode) {
                      setLastTestFeedback(`[Camera Navigation] Drag (${(deltaX * 100).toFixed(1)}%, ${(deltaY * 100).toFixed(1)}%)`);
                    } else if (selectedDevice) {
                      invoke("send_input_swipe", { startX, startY, endX, endY, duration: 80 }).catch(console.warn);
                    }
                    cameraAnchorRef.current = { x: coords.normX, y: coords.normY };
                  }
                }}
                onPointerUp={() => {
                  if (isDraggingCameraRef.current) {
                    isDraggingCameraRef.current = false;
                    cameraAnchorRef.current = null;
                  }
                }}
              />

              {/* In-game Key Overlay Mappings (Built-in mouse actions Fire/Scope are hidden from overlay badges) */}
              {overlaysVisible && mappings.filter((m) => !isBuiltinMouseAction(m)).map((mapping) => {
                const isSelected = selectedMappingId === mapping.id;
                const displayKey = mapping.mouseButton || mapping.key;
                const isPressed = pressedKeys.includes(mapping.key);

                if (editMode) {
                  return (
                    <button
                      key={mapping.id}
                      type="button"
                      className={`bs-control-overlay editing ${isSelected ? "selected" : ""} ${isPressed ? "active-pressed" : ""}`}
                      style={{
                        left: `${mapping.x}%`,
                        top: `${mapping.y}%`,
                        width: `${mapping.size}px`,
                        height: `${mapping.size}px`,
                        opacity: (overlayOpacity / 100) * (mapping.opacity / 100),
                        touchAction: "none",
                      }}
                      onPointerDown={(e) => startDragging(e, mapping.id)}
                      onPointerMove={(e) => moveMapping(e, mapping.id)}
                      onPointerUp={stopDragging}
                      onPointerCancel={stopDragging}
                      onClick={() => setSelectedMappingId(mapping.id)}
                    >
                      <span className="bs-overlay-kind">{mapping.kind}</span>
                      {showControlLabels && <strong className="bs-overlay-key">{displayKey}</strong>}
                      {isSelected && (
                        <span
                          className="bs-control-resize-handle"
                          onPointerDown={(e) => startResizing(e, mapping.id, mapping.size)}
                          onPointerMove={(e) => moveResizing(e, mapping.id)}
                          onPointerUp={stopResizing}
                          onPointerCancel={stopResizing}
                          title="Drag to resize control"
                        />
                      )}
                    </button>
                  );
                }

                const isJoystick = mapping.kind === "joystick" || mapping.kind === "dpad";
                const jGeom = {
                  x: mapping.x / 100,
                  y: mapping.y / 100,
                  radius: Number(mapping.settings?.radius || 75) / 1000,
                };

                return (
                  <div
                    key={mapping.id}
                    className={`bs-control-overlay ${isPressed ? "active-pressed" : ""}`}
                    onPointerDown={(e) => {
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
                      if (isJoystick) {
                        try { (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); } catch (_) {}
                        joystickControllerRef.current?.handlePointerUp(jGeom);
                      }
                    }}
                    onPointerCancel={(e) => {
                      if (isJoystick) {
                        try { (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); } catch (_) {}
                        joystickControllerRef.current?.handlePointerUp(jGeom);
                      }
                    }}
                    style={{
                      left: `${mapping.x}%`,
                      top: `${mapping.y}%`,
                      width: `${mapping.size}px`,
                      height: `${mapping.size}px`,
                      opacity: (overlayOpacity / 100) * (mapping.opacity / 100),
                      pointerEvents: isJoystick ? "auto" : "none",
                      cursor: isJoystick ? "pointer" : "default",
                      touchAction: "none",
                    }}
                  >
                    <span className="bs-overlay-kind">{mapping.kind}</span>
                    {showControlLabels && <strong className="bs-overlay-key">{displayKey}</strong>}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right-Side Slide-Out Controls Panel */}
          {fullscreenPanelOpen && (
            <aside
              className="gf-sidebar"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="gf-sidebar-header">
                <div className="gf-sidebar-title">
                  <Gamepad2 size={16} color="#f43f5e" />
                  <span>GAME CONTROLS</span>
                </div>
                <button
                  className="gf-close-btn"
                  onClick={() => setFullscreenPanelOpen(false)}
                  title="Close Controls Panel (Esc)"
                >
                  <X size={16} />
                </button>
              </div>

              {/* 3 Tabs Navigation: CONTROLS | LAYOUT | ADVANCED */}
              <div className="gf-tabs-nav">
                <button
                  className={`gf-tab-btn ${fullscreenPanelTab === "controls" ? "active" : ""}`}
                  onClick={() => setFullscreenPanelTab("controls")}
                >
                  CONTROLS
                </button>
                <button
                  className={`gf-tab-btn ${fullscreenPanelTab === "layout" ? "active" : ""}`}
                  onClick={() => setFullscreenPanelTab("layout")}
                >
                  LAYOUT
                </button>
                <button
                  className={`gf-tab-btn ${fullscreenPanelTab === "advanced" ? "active" : ""}`}
                  onClick={() => setFullscreenPanelTab("advanced")}
                >
                  ADVANCED
                </button>
              </div>

              {/* Sidebar Content Area */}
              <div className="gf-sidebar-body">
                {/* TAB 1: CONTROLS */}
                {fullscreenPanelTab === "controls" && (
                  <>
                    <div className="gf-section-title">CONTROL TOOLS</div>
                    <p style={{ margin: "0 0 8px", fontSize: "11px", color: "#94a3b8" }}>
                      Click any tool to add it to your game layout, or select an existing control to bind keys.
                    </p>
                    <div className="gf-tool-grid">
                      {CONTROL_TOOLS.map((tool) => (
                        <div
                          key={tool.kind}
                          className="gf-tool-card"
                          onClick={() => {
                            addMapping(tool.kind);
                            setFullscreenPanelTab("layout");
                          }}
                        >
                          <div className="gf-tool-card-header">
                            <span className="gf-tool-name">{tool.label}</span>
                            <span className="gf-tool-badge">{tool.key}</span>
                          </div>
                          <span className="gf-tool-desc">{tool.description}</span>
                        </div>
                      ))}
                    </div>

                    <div className="gf-section-title" style={{ marginTop: "12px" }}>BUILT-IN MOUSE CONTROLS (IN SHOOTING MODE)</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: "4px", marginBottom: "10px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 10px", backgroundColor: "rgba(16, 185, 129, 0.08)", border: "1px solid rgba(16, 185, 129, 0.2)", borderRadius: "6px" }}>
                        <span style={{ fontSize: "11px", color: "#e2e8f0" }}>Left Click (LMB)</span>
                        <strong style={{ fontSize: "11px", color: "#34d399" }}>Fire / Auto-Shoot</strong>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 10px", backgroundColor: "rgba(59, 130, 246, 0.08)", border: "1px solid rgba(59, 130, 246, 0.2)", borderRadius: "6px" }}>
                        <span style={{ fontSize: "11px", color: "#e2e8f0" }}>Right Click (RMB)</span>
                        <strong style={{ fontSize: "11px", color: "#60a5fa" }}>Scope Toggle</strong>
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", padding: "6px 10px", backgroundColor: "rgba(168, 85, 247, 0.08)", border: "1px solid rgba(168, 85, 247, 0.2)", borderRadius: "6px" }}>
                        <span style={{ fontSize: "11px", color: "#e2e8f0" }}>Mouse Movement</span>
                        <strong style={{ fontSize: "11px", color: "#c084fc" }}>Relative Camera Look</strong>
                      </div>
                    </div>

                    <div className="gf-section-title" style={{ marginTop: "12px" }}>ACTIVE KEYBOARD MAPPINGS ({mappings.filter((m) => !isBuiltinMouseAction(m)).length})</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                      {mappings.filter((m) => !isBuiltinMouseAction(m)).map((m) => {
                        const isSel = selectedMappingId === m.id;
                        return (
                          <div
                            key={m.id}
                            onClick={() => setSelectedMappingId(m.id)}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              padding: "6px 10px",
                              backgroundColor: isSel ? "rgba(244, 63, 94, 0.15)" : "rgba(255, 255, 255, 0.03)",
                              border: isSel ? "1px solid #f43f5e" : "1px solid rgba(255, 255, 255, 0.08)",
                              borderRadius: "6px",
                              cursor: "pointer",
                            }}
                          >
                            <div>
                              <strong style={{ fontSize: "11px", color: "#ffffff" }}>{m.action}</strong>
                              <span style={{ fontSize: "10px", color: "#94a3b8", marginLeft: "6px" }}>({m.kind})</span>
                            </div>
                            <span style={{ fontSize: "11px", fontFamily: "monospace", color: "#60a5fa", fontWeight: 700 }}>
                              {m.mouseButton || m.key}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                {/* TAB 2: LAYOUT */}
                {fullscreenPanelTab === "layout" && (
                  <>
                    <div className="gf-section-title">SCHEME SELECTION</div>
                    <div className="gf-control-row">
                      <label>Profile</label>
                      <select
                        className="gf-input-select"
                        value={selectedProfileId}
                        onChange={(e) => onSelectProfile(e.target.value)}
                        style={{ maxWidth: "200px" }}
                      >
                        {profiles.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} {p.isDefault ? "★" : ""}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="gf-section-title" style={{ marginTop: "8px" }}>LAYOUT EDITING</div>
                    <div className="gf-control-row">
                      <label>Edit Mode</label>
                      <button
                        className={editMode ? "primary-button" : "secondary-button"}
                        style={{ fontSize: "11px", padding: "4px 10px" }}
                        onClick={() => setEditMode((m) => !m)}
                      >
                        {editMode ? "Done Editing" : "Reposition Mode"}
                      </button>
                    </div>

                    <div className="gf-control-row">
                      <label>Overlay Opacity</label>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <input
                          type="range"
                          min={10}
                          max={100}
                          value={overlayOpacity}
                          onChange={(e) => setOverlayOpacity(Number(e.target.value))}
                          style={{ width: "90px" }}
                        />
                        <span style={{ fontSize: "11px", color: "#cbd5e1" }}>{overlayOpacity}%</span>
                      </div>
                    </div>

                    <div className="gf-control-row">
                      <label>Show Key Labels</label>
                      <input
                        type="checkbox"
                        checked={showControlLabels}
                        onChange={(e) => setShowControlLabels(e.target.checked)}
                      />
                    </div>

                    {selectedMapping && (
                      <div style={{ padding: "10px", backgroundColor: "rgba(255,255,255,0.03)", borderRadius: "8px", border: "1px solid rgba(255,255,255,0.08)", marginTop: "8px" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
                          <strong style={{ fontSize: "12px", color: "#f43f5e" }}>Edit: {selectedMapping.action}</strong>
                          <button
                            className="bs-delete-control-btn"
                            onClick={() => removeMapping(selectedMapping.id)}
                            style={{ padding: "2px 6px", fontSize: "10px" }}
                          >
                            <Trash2 size={12} /> Remove
                          </button>
                        </div>
                        <div className="gf-control-row" style={{ marginBottom: "6px" }}>
                          <label>Size</label>
                          <input
                            type="range"
                            min={24}
                            max={160}
                            value={selectedMapping.size}
                            onChange={(e) => updateMapping(selectedMapping.id, { size: Number(e.target.value) })}
                            style={{ width: "100px" }}
                          />
                          <span style={{ fontSize: "11px", color: "#cbd5e1" }}>{selectedMapping.size}px</span>
                        </div>
                        <div className="gf-control-row">
                          <label>Binding</label>
                          <input
                            type="text"
                            value={capturingKey ? "Press key..." : selectedMapping.mouseButton || selectedMapping.key}
                            readOnly
                            onClick={() => setCapturingKey(true)}
                            className={capturingKey ? "capturing" : ""}
                            style={{ width: "100px", padding: "4px", fontSize: "11px", textAlign: "center", borderRadius: "4px", border: "1px solid rgba(255,255,255,0.2)", background: "#0f172a", color: "#fff" }}
                          />
                        </div>
                      </div>
                    )}

                    <div className="gf-action-btn-row">
                      <button className="primary-button" style={{ flex: 1, fontSize: "11px", padding: "6px" }} onClick={saveCurrentProfile}>
                        <Save size={13} style={{ marginRight: 4 }} /> {savedNotice ? "Saved!" : "Save Layout"}
                      </button>
                      <button className="secondary-button" style={{ flex: 1, fontSize: "11px", padding: "6px" }} onClick={resetCurrentProfile}>
                        <RotateCcw size={13} style={{ marginRight: 4 }} /> Reset Default
                      </button>
                    </div>
                  </>
                )}

                {/* TAB 3: ADVANCED */}
                {fullscreenPanelTab === "advanced" && (
                  <>
                    <div className="gf-section-title">MOUSE CONFIGURATION</div>
                    <div className="gf-control-row">
                      <label>Shooting Mode (Mouse Lock)</label>
                      <button
                        className={mouseLocked ? "primary-button" : "secondary-button"}
                        style={{
                          fontSize: "11px",
                          padding: "4px 10px",
                          backgroundColor: mouseLocked ? "#10b981" : undefined,
                          color: mouseLocked ? "#ffffff" : undefined,
                          borderColor: mouseLocked ? "#10b981" : undefined,
                        }}
                        onClick={() => {
                          if (mouseLocked) exitMouseLock();
                          else enterMouseLock();
                        }}
                      >
                        {mouseLocked ? "Locked (ESC to unlock)" : "Lock Mouse (F1)"}
                      </button>
                    </div>
                    <div className="gf-control-row">
                      <label>Horizontal Sensitivity (X)</label>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <input
                          type="range"
                          min={0.2}
                          max={3.0}
                          step={0.1}
                          value={globalSettings.mouseSensitivityX ?? 1.0}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            setGlobalSettings((s) => ({ ...s, mouseSensitivityX: val }));
                          }}
                          style={{ width: "90px" }}
                        />
                        <span style={{ fontSize: "11px", color: "#cbd5e1" }}>
                          {(globalSettings.mouseSensitivityX ?? 1.0).toFixed(1)}x
                        </span>
                      </div>
                    </div>

                    <div className="gf-control-row">
                      <label>Vertical Sensitivity (Y)</label>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                        <input
                          type="range"
                          min={0.2}
                          max={3.0}
                          step={0.1}
                          value={globalSettings.mouseSensitivityY ?? 1.0}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            setGlobalSettings((s) => ({ ...s, mouseSensitivityY: val }));
                          }}
                          style={{ width: "90px" }}
                        />
                        <span style={{ fontSize: "11px", color: "#cbd5e1" }}>
                          {(globalSettings.mouseSensitivityY ?? 1.0).toFixed(1)}x
                        </span>
                      </div>
                    </div>

                    <div className="gf-control-row">
                      <label>Free Look Toggle (Alt/Right-click)</label>
                      <input
                        type="checkbox"
                        checked={freeLookActive}
                        onChange={(e) => setFreeLookActive(e.target.checked)}
                      />
                    </div>

                    <div className="gf-section-title" style={{ marginTop: "10px" }}>INPUT & GAMEPLAY RESPONSE</div>
                    <div className="gf-control-row">
                      <label>Game Controls Active</label>
                      <input
                        type="checkbox"
                        checked={gameControlsEnabled}
                        onChange={(e) => setGameControlsEnabled(e.target.checked)}
                      />
                    </div>
                    <div className="gf-control-row">
                      <label>Input Mode</label>
                      <select
                        className="gf-input-select"
                        value={inputMode}
                        onChange={(e) => setInputMode(e.target.value as InputMode)}
                      >
                        <option value="keyboardMouse">Keyboard & Mouse</option>
                        <option value="gamepad">Gamepad</option>
                      </select>
                    </div>

                    <div className="gf-section-title" style={{ marginTop: "10px" }}>DIAGNOSTICS & TESTING</div>
                    <div className="gf-control-row">
                      <label>Safe Test Mode</label>
                      <button
                        className={testMode ? "primary-button" : "secondary-button"}
                        style={{ fontSize: "11px", padding: "4px 8px", backgroundColor: testMode ? "#16a34a" : undefined }}
                        onClick={() => setTestMode((t) => !t)}
                      >
                        {testMode ? "Active (Preview Only)" : "Enable Test"}
                      </button>
                    </div>
                    <div className="gf-control-row">
                      <label>Input Round-Trip Latency</label>
                      <span style={{ fontSize: "11px", color: "#34d399", fontWeight: 700 }}>
                        ~{measuredLatency} ms (USB)
                      </span>
                    </div>
                  </>
                )}
              </div>
            </aside>
          )}
        </div>
      )}

      <PageHeading
        eyebrow="EMULATOR GAMING STUDIO"
        title="Gaming Studio"
        description="Custom keyboard/mouse mappings, WASD movement, and automatic game detection."
        action={
          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
            <span className="status-pill">
              <span className={`status-dot ${detectedApp ? "ready" : "pending"}`} />
              {detectedApp ? `Active App: ${detectedApp.split('.').pop()}` : "No Active App"}
            </span>
            <span className="status-pill" title="Round-trip input latency via ADB TCP bridge">
              <Activity size={13} style={{ marginRight: 4 }} />
              ~{measuredLatency}ms
            </span>
            <button
              type="button"
              className={testMode ? "primary-button" : "secondary-button"}
              style={{
                fontSize: "12px",
                padding: "4px 10px",
                backgroundColor: testMode ? "#16a34a" : undefined,
                color: testMode ? "#ffffff" : undefined,
                borderColor: testMode ? "#15803d" : undefined,
                fontWeight: 600,
              }}
              onClick={() => setTestMode((m) => !m)}
              title="Safe Test Mode: preview all keys and gestures without injecting them onto the phone"
            >
              <ShieldCheck size={14} style={{ marginRight: 4, verticalAlign: "middle" }} />
              {testMode ? "Test Mode (Safe)" : "Harmless Test Mode"}
            </button>
            <button
              className="primary-button"
              style={{
                fontSize: "12px",
                padding: "4px 10px",
                backgroundColor: "#7c3aed",
                borderColor: "#6d28d9",
                color: "#ffffff",
                fontWeight: 600,
              }}
              onClick={() => invoke("open_gaming_viewer").catch((err) => alert(`Failed to open Gaming Screen: ${err}`))}
              title="Launch standalone fullscreen BlueStacks-style Gaming Screen"
            >
              <Gamepad2 size={14} style={{ marginRight: 4, verticalAlign: "middle" }} />
              Open Dedicated Gaming Screen
            </button>
            <button
              className={editMode ? "primary-button" : "secondary-button"}
              onClick={() => setEditMode((m) => !m)}
            >
              {editMode ? "Done Editing" : "Edit Keymaps"}
            </button>
          </div>
        }
      />

      <div className="bs-menu-bar glass-panel">
        <div className="bs-menu-group">
          <div className="bs-menu-toggle-row">
            <label htmlFor="bs-toggle-game-controls">Game controls</label>
            <input
              id="bs-toggle-game-controls"
              type="checkbox"
              checked={gameControlsEnabled}
              onChange={(e) => setGameControlsEnabled(e.target.checked)}
            />
          </div>

          <div className="bs-menu-toggle-row">
            <label htmlFor="bs-toggle-auto-detection">Auto-detect games</label>
            <input
              id="bs-toggle-auto-detection"
              type="checkbox"
              checked={autoGameDetection}
              onChange={(e) => onToggleAutoGameDetection(e.target.checked)}
            />
          </div>

          <div className="bs-menu-toggle-row">
            <label htmlFor="bs-toggle-on-screen-controls">Overlays</label>
            <input
              id="bs-toggle-on-screen-controls"
              type="checkbox"
              checked={overlaysVisible}
              onChange={(e) => setOverlaysVisible(e.target.checked)}
            />
          </div>

          <div className="bs-menu-toggle-row">
            <label htmlFor="bs-toggle-control-labels">Key labels</label>
            <input
              id="bs-toggle-control-labels"
              type="checkbox"
              checked={showControlLabels}
              onChange={(e) => setShowControlLabels(e.target.checked)}
            />
          </div>

          <div className="bs-menu-row">
            <label htmlFor="bs-input-mode-select">Mode</label>
            <select
              id="bs-input-mode-select"
              value={inputMode}
              onChange={(e) => setInputMode(e.target.value as InputMode)}
              style={{ fontSize: "12px", padding: "2px 6px" }}
            >
              <option value="keyboardMouse">K&M</option>
              <option value="gamepad">Gamepad</option>
            </select>
          </div>

          <div className="bs-menu-slider-row">
            <label htmlFor="bs-overlay-opacity">
              <span>Opacity</span>
              <strong>{overlayOpacity}%</strong>
            </label>
            <input
              id="bs-overlay-opacity"
              type="range"
              min={10}
              max={100}
              value={overlayOpacity}
              onChange={(e) => setOverlayOpacity(Number(e.target.value))}
            />
          </div>

          <div className="bs-menu-slider-row" title="Adjust camera panning sensitivity for mouse free-look / right-click">
            <label htmlFor="bs-mouse-sensitivity">
              <span>Sens</span>
              <strong>{(globalSettings.mouseSensitivityX ?? 1.0).toFixed(1)}x</strong>
            </label>
            <input
              id="bs-mouse-sensitivity"
              type="range"
              min={0.2}
              max={3.0}
              step={0.1}
              value={globalSettings.mouseSensitivityX ?? 1.0}
              onChange={(e) => {
                const val = parseFloat(e.target.value);
                setGlobalSettings((s) => ({ ...s, mouseSensitivityX: val, mouseSensitivityY: val }));
              }}
            />
          </div>

          <div className="bs-menu-row">
            <label htmlFor="bs-gaming-scale">Scale</label>
            <select
              id="bs-gaming-scale"
              value={gamingScaleMode}
              onChange={(e) => setGamingScaleMode(e.target.value as any)}
              style={{ fontSize: "12px", padding: "2px 6px" }}
            >
              <option value="fit">Fit</option>
              <option value="fill">Fill</option>
              <option value="stretch">Stretch</option>
            </select>
          </div>

          <div className="bs-menu-row">
            <label htmlFor="bs-profile-select">Scheme</label>
            <div className="bs-inline-controls">
              <select
                id="bs-profile-select"
                value={selectedProfileId}
                onChange={(e) => onSelectProfile(e.target.value)}
              >
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.isDefault ? "★ (Default)" : ""} {p.appPackage ? `[${p.appPackage.split('.').pop()}]` : ""}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="bs-icon-button"
                title="Duplicate scheme"
                onClick={onDuplicateProfile}
              >
                <Plus size={14} />
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="bs-studio-grid">
        <aside className="bs-tool-palette glass-panel" aria-label="Controls palette">
          <div className="bs-sidebar-section-title">
            <span>CONTROLS</span>
            <small>{CONTROL_TOOLS.length} tools</small>
          </div>
          <p className="setting-help" style={{ margin: "4px 0 10px" }}>Drag any tool onto the phone screen.</p>
          <div className="bs-tool-list">
            {CONTROL_TOOLS.map((tool) => (
              <div
                key={tool.kind}
                className="bs-tool-item"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/uni-controls-kind", tool.kind);
                  e.dataTransfer.effectAllowed = "copy";
                }}
                onClick={() => addMapping(tool.kind)}
              >
                <div className="bs-tool-icon"><Target size={15} /></div>
                <div className="bs-tool-info">
                  <strong>{tool.label}</strong>
                  <span>{tool.description}</span>
                </div>
                <span className="bs-tool-badge">{tool.key}</span>
              </div>
            ))}
          </div>
        </aside>

        <section className="bs-stage-panel glass-panel" aria-label="Phone gaming preview">
          <div className="bs-stage-header">
            <div>
              <strong>{activeProfile.name}</strong>
              <small>{activeProfile.game} · {activeProfile.appPackage ? `Linked: ${activeProfile.appPackage}` : "No package linked"}</small>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <button
                className={editMode ? "primary-button" : "secondary-button"}
                style={{
                  fontSize: "11px",
                  padding: "4px 10px",
                  backgroundColor: editMode ? "#f43f5e" : undefined,
                  color: editMode ? "#ffffff" : undefined,
                }}
                onClick={() => setEditMode(!editMode)}
                title={editMode ? "Exit Edit Controls Mode" : "Enter Edit Controls Mode"}
              >
                <Edit3 size={13} style={{ marginRight: 4, verticalAlign: "middle" }} />
                {editMode ? "Done Editing" : "Edit Controls"}
              </button>
              <span className="status-pill">
                <span className={`status-dot ${selectedDevice ? "ready" : "offline"}`} />
                {editMode ? "Edit Mode (Drag to position)" : "Live Control Mode (Press Keys)"}
              </span>
            </div>
          </div>

          <div
            ref={stageRef}
            className={`bs-phone-stage ${liveOrientation === "landscape" ? "landscape" : ""}`}
            style={{ cursor: freeLookActive ? "crosshair" : undefined }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={placeDroppedTool}
            onContextMenu={(e) => {
              if (!editMode && gameControlsEnabled) {
                e.preventDefault();
              }
            }}
          >
            <div className="phone-camera" />

            <div style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", zIndex: 0, overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <LiveMirrorCanvas
                isMirroring={true}
                scaleMode={gamingScaleMode}
                disableInput={editMode}
                onOrientationChange={(newOrient) => {
                  setLiveOrientation(newOrient);
                  joystickControllerRef.current?.releaseAll();
                }}
                style={{ width: "100%", height: "100%" }}
                onTap={(coords) => {
                  if (editMode) return;
                  invoke("send_input_tap", { x: coords.normX, y: coords.normY, duration: 50 }).catch((err) => {
                    console.warn("Direct mouse tap failed:", err);
                  });
                }}
                onPointerDown={(coords, button) => {
                  if (editMode) return;
                  if (button === 2) {
                    const rightClickMapping = mappings.find(
                      (m) => m.mouseButton === "RIGHT CLICK" || m.key.toUpperCase() === "RIGHT CLICK" || m.kind === "mobaDpad"
                    );
                    if (rightClickMapping) {
                      const normX = rightClickMapping.kind === "mobaDpad" ? coords.normX : rightClickMapping.x / 100;
                      const normY = rightClickMapping.kind === "mobaDpad" ? coords.normY : rightClickMapping.y / 100;
                      invoke("send_input_tap", { x: normX, y: normY, duration: 50 }).catch(console.warn);
                      return;
                    }
                  } else if (button === 1) {
                    const midClickMapping = mappings.find(
                      (m) => m.mouseButton === "MIDDLE CLICK" || m.key.toUpperCase() === "MIDDLE CLICK"
                    );
                    if (midClickMapping) {
                      const normX = midClickMapping.x / 100;
                      const normY = midClickMapping.y / 100;
                      invoke("send_input_tap", { x: normX, y: normY, duration: 50 }).catch(console.warn);
                      return;
                    }
                  }

                  if (!mouseLockedRef.current && (freeLookActive || button === 2)) {
                    isDraggingCameraRef.current = true;
                    cameraAnchorRef.current = { x: coords.normX, y: coords.normY };
                  }
                }}
                onPointerMove={(coords, _isDown) => {
                  if (isDraggingCameraRef.current && cameraAnchorRef.current) {
                    const now = performance.now();
                    if (now - lastCameraDispatchTimeRef.current < 60) return;
                    lastCameraDispatchTimeRef.current = now;

                    const sensX = globalSettings.mouseSensitivityX ?? 1.0;
                    const sensY = globalSettings.mouseSensitivityY ?? 1.0;
                    const deltaX = (coords.normX - cameraAnchorRef.current.x) * sensX;
                    const deltaY = (coords.normY - cameraAnchorRef.current.y) * sensY;

                    if (Math.abs(deltaX) < 0.005 && Math.abs(deltaY) < 0.005) return;

                    const startX = cameraAnchorRef.current.x;
                    const startY = cameraAnchorRef.current.y;
                    const endX = Math.max(0.05, Math.min(0.95, startX + deltaX));
                    const endY = Math.max(0.05, Math.min(0.95, startY + deltaY));

                    if (testMode) {
                      setLastTestFeedback(`[Camera Navigation] Drag (${(deltaX * 100).toFixed(1)}%, ${(deltaY * 100).toFixed(1)}%) Sens: ${sensX.toFixed(1)}x`);
                    } else if (selectedDevice) {
                      const t0 = performance.now();
                      invoke("send_input_swipe", {
                        startX,
                        startY,
                        endX,
                        endY,
                        duration: 80,
                      }).then(() => {
                        setMeasuredLatency(Math.max(8, Math.round(performance.now() - t0)));
                      }).catch(console.warn);
                    }
                    cameraAnchorRef.current = { x: coords.normX, y: coords.normY };
                  }
                }}
                onPointerUp={() => {
                  if (isDraggingCameraRef.current) {
                    isDraggingCameraRef.current = false;
                    cameraAnchorRef.current = null;
                  }
                }}
              />
            </div>

            {overlaysVisible && mappings.filter((m) => !isBuiltinMouseAction(m)).map((mapping) => {
              const isSelected = selectedMappingId === mapping.id;
              const displayKey = mapping.mouseButton || mapping.key;
              const isPressed = pressedKeys.includes(mapping.key);

              return (
                <button
                  key={mapping.id}
                  type="button"
                  className={`bs-control-overlay ${editMode ? "editing" : ""} ${isSelected ? "selected" : ""} ${isPressed ? "active-pressed" : ""}`}
                  style={{
                    left: `${mapping.x}%`,
                    top: `${mapping.y}%`,
                    width: `${mapping.size}px`,
                    height: `${mapping.size}px`,
                    opacity: (overlayOpacity / 100) * (mapping.opacity / 100),
                    touchAction: "none",
                  }}
                  onPointerDown={(e) => startDragging(e, mapping.id)}
                  onPointerMove={(e) => moveMapping(e, mapping.id)}
                  onPointerUp={stopDragging}
                  onPointerCancel={stopDragging}
                  onClick={() => setSelectedMappingId(mapping.id)}
                >
                  <span className="bs-overlay-kind">{mapping.kind}</span>
                  {showControlLabels && <strong className="bs-overlay-key">{displayKey}</strong>}
                  {isSelected && editMode && (
                    <span
                      className="bs-control-resize-handle"
                      onPointerDown={(e) => startResizing(e, mapping.id, mapping.size)}
                      onPointerMove={(e) => moveResizing(e, mapping.id)}
                      onPointerUp={stopResizing}
                      onPointerCancel={stopResizing}
                      title="Drag to resize control"
                    />
                  )}
                </button>
              );
            })}

            {testMode && (
              <div
                style={{
                  position: "absolute",
                  top: 12,
                  left: "50%",
                  transform: "translateX(-50%)",
                  zIndex: 20,
                  background: "rgba(15, 23, 42, 0.92)",
                  border: "1px solid #22c55e",
                  borderRadius: "8px",
                  padding: "6px 16px",
                  color: "#22c55e",
                  fontSize: "12px",
                  fontWeight: 600,
                  display: "flex",
                  gap: "10px",
                  alignItems: "center",
                  boxShadow: "0 6px 18px rgba(0,0,0,0.5)",
                  pointerEvents: "none",
                }}
              >
                <span>🛡️ HARMLESS TEST MODE</span>
                <span style={{ color: "#ffffff", fontWeight: 400 }}>
                  {lastTestFeedback || "Press WASD, Space, Shift, C, M, Tab to test controls without affecting the game"}
                </span>
              </div>
            )}

            {!editMode && !testMode && (
              null
            )}
          </div>

          <div className="bs-stage-footer">
            <span>{mappings.length} controls mapped</span>
            <div className="bs-stage-actions">
              <button
                className="secondary-button"
                onClick={() => setGamingFullscreen((f) => !f)}
                title={gamingFullscreen ? "Exit Fullscreen (Esc or F11)" : "Enter clean fullscreen gaming view (F11)"}
              >
                {gamingFullscreen ? (
                  <>
                    <Minimize2 size={14} /> Exit Fullscreen (Esc)
                  </>
                ) : (
                  <>
                    <Maximize2 size={14} /> Fullscreen (F11)
                  </>
                )}
              </button>
              <button className="secondary-button" onClick={resetCurrentProfile}>
                <RotateCcw size={14} /> Reset
              </button>
              <button className="secondary-button" onClick={exportCurrentProfile}>
                <Download size={14} /> Export
              </button>
              <button className="secondary-button" onClick={() => importInputRef.current?.click()}>
                <Upload size={14} /> Import
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept=".json"
                style={{ display: "none" }}
                onChange={importProfile}
              />
              <button className="primary-button" onClick={saveCurrentProfile}>
                <Save size={14} /> {savedNotice ? "Saved!" : "Save"}
              </button>
            </div>
          </div>
        </section>

        <aside className="bs-inspector-panel glass-panel" aria-label="Control settings">
          <div className="bs-sidebar-section-title">
            <span>PROPERTIES</span>
            {selectedMapping && (
              <button className="bs-delete-control-btn" onClick={() => removeMapping(selectedMapping.id)}>
                <Trash2 size={13} /> Delete
              </button>
            )}
          </div>

          {selectedMapping ? (
            <div className="bs-inspector-content">
              <div className="device-status-line">
                <span>Control type</span>
                <strong>{selectedMapping.kind}</strong>
              </div>

              <div className="bs-field-group">
                <label>Key binding</label>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    type="text"
                    value={capturingKey ? "Press any key..." : selectedMapping.mouseButton || selectedMapping.key}
                    readOnly
                    className={capturingKey ? "capturing" : ""}
                  />
                  <button
                    className="secondary-button"
                    onClick={() => setCapturingKey((c) => !c)}
                  >
                    {capturingKey ? "Cancel" : "Bind Key"}
                  </button>
                </div>
              </div>

              <div className="bs-field-group">
                <label>Mouse button trigger</label>
                <select
                  value={selectedMapping.mouseButton || ""}
                  onChange={(e) => {
                    const val = e.target.value as any;
                    updateMapping(selectedMapping.id, { mouseButton: val ? val : undefined });
                  }}
                >
                  <option value="">None (Keyboard only)</option>
                  <option value="LEFT CLICK">Left Click</option>
                  <option value="RIGHT CLICK">Right Click</option>
                  <option value="MIDDLE CLICK">Middle Click</option>
                </select>
              </div>

              <div className="bs-field-group">
                <label>Action description</label>
                <input
                  type="text"
                  value={selectedMapping.action}
                  onChange={(e) => updateMapping(selectedMapping.id, { action: e.target.value })}
                />
              </div>

              <div className="bs-field-group">
                <label>Size ({selectedMapping.size}px)</label>
                <input
                  type="range"
                  min={30}
                  max={200}
                  value={selectedMapping.size}
                  onChange={(e) => updateMapping(selectedMapping.id, { size: Number(e.target.value) })}
                />
              </div>

              <div className="bs-field-group">
                <label>Control Opacity ({selectedMapping.opacity}%)</label>
                <input
                  type="range"
                  min={20}
                  max={100}
                  value={selectedMapping.opacity}
                  onChange={(e) => updateMapping(selectedMapping.id, { opacity: Number(e.target.value) })}
                />
              </div>

              {ADVANCED_FIELDS[selectedMapping.kind]?.map((field) => (
                <div className="bs-field-group" key={field.key}>
                  <label>{field.label} {field.unit ? `(${field.unit})` : ""}</label>
                  {field.type === "text" && (
                    <input
                      type="text"
                      value={String(selectedMapping.settings[field.key] ?? "")}
                      onChange={(e) => updateSetting(selectedMapping.id, field.key, e.target.value)}
                    />
                  )}
                  {field.type === "number" && (
                    <input
                      type="number"
                      min={field.min}
                      max={field.max}
                      step={field.step ?? 1}
                      value={Number(selectedMapping.settings[field.key] ?? 0)}
                      onChange={(e) => updateSetting(selectedMapping.id, field.key, Number(e.target.value))}
                    />
                  )}
                  {field.type === "toggle" && (
                    <input
                      type="checkbox"
                      checked={Boolean(selectedMapping.settings[field.key])}
                      onChange={(e) => updateSetting(selectedMapping.id, field.key, e.target.checked)}
                    />
                  )}
                  {field.type === "select" && (
                    <select
                      value={String(selectedMapping.settings[field.key] ?? "")}
                      onChange={(e) => updateSetting(selectedMapping.id, field.key, e.target.value)}
                    >
                      {field.options?.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <Target size={28} />
              <h3>No control selected</h3>
              <p>Select a placed control overlay to edit its key bindings, size, and settings.</p>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}

// ==========================================
// 5. PROFILES
// ==========================================

function ProfilesPage({
  profiles,
  selectedProfileId,
  onSelectProfile,
  onCreateProfile,
  onDeleteProfile,
  onRenameProfile,
  onUpdateProfilePackage,
  onSetDefaultProfile,
}: {
  profiles: ControlProfile[];
  selectedProfileId: string;
  onSelectProfile: (id: string) => void;
  onCreateProfile: () => void;
  onDeleteProfile: (id: string) => void;
  onRenameProfile: (id: string, name: string) => void;
  onUpdateProfilePackage: (id: string, pkg: string) => void;
  onSetDefaultProfile: (id: string) => void;
}) {
  return (
    <>

      <PageHeading
        eyebrow="SAVED CONFIGURATIONS"
        title="Control Profiles"
        description="Your game-specific keyboard and mouse layouts, saved on this computer with automatic package detection."
        action={
          <button className="primary-button" onClick={onCreateProfile}>
            <Plus size={16} /> New profile
          </button>
        }
      />

      <div className="profile-grid">
        {profiles.map((profile) => (
          <div
            className={`glass-panel profile-card ${selectedProfileId === profile.id ? "profile-selected" : ""}`}
            key={profile.id}
          >
            <div className="profile-card-icon"><Gamepad2 size={24} /></div>
            <div className="profile-card-title">
              <strong>{profile.name}</strong>
              <div style={{ display: "flex", gap: "4px" }}>
                {profile.isDefault && (
                  <span className="profile-active" style={{ backgroundColor: "#faad14" }}>Default</span>
                )}
                {selectedProfileId === profile.id && (
                  <span className="profile-active"><Check size={13} /> Active</span>
                )}
              </div>
            </div>
            <p>{profile.game} · {profile.preset}</p>

            <div style={{ margin: "6px 0" }}>
              <label style={{ fontSize: "11px", color: "var(--muted)", display: "block", marginBottom: "4px" }}>
                Linked Android Package:
              </label>
              <input
                type="text"
                placeholder="e.g. com.dts.freefireth"
                value={profile.appPackage || ""}
                onChange={(e) => onUpdateProfilePackage(profile.id, e.target.value)}
                style={{
                  width: "100%",
                  fontSize: "12px",
                  padding: "4px 8px",
                  background: "rgba(0,0,0,0.3)",
                  border: "1px solid var(--border)",
                  borderRadius: "6px",
                  color: "#fff",
                }}
              />
            </div>

            <div className="profile-card-bottom">
              <span>{profile.mappings.length} controls</span>
              <div style={{ display: "flex", gap: "6px" }}>
                {!profile.isDefault && (
                  <button
                    className="secondary-button"
                    style={{ fontSize: "11px", padding: "4px 8px" }}
                    onClick={() => onSetDefaultProfile(profile.id)}
                  >
                    Set Default
                  </button>
                )}
                <button onClick={() => onSelectProfile(profile.id)}>
                  {selectedProfileId === profile.id ? "Active" : "Use profile"}
                </button>
              </div>
            </div>
            <div className="profile-card-bottom profile-extra-row">
              <span>Updated {new Date(profile.updatedAt).toLocaleDateString()}</span>
              <button
                className="profile-rename-button"
                onClick={() => {
                  const nextName = window.prompt("Enter a name for this control scheme:", profile.name);
                  if (nextName?.trim()) onRenameProfile(profile.id, nextName.trim());
                }}
              >
                Rename
              </button>
              {profiles.length > 1 && !profile.isDefault && (
                <button
                  className="profile-delete-button"
                  onClick={() => onDeleteProfile(profile.id)}
                  aria-label={`Delete ${profile.name}`}
                  title="Delete profile"
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="profile-tip">
        <Save size={18} />
        <span>Profiles are saved locally and auto-switch when the linked Android package is detected active on your phone.</span>
      </div>
    </>
  );
}

// ==========================================
// 6. SETTINGS
// ==========================================

function SettingsPage({
  onOpenOnboarding,
  handshakeData,
}: {
  onOpenOnboarding: () => void;
  handshakeData: CompanionHandshakeAck | null;
}) {
  const [launchAtStartup, setLaunchAtStartup] = useState(false);
  const [notifications, setNotifications] = useState(true);
  const [autoReconnect, setAutoReconnect] = useState(true);

  const options = [
    {
      title: "Launch at startup",
      description: "Open UNI Controls when Windows starts.",
      value: launchAtStartup,
      setter: setLaunchAtStartup,
    },
    {
      title: "Desktop notifications",
      description: "Show notifications when game profiles auto-switch.",
      value: notifications,
      setter: setNotifications,
    },
    {
      title: "Auto reconnect",
      description: "Try reconnecting to your last device.",
      value: autoReconnect,
      setter: setAutoReconnect,
    },
  ];

  return (
    <>

      <PageHeading
        eyebrow="APPLICATION PREFERENCES"
        title="Settings"
        description="Customize your UNI Controls desktop experience."
      />

      <div className="settings-layout">
        <Panel title="General preferences" eyebrow="APPLICATION">
          {options.map((option) => (
            <div className="setting-option" key={option.title}>
              <div>
                <strong>{option.title}</strong>
                <p>{option.description}</p>
              </div>
              <button
                className={`toggle-switch ${option.value ? "toggle-on" : ""}`}
                aria-label={`Toggle ${option.title}`}
                aria-pressed={option.value}
                onClick={() => option.setter(!option.value)}
              >
                <span />
              </button>
            </div>
          ))}
        </Panel>

        <Panel title="Connection preferences" eyebrow="DEVICE">
          <div className="setting-option">
            <div>
              <strong>Preferred connection</strong>
              <p>Choose how to connect your Android phone.</p>
            </div>
            <span className="preference-value">USB / Wi-Fi</span>
          </div>
          <div className="setting-option">
            <div>
              <strong>Permission control</strong>
              <p>Android input injection via official AccessibilityService.</p>
            </div>
            <ShieldCheck size={20} color="#1677ff" />
          </div>
        </Panel>

        <Panel title="About UNI Controls" eyebrow="APPLICATION INFORMATION">
          <div className="about-row"><span>Application</span><strong>UNI Controls Desktop</strong></div>
          <div className="about-row"><span>Release Version</span><strong>0.1.0</strong></div>
          <div className="about-row"><span>Protocol Version</span><strong>v1 (JSON-RPC over TCP:28100)</strong></div>
          <div className="about-row">
            <span>Companion APK</span>
            <strong>{handshakeData ? `v${handshakeData.companionVersion} (Connected)` : "v0.1.0 (Bundled)"}</strong>
          </div>
          <div className="about-row"><span>Bundled ADB Runtime</span><strong>v1.0.41 (37.0.3)</strong></div>
          <div className="about-row"><span>Platform</span><strong>Windows desktop (x64)</strong></div>
          <div className="about-row"><span>Frontend Engine</span><strong>React 19 + TypeScript + WebCodecs</strong></div>
          <div className="about-row"><span>Desktop Framework</span><strong>Tauri 2.0 (Rust)</strong></div>

          <div style={{ display: "flex", gap: "10px", marginTop: "16px", flexWrap: "wrap" }}>
            <button className="primary-button" onClick={onOpenOnboarding}>
              <CircleHelp size={15} /> Launch Setup Wizard
            </button>
          </div>
        </Panel>
      </div>
    </>
  );
}

// ==========================================
// MAIN APPLICATION
// ==========================================

function App() {
  const queryParams = new URLSearchParams(window.location.search);
  const viewMode = queryParams.get("view");
  const hash = window.location.hash.toLowerCase();

  let tauriWindowLabel = "";
  try {
    tauriWindowLabel = (window as any).__TAURI_INTERNALS__?.metadata?.currentWindow?.label || "";
  } catch (_) {}

  const isViewer = viewMode === "viewer" || hash.includes("viewer") || tauriWindowLabel === "screen-viewer";
  const isGaming = viewMode === "gaming" || hash.includes("gaming") || tauriWindowLabel === "gaming-viewer";

  if (isViewer) {
    return <ScreenViewerWindow />;
  }
  if (isGaming) {
    return <GamingViewerWindow />;
  }

  const [activeSection, setActiveSection] = useState<Section>("Mirroring");
  const [connection, setConnection] = useState<Connection>("USB");
  const [selectedDevice, setSelectedDevice] = useState<AndroidDevice | null>(null);
  const [forwardActive, setForwardActive] = useState<boolean>(false);
  const forwardPort = 28100;
  const [forwardLoading, setForwardLoading] = useState<boolean>(false);
  const [forwardMessage, setForwardMessage] = useState<string | null>(null);
  const [showOnboarding, setShowOnboarding] = useState<boolean>(() => {
    try {
      return !window.localStorage.getItem("uni_controls_onboarded");
    } catch {
      return false;
    }
  });

  // Phase 2 Companion State
  const [handshakeData, setHandshakeData] = useState<CompanionHandshakeAck | null>(null);
  const [companionLoading, setCompanionLoading] = useState<boolean>(false);
  const [companionMessage, setCompanionMessage] = useState<string | null>(null);

  // Phase 5 Profiles & Auto Game Detection
  const [profiles, setProfiles] = useState<ControlProfile[]>(() => loadProfiles());
  const [selectedProfileId, setSelectedProfileId] = useState<string>(() => {
    const initialProfiles = loadProfiles();
    try {
      const storedId = window.localStorage.getItem(SELECTED_PROFILE_STORAGE_KEY);
      return storedId && initialProfiles.some((profile) => profile.id === storedId)
        ? storedId
        : initialProfiles[0]?.id ?? "default-profile";
    } catch {
      return initialProfiles[0]?.id ?? "default-profile";
    }
  });

  const [globalSettings, setGlobalSettings] = useState<GlobalGameSettings>(() => loadGlobalGameSettings());
  const [detectedApp, setDetectedApp] = useState<string>("com.unicontrols.companion");
  const [lastAutoSwitchedProfile, setLastAutoSwitchedProfile] = useState<string | null>(null);

  // Authentication & Cloud Sync State
  const [currentUser, setCurrentUser] = useState<AuthUserProfile | null>(() => AuthService.getLocalProfile());
  const [showAuthModal, setShowAuthModal] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<"synced" | "syncing" | "offline" | "conflict">("offline");
  const [syncMessage, setSyncMessage] = useState<string>("");
  const [lastSyncTime, setLastSyncTime] = useState<string>("");

  // Initialize auth state and restore cloud backup if authenticated
  useEffect(() => {
    let isMounted = true;
    async function initAuth() {
      const user = await AuthService.getCurrentUser();
      if (isMounted) {
        setCurrentUser(user);
        if (user) {
          setSyncStatus("syncing");
          setSyncMessage("Restoring HUD settings from cloud...");
          const res = await CloudSyncService.restoreHud();
          if (isMounted) {
            if (res.status === "success") {
              if (res.profiles && res.profiles.length > 0) {
                setProfiles(res.profiles);
              }
              if (res.globalSettings) {
                setGlobalSettings(res.globalSettings);
              }
              setSyncStatus("synced");
              setSyncMessage("Cloud backup up to date.");
              setLastSyncTime(res.lastSyncTime);
            } else {
              setSyncStatus(res.status === "conflict" ? "conflict" : "offline");
              setSyncMessage(res.message);
            }
          }
        } else {
          setSyncStatus("offline");
          setSyncMessage("Offline / local mode");
        }
      }
    }
    void initAuth();
    return () => {
      isMounted = false;
    };
  }, []);

  // Debounced auto-save HUD profiles and settings to Cloud
  useEffect(() => {
    if (!currentUser) return;
    const timer = setTimeout(async () => {
      setSyncStatus("syncing");
      const res = await CloudSyncService.backupHud(profiles, globalSettings);
      if (res.status === "success") {
        setSyncStatus("synced");
        setSyncMessage("All changes backed up to cloud.");
        setLastSyncTime(res.lastSyncTime);
      } else if (res.status === "conflict") {
        setSyncStatus("conflict");
        setSyncMessage("Cloud version conflict detected.");
      } else {
        setSyncStatus("offline");
        setSyncMessage(res.message);
      }
    }, 1500);

    return () => clearTimeout(timer);
  }, [profiles, globalSettings, currentUser]);

  useEffect(() => {
    try {
      window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profiles));
    } catch (error) {
      console.error("Unable to save UNI Controls profiles:", error);
    }
  }, [profiles]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SELECTED_PROFILE_STORAGE_KEY, selectedProfileId);
    } catch (error) {
      console.error("Unable to save selected UNI Controls profile:", error);
    }
  }, [selectedProfileId]);

  // Auto-discover connected ADB device on startup
  useEffect(() => {
    async function autoDiscoverDevice() {
      try {
        const raw = await invoke<any>("scan_android_devices");
        const list: AndroidDevice[] = Array.isArray(raw) ? raw : (raw?.devices ?? []);
        const authorized = list.find((d) => d.authorized);
        if (authorized) {
          setSelectedDevice(authorized);
        }
      } catch (err) {
        console.warn("Auto device discovery error:", err);
      }
    }
    void autoDiscoverDevice();
  }, []);

  // Synchronize port-forward state with ADB when selected device changes
  useEffect(() => {
    if (!selectedDevice) {
      setForwardActive(false);
      setForwardMessage(null);
      setHandshakeData(null);
      setCompanionMessage(null);
      return;
    }

    async function checkExistingForwards() {
      try {
        const forwards = await invoke<AdbForwardEntry[]>("list_adb_forwards", {
          serial: selectedDevice?.serial,
        });
        const active = forwards.some(
          (f) => f.local.includes(String(forwardPort)) || (selectedDevice && f.serial === selectedDevice.serial)
        );
        setForwardActive(active);
        if (active) {
          setForwardMessage(`Active forward: tcp:${forwardPort} -> tcp:${forwardPort}`);
        }
      } catch (err) {
        console.warn("Could not check active port forwards:", err);
      }
    }

    void checkExistingForwards();
  }, [selectedDevice, forwardPort]);

  // Phase 2: Automatic Companion Handshake when forward is established
  useEffect(() => {
    if (!selectedDevice || !forwardActive || handshakeData || companionLoading) return;

    let isMounted = true;
    const timer = setTimeout(async () => {
      try {
        const ack = await invoke<CompanionHandshakeAck>("perform_companion_handshake", {
          localPort: forwardPort,
        });
        if (isMounted) {
          setHandshakeData(ack);
          setCompanionMessage(`✓ Handshake verified with companion v${ack.companionVersion} (Protocol v${ack.protocolVersion})`);
        }
      } catch (err) {
        // Handshake failed or companion not running yet - will retry on next cycle
      }
    }, 600);

    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, [selectedDevice, forwardActive, handshakeData, companionLoading, forwardPort]);

  // Phase 5: Automatic Foreground Game Detection (active only after verified handshake)
  useEffect(() => {
    if (!globalSettings.autoGameDetection || !selectedDevice || !forwardActive || !handshakeData) return;

    let isMounted = true;
    let consecutiveFailures = 0;
    const interval = setInterval(async () => {
      try {
        const res = await invoke<{ type: string; packageName: string }>("get_foreground_app", {
          port: 28100,
          serial: selectedDevice?.serial,
        });
        consecutiveFailures = 0;

        if (isMounted && res && res.packageName && res.packageName !== "unknown") {
          const pkg = res.packageName;
          setDetectedApp(pkg);

          // Find profile matching this package
          const matchingProfile = profiles.find(
            (p) => p.appPackage && (p.appPackage === pkg || pkg.includes(p.appPackage))
          );

          if (matchingProfile) {
            if (selectedProfileId !== matchingProfile.id) {
              setSelectedProfileId(matchingProfile.id);
              setLastAutoSwitchedProfile(matchingProfile.id);
            }
          } else {
            // Revert to default profile when exiting matched game
            const defaultProf = profiles.find((p) => p.isDefault) || profiles[0];
            if (
              defaultProf &&
              lastAutoSwitchedProfile &&
              selectedProfileId === lastAutoSwitchedProfile &&
              selectedProfileId !== defaultProf.id
            ) {
              setSelectedProfileId(defaultProf.id);
              setLastAutoSwitchedProfile(null);
            }
          }
        }
      } catch (err) {
        consecutiveFailures += 1;
        // If connection fails 3 consecutive times, mark handshake disconnected
        if (consecutiveFailures >= 15 && isMounted) {
          setHandshakeData(null);
        }
      }
      }, 3000);

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [
    globalSettings.autoGameDetection,
    selectedDevice,
    forwardActive,
    handshakeData,
    profiles,
    selectedProfileId,
    lastAutoSwitchedProfile,
  ]);

  async function handleToggleForward(enable: boolean) {
    if (!selectedDevice) return;
    setForwardLoading(true);
    setForwardMessage(null);
    try {
      if (enable) {
        const result = await invoke<AdbForwardResult>("start_adb_forward", {
          serial: selectedDevice.serial,
          localPort: forwardPort,
          remotePort: forwardPort,
        });
        try {
          await invoke<AdbForwardResult>("start_adb_forward", {
            serial: selectedDevice.serial,
            localPort: 28101,
            remotePort: 28101,
          });
        } catch (_) {}
        setForwardActive(true);
        setForwardMessage(result.message);
      } else {
        const result = await invoke<AdbForwardResult>("stop_adb_forward", {
          serial: selectedDevice.serial,
          localPort: forwardPort,
        });
        try {
          await invoke<AdbForwardResult>("stop_adb_forward", {
            serial: selectedDevice.serial,
            localPort: 28101,
          });
        } catch (_) {}
        setForwardActive(false);
        setForwardMessage(result.message);
        setHandshakeData(null);
      }
    } catch (err) {
      setForwardMessage(`Forward failed: ${String(err)}`);
    } finally {
      setForwardLoading(false);
    }
  }

  async function handleInstallCompanion() {
    if (!selectedDevice) return;
    setCompanionLoading(true);
    setCompanionMessage("Installing companion APK via ADB...");
    try {
      const msg = await invoke<string>("install_companion_apk", {
        serial: selectedDevice.serial,
        apkPath: null,
      });
      setCompanionMessage(`✓ ${msg}`);
    } catch (err) {
      setCompanionMessage(`Installation failed: ${String(err)}`);
    } finally {
      setCompanionLoading(false);
    }
  }

  async function handleLaunchCompanion() {
    if (!selectedDevice) return;
    setCompanionLoading(true);
    setCompanionMessage("Launching companion app on device...");
    try {
      const msg = await invoke<string>("launch_companion_app", {
        serial: selectedDevice.serial,
      });
      setCompanionMessage(`✓ ${msg}`);
    } catch (err) {
      setCompanionMessage(`Launch failed: ${String(err)}`);
    } finally {
      setCompanionLoading(false);
    }
  }

  async function handleTestHandshake() {
    if (!selectedDevice) return;
    setCompanionLoading(true);
    setCompanionMessage("Connecting to companion on 127.0.0.1:28100...");
    try {
      const ack = await invoke<CompanionHandshakeAck>("perform_companion_handshake", {
        localPort: forwardPort,
      });
      setHandshakeData(ack);
      setCompanionMessage(`✓ Handshake verified with companion v${ack.companionVersion} (Protocol v${ack.protocolVersion})`);
    } catch (err) {
      setHandshakeData(null);
      setCompanionMessage(`Handshake failed: ${String(err)}`);
    } finally {
      setCompanionLoading(false);
    }
  }

  const activeProfile =
    profiles.find((profile) => profile.id === selectedProfileId) ?? profiles[0];

  function saveProfile(updatedProfile: ControlProfile) {
    setProfiles((current) => {
      const exists = current.some((profile) => profile.id === updatedProfile.id);
      return exists
        ? current.map((profile) =>
            profile.id === updatedProfile.id ? updatedProfile : profile
          )
        : [...current, updatedProfile];
    });
  }

  function createProfile() {
    const newProfile: ControlProfile = {
      id: `profile-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: `New Profile ${profiles.length + 1}`,
      game: "Custom Game",
      preset: "Custom",
      appPackage: "",
      mappings: [],
      updatedAt: new Date().toISOString(),
    };

    setProfiles((current) => [...current, newProfile]);
    setSelectedProfileId(newProfile.id);
    setActiveSection("Gaming");
  }

  function duplicateActiveProfile() {
    if (!activeProfile) return;
    const copy: ControlProfile = {
      ...activeProfile,
      id: `profile-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: `${activeProfile.name} Copy`,
      isDefault: false,
      mappings: activeProfile.mappings.map((mapping) => ({
        ...mapping,
        settings: { ...mapping.settings },
      })),
      updatedAt: new Date().toISOString(),
    };
    setProfiles((current) => [...current, copy]);
    setSelectedProfileId(copy.id);
    setActiveSection("Gaming");
  }

  function renameProfile(id: string, name: string) {
    setProfiles((current) =>
      current.map((profile) =>
        profile.id === id
          ? { ...profile, name, updatedAt: new Date().toISOString() }
          : profile
      )
    );
  }

  function deleteProfile(id: string) {
    if (profiles.length <= 1) return;
    if (!window.confirm("Delete this control scheme? This cannot be undone.")) return;

    const remaining = profiles.filter((profile) => profile.id !== id);
    setProfiles(remaining);

    if (selectedProfileId === id) {
      setSelectedProfileId(remaining[0].id);
    }
  }

  function updateProfilePackage(id: string, appPackage: string) {
    setProfiles((current) =>
      current.map((profile) =>
        profile.id === id
          ? { ...profile, appPackage, updatedAt: new Date().toISOString() }
          : profile
      )
    );
  }

  function setDefaultProfile(id: string) {
    setProfiles((current) =>
      current.map((profile) => ({
        ...profile,
        isDefault: profile.id === id,
        updatedAt: new Date().toISOString(),
      }))
    );
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><Smartphone size={21} /></div>
          <div>
            <div className="brand-name">UNI Controls</div>
            <div className="brand-caption">ANDROID COMPANION</div>
          </div>
        </div>

        <div className="sidebar-label">WORKSPACE</div>
        <nav className="navigation">
          {navigation.map(({ label, icon: Icon }) => (
            <button
              key={label}
              className={`nav-item ${activeSection === label ? "active" : ""}`}
              onClick={() => setActiveSection(label)}
            >
              <Icon size={18} strokeWidth={1.8} />
              <span>{label}</span>
              {activeSection === label && <span className="nav-indicator" />}
            </button>
          ))}
        </nav>

        <div className="sidebar-spacer" />

        <div className="connection-mini">
          <div className="connection-mini-top">
            <span className={`status-dot ${handshakeData ? "ready" : selectedDevice ? "ready" : "offline"}`} />
            <span>DEVICE STATUS</span>
          </div>
          <strong>{selectedDevice ? (selectedDevice.model || selectedDevice.device || "Android Device") : "No device connected"}</strong>
          <span className="muted-text">
            {selectedDevice
              ? (handshakeData ? "Companion Handshake Verified" : forwardActive ? "ADB Bridge Active" : "Authorized via ADB")
              : "Connect an Android phone to begin"}
          </span>
          <button
            className="connect-mini-button"
            onClick={() => setActiveSection("My Device")}
          >
            {selectedDevice ? <Settings size={15} /> : <Plus size={15} />}
            {selectedDevice ? "Manage device" : "Connect device"}
          </button>
        </div>

        <button
          className="help-link"
          onClick={() => setActiveSection("Settings")}
        >
          <CircleHelp size={17} /> Help & Support
        </button>

        <div className="sidebar-footer">
          UNI CONTROLS <span>v0.1.0</span>
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar">
          <div className="breadcrumb">
            <span>Workspace</span>
            <ChevronRight size={14} />
            <strong>{activeSection}</strong>
          </div>

          <div className="topbar-actions">
            <button
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                padding: "6px 14px",
                backgroundColor: "#2563eb",
                color: "#ffffff",
                border: "none",
                borderRadius: "8px",
                fontSize: "12px",
                fontWeight: 600,
                cursor: "pointer",
                boxShadow: "0 2px 8px rgba(37,99,235,0.3)",
              }}
              onClick={() => invoke("open_screen_viewer").catch(console.warn)}
            >
              <Monitor size={15} /> Open Screen Viewer
            </button>
            <button
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                padding: "6px 14px",
                backgroundColor: "#7c3aed",
                color: "#ffffff",
                border: "none",
                borderRadius: "8px",
                fontSize: "12px",
                fontWeight: 600,
                cursor: "pointer",
                boxShadow: "0 2px 8px rgba(124,58,237,0.3)",
              }}
              onClick={() => invoke("open_gaming_viewer").catch(console.warn)}
            >
              <Gamepad2 size={15} /> Open Gaming Screen
            </button>
            <div className="system-status">
              <span className={`status-dot ${selectedDevice ? "ready" : "ready"}`} />
              {selectedDevice ? `${selectedDevice.model || "Device"} Connected` : "Interface ready"}
            </div>
            {currentUser && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  fontSize: "11px",
                  color: syncStatus === "synced" ? "#10b981" : syncStatus === "syncing" ? "#3b82f6" : "#64748b",
                  backgroundColor: "rgba(255,255,255,0.05)",
                  padding: "4px 8px",
                  borderRadius: "6px",
                  border: "1px solid rgba(255,255,255,0.1)",
                }}
                title={syncMessage || "Cloud Backup Status"}
              >
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: "50%",
                    backgroundColor: syncStatus === "synced" ? "#10b981" : syncStatus === "syncing" ? "#3b82f6" : "#f59e0b",
                    display: "inline-block",
                  }}
                />
                <span>{syncStatus === "synced" ? "Cloud Synced" : syncStatus === "syncing" ? "Syncing..." : "Offline"}</span>
              </div>
            )}
            <button className="icon-button" aria-label="Search">
              <Search size={18} />
            </button>
            <button className="icon-button" aria-label="Notifications">
              <Bell size={18} />
            </button>
            <div
              className="avatar"
              style={{ cursor: "pointer", position: "relative" }}
              title={currentUser ? `Signed in as ${currentUser.email}` : "Click to Sign In with Email"}
              onClick={() => setShowAuthModal(true)}
            >
              {currentUser ? currentUser.email.charAt(0).toUpperCase() : "U"}
            </div>
          </div>
        </header>

        <main className="page-content" key={activeSection}>
          {activeSection === "Dashboard" && (
            <DashboardPage
              onNavigate={setActiveSection}
              onOpenOnboarding={() => setShowOnboarding(true)}
              selectedDevice={selectedDevice}
              forwardActive={forwardActive}
              handshakeData={handshakeData}
              activeProfileName={activeProfile.name}
              detectedApp={detectedApp}
            />
          )}
          {activeSection === "My Device" && (
            <DevicePage
              connection={connection}
              setConnection={setConnection}
              selectedDevice={selectedDevice}
              onSelectDevice={setSelectedDevice}
              onDisconnectDevice={() => {
                setSelectedDevice(null);
                setHandshakeData(null);
              }}
              forwardActive={forwardActive}
              forwardPort={forwardPort}
              onToggleForward={handleToggleForward}
              forwardLoading={forwardLoading}
              forwardMessage={forwardMessage}
              handshakeData={handshakeData}
              onInstallCompanion={handleInstallCompanion}
              onLaunchCompanion={handleLaunchCompanion}
              onTestHandshake={handleTestHandshake}
              companionLoading={companionLoading}
              companionMessage={companionMessage}
            />
          )}
          {activeSection === "Mirroring" && (
            <MirroringPage
              selectedDevice={selectedDevice}
              forwardActive={forwardActive}
              forwardPort={forwardPort}
              handshakeData={handshakeData}
              onNavigate={setActiveSection}
            />
          )}
          {activeSection === "Gaming" && activeProfile && (
            <GamingPage
              key={activeProfile.id}
              activeProfile={activeProfile}
              profiles={profiles}
              selectedProfileId={selectedProfileId}
              onSelectProfile={setSelectedProfileId}
              onDuplicateProfile={duplicateActiveProfile}
              onSaveProfile={saveProfile}
              selectedDevice={selectedDevice}
              detectedApp={detectedApp}
              autoGameDetection={globalSettings.autoGameDetection}
              onToggleAutoGameDetection={(enabled) =>
                setGlobalSettings((s) => ({ ...s, autoGameDetection: enabled }))
              }
            />
          )}
          {activeSection === "Profiles" && (
            <ProfilesPage
              profiles={profiles}
              selectedProfileId={selectedProfileId}
              onSelectProfile={setSelectedProfileId}
              onCreateProfile={createProfile}
              onDeleteProfile={deleteProfile}
              onRenameProfile={renameProfile}
              onUpdateProfilePackage={updateProfilePackage}
              onSetDefaultProfile={setDefaultProfile}
            />
          )}
          {activeSection === "Settings" && (
            <SettingsPage
              onOpenOnboarding={() => setShowOnboarding(true)}
              handshakeData={handshakeData}
            />
          )}
        </main>
      </section>

      <OnboardingModal
        isOpen={showOnboarding}
        onClose={() => setShowOnboarding(false)}
        selectedDevice={selectedDevice}
        onNavigate={setActiveSection}
      />

      {showAuthModal && (
        <AuthModal
          isOpen={showAuthModal}
          currentUser={currentUser}
          syncStatus={syncStatus}
          syncMessage={syncMessage}
          lastSyncTime={lastSyncTime}
          onClose={() => setShowAuthModal(false)}
          onUserChange={(user) => {
            setCurrentUser(user);
          }}
          onTriggerSync={async () => {
            if (!currentUser) return;
            setSyncStatus("syncing");
            setSyncMessage("Manually syncing HUD profiles to cloud...");
            const res = await CloudSyncService.backupHud(profiles, globalSettings);
            if (res.status === "success") {
              setSyncStatus("synced");
              setSyncMessage("Cloud backup up to date.");
              setLastSyncTime(res.lastSyncTime);
            } else if (res.status === "conflict") {
              setSyncStatus("conflict");
              setSyncMessage("Conflict: cloud has newer data. Restoring latest cloud layout...");
              const rest = await CloudSyncService.restoreHud();
              if (rest.profiles && rest.profiles.length > 0) setProfiles(rest.profiles);
              if (rest.globalSettings) setGlobalSettings(rest.globalSettings);
              setSyncStatus("synced");
            } else {
              setSyncStatus("offline");
              setSyncMessage(res.message);
            }
          }}
        />
      )}
    </main>
  );
}

export default App;
