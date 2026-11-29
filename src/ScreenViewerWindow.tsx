import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Maximize2,
  Minimize2,
  X,
  Activity,
  ChevronLeft,
  Circle,
  Square,
} from "lucide-react";
import { LiveMirrorCanvas, type ScaleMode, type TouchCoordinateEvent } from "./LiveMirrorCanvas";

export function ScreenViewerWindow() {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [scaleMode, setScaleMode] = useState<ScaleMode>("fit");
  const [targetFps, setTargetFps] = useState<number | "auto">("auto");
  const [measuredFps, setMeasuredFps] = useState<number>(0);
  const [showToolbar, setShowToolbar] = useState(true);
  const [showHud, setShowHud] = useState(false);
  const [inputLatency, setInputLatency] = useState<number>(12);
  const isWheelInFlightRef = useRef(false);

  useEffect(() => {
    // Initialize fullscreen state accurately from window
    getCurrentWindow().isFullscreen().then(setIsFullscreen).catch(() => {});

    // Ensure video stream is active, reusing existing stream if already running
    invoke("start_video_stream", { port: 28101, mode: "reuse" }).catch(() => {});
    invoke("request_stream_keyframe").catch(() => {});

    const handleKeyDown = async (e: KeyboardEvent) => {
      if (e.key === "F11") {
        e.preventDefault();
        try {
          const win = getCurrentWindow();
          const current = await win.isFullscreen();
          await win.setFullscreen(!current);
          setIsFullscreen(!current);
        } catch (_) {}
      } else if (e.key === "Escape") {
        try {
          const win = getCurrentWindow();
          const current = await win.isFullscreen();
          if (current) {
            await win.setFullscreen(false);
            setIsFullscreen(false);
          }
        } catch (_) {}
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const toggleFullscreen = async () => {
    try {
      const win = getCurrentWindow();
      const current = await win.isFullscreen();
      await win.setFullscreen(!current);
      setIsFullscreen(!current);
    } catch (_) {}
  };

  const closeWindow = async () => {
    try {
      const win = getCurrentWindow();
      await win.close();
    } catch (_) {}
  };

  const handleTap = (e: TouchCoordinateEvent) => {
    const t0 = performance.now();
    invoke("send_input_tap", { x: e.normX, y: e.normY, duration: 40 })
      .then(() => setInputLatency(Math.max(2, Math.round(performance.now() - t0))))
      .catch(console.warn);
  };

  const handleWheelScroll = (_deltaX: number, deltaY: number, coords: TouchCoordinateEvent) => {
    if (isWheelInFlightRef.current) return;
    isWheelInFlightRef.current = true;
    const step = 0.15;
    const endY = deltaY > 0 ? Math.max(0, coords.normY - step) : Math.min(1, coords.normY + step);
    const t0 = performance.now();
    invoke("send_input_swipe", {
      startX: coords.normX,
      startY: coords.normY,
      endX: coords.normX,
      endY,
      duration: 120,
    })
      .then(() => setInputLatency(Math.max(2, Math.round(performance.now() - t0))))
      .catch(console.warn)
      .finally(() => {
        isWheelInFlightRef.current = false;
      });
  };

  const handlePointerDown = (_coords: TouchCoordinateEvent, button: number) => {
    // Right click acts as Android Back button
    if (button === 2) {
      const t0 = performance.now();
      invoke("send_input_tap", { x: 0.2, y: 0.98, duration: 40 })
        .then(() => setInputLatency(Math.max(2, Math.round(performance.now() - t0))))
        .catch(console.warn);
    }
  };

  const handlePointerMove = (_coords: TouchCoordinateEvent, _isDown: boolean) => {
    // Pointer move handled via gestures to avoid flooding ADB
  };

  const handleFpsChange = (fps: number | "auto") => {
    setTargetFps(fps);
    const numFps = fps === "auto" ? 120 : fps;
    invoke("set_stream_framerate", { fps: numFps }).catch(() => {});
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "#05070c",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        userSelect: "none",
        fontFamily: "'Inter', system-ui, sans-serif",
      }}
      onMouseEnter={() => setShowToolbar(true)}
    >
      {/* Live Video Canvas */}
      <div style={{ flex: 1, position: "relative", width: "100%", height: "100%" }}>
        <LiveMirrorCanvas
          isMirroring={true}
          scaleMode={scaleMode}
          targetFps={targetFps}
          onMeasuredFpsUpdate={setMeasuredFps}
          onTap={handleTap}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onWheelScroll={handleWheelScroll}
          showDebugOverlay={showHud}
        />
      </div>

      {/* Floating Minimal Toolbar */}
      {showToolbar && (
        <div
          style={{
            position: "absolute",
            top: 14,
            left: "50%",
            transform: "translateX(-50%)",
            display: "flex",
            alignItems: "center",
            gap: "8px",
            backgroundColor: "rgba(15, 23, 42, 0.85)",
            backdropFilter: "blur(12px)",
            border: "1px solid rgba(255, 255, 255, 0.12)",
            borderRadius: "24px",
            padding: "6px 14px",
            boxShadow: "0 8px 32px rgba(0, 0, 0, 0.5)",
            zIndex: 1000,
            transition: "opacity 0.2s ease",
          }}
        >
          {/* Quick Android System Keys */}
          <div style={{ display: "flex", alignItems: "center", gap: "4px", paddingRight: "8px", borderRight: "1px solid rgba(255, 255, 255, 0.1)" }}>
            <button
              title="Android Back"
              onClick={() => invoke("send_input_tap", { x: 0.2, y: 0.98, duration: 40 })}
              style={iconBtnStyle}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              title="Android Home"
              onClick={() => invoke("send_input_tap", { x: 0.5, y: 0.98, duration: 40 })}
              style={iconBtnStyle}
            >
              <Circle size={14} />
            </button>
            <button
              title="Android Recents"
              onClick={() => invoke("send_input_tap", { x: 0.8, y: 0.98, duration: 40 })}
              style={iconBtnStyle}
            >
              <Square size={13} />
            </button>
          </div>

          {/* Scale Mode */}
          <div style={{ display: "flex", alignItems: "center", gap: "2px" }}>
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

          <div style={{ width: "1px", height: "16px", backgroundColor: "rgba(255, 255, 255, 0.1)" }} />

          {/* Target Refresh Rate */}
          <select
            value={targetFps}
            onChange={(e) => handleFpsChange(e.target.value === "auto" ? "auto" : Number(e.target.value))}
            style={{
              backgroundColor: "rgba(30, 41, 59, 0.8)",
              border: "1px solid rgba(255, 255, 255, 0.1)",
              borderRadius: "12px",
              color: "#e2e8f0",
              fontSize: "11px",
              padding: "4px 8px",
              cursor: "pointer",
              outline: "none",
            }}
          >
            <option value="auto">Auto (120 Max)</option>
            <option value={90}>90 FPS</option>
            <option value={120}>120 FPS</option>
            <option value={144}>144 FPS (Monitor)</option>
            <option value={166} disabled>166 FPS (Unsupported)</option>
          </select>

          {/* Toggle HUD */}
          <button
            title="Toggle Performance HUD"
            onClick={() => setShowHud((h) => !h)}
            style={{
              ...iconBtnStyle,
              color: showHud ? "#10b981" : "#94a3b8",
            }}
          >
            <Activity size={15} />
          </button>

          {/* Fullscreen Toggle */}
          <button
            title={isFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen (F11)"}
            onClick={toggleFullscreen}
            style={iconBtnStyle}
          >
            {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>

          {/* Close Window */}
          <button
            title="Close Viewer"
            onClick={closeWindow}
            style={{ ...iconBtnStyle, color: "#f87171" }}
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Floating Status Pill */}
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
        <span style={{ color: "#10b981" }}>● Live</span>
        <span>{measuredFps} FPS</span>
        <span>{inputLatency}ms Latency</span>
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
  transition: "color 0.15s, background-color 0.15s",
};

const pillBtnStyle: React.CSSProperties = {
  border: "none",
  borderRadius: "10px",
  fontSize: "10px",
  fontWeight: 600,
  padding: "3px 8px",
  cursor: "pointer",
  letterSpacing: "0.5px",
};
