import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";

interface VideoPacket {
  packetType: number; // 1=CONFIG, 2=KEYFRAME, 3=DELTA
  width: number;
  height: number;
  ptsUs: number;
  dataBase64: string;
}

interface VideoStreamState {
  isStreaming: boolean;
  width: number;
  height: number;
  fps: number;
  bytesReceived: number;
  framesReceived: number;
  error?: string | null;
}

interface DiagnosticStats {
  rxPackets: number;
  rxConfig: number;
  rxKeyframe: number;
  rxDelta: number;
  nalTypesSeen: string;
  chunksFed: number;
  decodedFrames: number;
  queueSize: number;
  decoderState: string;
  activeCodec: string;
  lastError: string | null;
  lastDecodeTime: number;
  decodedFps: number;
  renderedFps: number;
  avgFrameIntervalMs: number;
  droppedFrames: number;
}

export type ScaleMode = "fit" | "fill" | "stretch";

export interface TouchCoordinateEvent {
  canvasX: number;
  canvasY: number;
  visibleLeft: number;
  visibleTop: number;
  visibleWidth: number;
  visibleHeight: number;
  normX: number;
  normY: number;
}

export function LiveMirrorCanvas({
  isMirroring,
  className,
  style,
  scaleMode = "fit",
  targetFps = "auto",
  onMeasuredFpsUpdate,
  onTap,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onWheelScroll,
  onOrientationChange,
  showDebugOverlay = false,
  disableInput = false,
}: {
  isMirroring: boolean;
  className?: string;
  style?: React.CSSProperties;
  scaleMode?: ScaleMode;
  targetFps?: number | "auto";
  onMeasuredFpsUpdate?: (measuredFps: number) => void;
  onOrientationChange?: (orientation: "portrait" | "landscape", dims: { width: number; height: number }) => void;
  onTap?: (e: TouchCoordinateEvent) => void;
  onPointerDown?: (e: TouchCoordinateEvent, button: number) => void;
  onPointerMove?: (e: TouchCoordinateEvent, isDown: boolean) => void;
  onPointerUp?: (e: TouchCoordinateEvent, button: number) => void;
  onWheelScroll?: (deltaX: number, deltaY: number, coords: TouchCoordinateEvent) => void;
  showDebugOverlay?: boolean;
  disableInput?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const decoderRef = useRef<VideoDecoder | null>(null);
  const decodedFpsCounterRef = useRef<number>(0);
  const lastFpsCalcTimeRef = useRef<number>(Date.now());
  const lastFrameTimestampRef = useRef<number>(0);
  const frameIntervalSumRef = useRef<number>(0);
  const frameIntervalCountRef = useRef<number>(0);
  const lastCodecRef = useRef<string>("avc1.428020");
  const hasReceivedKeyframeRef = useRef<boolean>(false);
  const spsRef = useRef<Uint8Array | null>(null);
  const basePtsRef = useRef<number | null>(null);

  const [orientation, setOrientation] = useState<"portrait" | "landscape">("portrait");
  const [videoDims, setVideoDims] = useState<{ width: number; height: number }>({ width: 720, height: 1600 });
  const [debugCoords, setDebugCoords] = useState<{
    laptopX: number;
    laptopY: number;
    normX: number;
    normY: number;
    androidX: number;
    androidY: number;
  } | null>(null);

  const isMouseDownRef = useRef(false);
  const downTimeRef = useRef(0);
  const downCoordsRef = useRef<{ x: number; y: number } | null>(null);
  const hasMovedRef = useRef(false);
  const isMirroringRef = useRef(isMirroring);
  isMirroringRef.current = isMirroring;

  const [stats, setStats] = useState<DiagnosticStats>({
    rxPackets: 0,
    rxConfig: 0,
    rxKeyframe: 0,
    rxDelta: 0,
    nalTypesSeen: "none",
    chunksFed: 0,
    decodedFrames: 0,
    queueSize: 0,
    decoderState: "uninitialized",
    activeCodec: "avc1.428020",
    lastError: null,
    lastDecodeTime: 0,
    decodedFps: 0,
    renderedFps: 0,
    avgFrameIntervalMs: 0,
    droppedFrames: 0,
  });

  const [streamInfo, setStreamInfo] = useState<VideoStreamState>({
    isStreaming: false,
    width: 0,
    height: 0,
    fps: 0,
    bytesReceived: 0,
    framesReceived: 0,
    error: null,
  });
  const streamInfoRef = useRef<VideoStreamState>(streamInfo);
  streamInfoRef.current = streamInfo;

  const statsRef = useRef<DiagnosticStats>(stats);
  statsRef.current = stats;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.width === 0 || canvas.height === 0) {
      canvas.width = 720;
      canvas.height = 1600;
    }
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    const logToBackend = (entry: string) => {
      invoke("log_frontend_pipeline", { entry }).catch(() => { });
    };

    const initDecoder = (codecString = lastCodecRef.current) => {
      if (typeof VideoDecoder === "undefined") {
        console.warn("WebCodecs VideoDecoder API not supported in this runtime environment.");
        setStats((s) => ({ ...s, decoderState: "unsupported", lastError: "WebCodecs not supported" }));
        logToBackend("[INIT] WebCodecs VideoDecoder is undefined!");
        return;
      }
      try {
        if (decoderRef.current && decoderRef.current.state !== "closed") {
          try {
            decoderRef.current.close();
          } catch (_) { }
        }

        const validCodec = codecString.toLowerCase();
        lastCodecRef.current = validCodec;

        const newDecoder = new VideoDecoder({
          output: (frame: VideoFrame) => {
            const currentCanvas = canvasRef.current;
            if (!currentCanvas) {
              frame.close();
              return;
            }

            const frameNow = Date.now();
            decodedFpsCounterRef.current += 1;
            if (lastFrameTimestampRef.current > 0) {
              const diff = frameNow - lastFrameTimestampRef.current;
              frameIntervalSumRef.current += diff;
              frameIntervalCountRef.current += 1;
            }
            lastFrameTimestampRef.current = frameNow;

            if (frameNow - lastFpsCalcTimeRef.current >= 1000) {
              const calculatedFps = decodedFpsCounterRef.current;
              decodedFpsCounterRef.current = 0;
              lastFpsCalcTimeRef.current = frameNow;
              const avgInterval = frameIntervalCountRef.current > 0
                ? frameIntervalSumRef.current / frameIntervalCountRef.current
                : 16.6;
              frameIntervalSumRef.current = 0;
              frameIntervalCountRef.current = 0;

              statsRef.current.decodedFps = calculatedFps;
              statsRef.current.avgFrameIntervalMs = avgInterval;
              logToBackend(`[FPS_MEASURED] Decoded FPS=${calculatedFps}, interval=${avgInterval.toFixed(1)}ms, totalDecoded=${statsRef.current.decodedFrames + 1}`);
              if (onMeasuredFpsUpdate) {
                onMeasuredFpsUpdate(calculatedFps);
              }
            }

            const targetWidth = frame.displayWidth || frame.codedWidth || 720;
            const targetHeight = frame.displayHeight || frame.codedHeight || 1600;

            if (currentCanvas.width !== targetWidth || currentCanvas.height !== targetHeight) {
              currentCanvas.width = targetWidth;
              currentCanvas.height = targetHeight;
              setVideoDims({ width: targetWidth, height: targetHeight });
              const newOrient = targetWidth > targetHeight ? "landscape" : "portrait";
              setOrientation(newOrient);
              if (onOrientationChange) {
                onOrientationChange(newOrient, { width: targetWidth, height: targetHeight });
              }
            }
            ctx.drawImage(frame, 0, 0, currentCanvas.width, currentCanvas.height);

            const curDecoded = statsRef.current.decodedFrames + 1;
            statsRef.current.decodedFrames = curDecoded;
            statsRef.current.queueSize = newDecoder.decodeQueueSize;
            statsRef.current.decoderState = newDecoder.state;
            statsRef.current.lastDecodeTime = Date.now();
            statsRef.current.lastError = null;

            frame.close();
          },
          error: (e: DOMException) => {
            console.error("WebCodecs VideoDecoder error:", e);
            const errStr = e.message || String(e);
            hasReceivedKeyframeRef.current = false;
            logToBackend(`[DECODER_ERROR] DOMException: name=${e.name}, message=${e.message}`);
            statsRef.current.lastError = errStr;
            statsRef.current.decoderState = "error";
            try {
              newDecoder.close();
            } catch (_) { }
            decoderRef.current = null;
          },
        });

        // Test codec support asynchronously
        VideoDecoder.isConfigSupported({
          codec: validCodec,
          avc: { format: "annexb" },
          codedWidth: 720,
          codedHeight: 1600,
        } as any)
          .then((res) => {
            logToBackend(`[CONFIG_SUPPORT] isConfigSupported(annexb)=${res.supported}`);
          })
          .catch((err) => {
            logToBackend(`[CONFIG_SUPPORT] isConfigSupported error: ${err}`);
          });

        // Configure VideoDecoder with hardware acceleration and latency optimization
        try {
          newDecoder.configure({
            codec: validCodec,
            avc: { format: "annexb" },
            optimizeForLatency: true,
            hardwareAcceleration: "prefer-hardware",
          } as any);
          logToBackend(`[DECODER_CONFIG] Successfully configured VideoDecoder with avc.format=annexb for ${validCodec}`);
        } catch (annexErr) {
          logToBackend(`[DECODER_CONFIG] avc.format=annexb threw: ${annexErr}, falling back`);
          newDecoder.configure({
            codec: validCodec,
            optimizeForLatency: true,
            hardwareAcceleration: "prefer-hardware",
          } as any);
        }

        decoderRef.current = newDecoder;
        setStats((s) => ({ ...s, decoderState: newDecoder.state, activeCodec: validCodec }));
      } catch (err) {
        console.warn("Could not initialize WebCodecs decoder:", err);
        logToBackend(`[DECODER_INIT] Failed: ${err}`);
        setStats((s) => ({ ...s, decoderState: "init-failed", lastError: String(err) }));
      }
    };

    initDecoder();

    let rxCounter = 0;

    const unlistenPacketPromise = listen<VideoPacket>("video-packet", (event) => {
      const packet = event.payload;
      if (!packet || !packet.dataBase64) return;

      rxCounter++;
      const currentRx = rxCounter;

      try {
        const binaryString = atob(packet.dataBase64);
        const len = binaryString.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
          bytes[i] = binaryString.charCodeAt(i);
        }

        const hexPreview = Array.from(bytes.slice(0, 16))
          .map((b) => b.toString(16).padStart(2, "0").toUpperCase())
          .join("-");

        // Inspect NAL units present in chunk
        let nalTypes: number[] = [];
        for (let i = 0; i < Math.min(bytes.length - 4, 128); i++) {
          if (
            bytes[i] === 0 &&
            bytes[i + 1] === 0 &&
            (bytes[i + 2] === 1 || (bytes[i + 2] === 0 && bytes[i + 3] === 1))
          ) {
            const offset = bytes[i + 2] === 1 ? i + 3 : i + 4;
            nalTypes.push(bytes[offset] & 0x1f);
          }
        }
        const nalTypesSummary = nalTypes.length > 0 ? nalTypes.join(",") : "none";

        if (currentRx <= 30 || packet.packetType === 1 || packet.packetType === 2 || currentRx % 60 === 0) {
          logToBackend(
            `[REACT_RX] Pkt #${currentRx}: type=${packet.packetType}, len=${bytes.length}, pts=${packet.ptsUs}, NALs=[${nalTypesSummary}], hex=${hexPreview}`
          );
        }

        // Parse CONFIG containing SPS (NAL 7) and PPS (NAL 8)
        if (packet.packetType === 1 || nalTypes.includes(7)) {
          if (nalTypes.includes(7)) {
            spsRef.current = bytes;
          }
          setStats((prev) => ({
            ...prev,
            rxConfig: prev.rxConfig + 1,
            nalTypesSeen: nalTypesSummary,
          }));

          // Detect codec string from SPS
          for (let i = 0; i < bytes.length - 4; i++) {
            if (
              bytes[i] === 0 &&
              bytes[i + 1] === 0 &&
              (bytes[i + 2] === 1 || (bytes[i + 2] === 0 && bytes[i + 3] === 1))
            ) {
              const offset = bytes[i + 2] === 1 ? i + 3 : i + 4;
              const nalType = bytes[offset] & 0x1f;
              if (nalType === 7 && bytes.length >= offset + 4) {
                const profileIdc = bytes[offset + 1].toString(16).padStart(2, "0");
                const profileIop = bytes[offset + 2].toString(16).padStart(2, "0");
                const levelIdc = bytes[offset + 3].toString(16).padStart(2, "0");
                const detectedCodec = `avc1.${profileIdc}${profileIop}${levelIdc}`.toLowerCase();
                logToBackend(`[SPS_PARSED] Detected codec: ${detectedCodec}`);
                if (detectedCodec !== lastCodecRef.current || !decoderRef.current || decoderRef.current.state === "closed") {
                  initDecoder(detectedCodec);
                }
                break;
              }
            }
          }

          // Only return early if this packet is pure config and does NOT contain an IDR video frame
          if (packet.packetType === 1 && !nalTypes.includes(5)) {
            setStats((prev) => ({ ...prev, rxPackets: prev.rxPackets + 1 }));
            return;
          }
        }

        // Determine if chunk contains a keyframe (packetType == 2 OR NAL 5 present)
        const hasIdrSlice = nalTypes.includes(5);
        const isKeyframe = packet.packetType === 2 || hasIdrSlice;

        if (isKeyframe) {
          hasReceivedKeyframeRef.current = true;
        }

        statsRef.current.rxPackets += 1;
        statsRef.current.rxKeyframe += isKeyframe ? 1 : 0;
        statsRef.current.rxDelta += isKeyframe ? 0 : 1;
        statsRef.current.nalTypesSeen = nalTypesSummary;

        // Do not feed delta frames before first keyframe
        if (!hasReceivedKeyframeRef.current) {
          if (currentRx <= 10) {
            logToBackend(`[DECODER_WAIT] Dropping frame #${currentRx} - waiting for initial keyframe`);
          }
          return;
        }

        // Ensure decoder is active
        if (!decoderRef.current || decoderRef.current.state === "closed") {
          initDecoder(lastCodecRef.current);
        }

        const currentDecoder = decoderRef.current;
        if (!currentDecoder || currentDecoder.state !== "configured") {
          logToBackend(`[DECODER_STATE_ERR] Decoder not in configured state: ${currentDecoder?.state}`);
          return;
        }

        let chunkData = bytes;
        if (isKeyframe) {
          const hasSps = nalTypes.includes(7);
          if (!hasSps && spsRef.current) {
            const spsBytes = spsRef.current;
            const merged = new Uint8Array(spsBytes.length + bytes.length);
            merged.set(spsBytes, 0);
            merged.set(bytes, spsBytes.length);
            chunkData = merged;
          }
        }

        // Relative timestamp
        if (basePtsRef.current === null) {
          basePtsRef.current = packet.ptsUs;
        }
        const pts = Math.max(0, packet.ptsUs - basePtsRef.current);

        // Never drop delta/P-frames! Dropping P-frames in H.264 breaks GOP reference chains
        // and causes severe macroblock corruption (purple/green smearing). WebCodecs hardware
        // decoding on modern GPUs comfortably decodes the full stream without frame dropping.

        currentDecoder.decode(
          new EncodedVideoChunk({
            type: isKeyframe ? "key" : "delta",
            timestamp: pts,
            data: chunkData,
          })
        );

        const curFed = statsRef.current.chunksFed + 1;
        statsRef.current.chunksFed = curFed;
        statsRef.current.queueSize = currentDecoder.decodeQueueSize;
        statsRef.current.decoderState = currentDecoder.state;
      } catch (e) {
        console.error("Frame decoding exception:", e);
        logToBackend(`[FRAME_EXCEPTION] ${e}`);
        statsRef.current.lastError = String(e);
      }
    });

    const unlistenStatusPromise = listen<VideoStreamState>("video-status", (event) => {
      setStreamInfo(event.payload);
      streamInfoRef.current = event.payload;
      if (!event.payload.isStreaming) {
        hasReceivedKeyframeRef.current = false;
        basePtsRef.current = null;
      }
    });

    // Smooth 4Hz HUD state update to eliminate React reconciliation overhead on the video thread
    const hudIntervalId = setInterval(() => {
      setStats({ ...statsRef.current });
    }, 250);

    // Periodic HUD snapshot logging every 2 seconds
    const intervalId = setInterval(() => {
      const s = statsRef.current;
      const info = streamInfoRef.current;
      logToBackend(
        `[HUD_SNAPSHOT] RustCapture=${info.framesReceived} (fps=${info.fps}) | JS_Rx=${s.rxPackets} | Key=${s.rxKeyframe} | Fed=${s.chunksFed} | Decoded=${s.decodedFrames} (fps=${s.decodedFps}) | State=${s.decoderState} | Queue=${s.queueSize} | NALs=${s.nalTypesSeen} | Error=${s.lastError || "None"}`
      );
      // If packets are arriving but 0 frames have decoded yet, request an immediate sync frame from Android
      if (s.rxPackets > 0 && s.decodedFrames === 0) {
        invoke("request_stream_keyframe").catch(() => { });
      }
      // If viewer opened before streaming starts, periodically attempt to initiate stream listener
      if (statsRef.current.decodedFrames === 0 && isMirroringRef.current) {
        invoke("start_video_stream", { port: 28101 }).catch(() => { });
      }
    }, 2000);

    return () => {
      clearInterval(hudIntervalId);
      clearInterval(intervalId);
      unlistenPacketPromise.then((unlisten) => unlisten());
      unlistenStatusPromise.then((unlisten) => unlisten());
      if (decoderRef.current && decoderRef.current.state !== "closed") {
        try {
          decoderRef.current.close();
        } catch (_) { }
      }
      decoderRef.current = null;
    };
  }, []);

  const calculateNormalizedCoords = (e: React.MouseEvent<HTMLDivElement>): TouchCoordinateEvent | null => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return null;

    const containerRect = container.getBoundingClientRect();
    const containerW = containerRect.width;
    const containerH = containerRect.height;
    if (containerW === 0 || containerH === 0) return null;

    // Actual video aspect ratio
    const videoW = videoDims.width || 720;
    const videoH = videoDims.height || 1600;
    const videoAspect = videoW / videoH;
    const containerAspect = containerW / containerH;

    let visibleW = 0;
    let visibleH = 0;
    let visibleLeft = 0;
    let visibleTop = 0;

    // Scaling computation (fit, fill, stretch)
    if (scaleMode === "stretch") {
      visibleW = containerW;
      visibleH = containerH;
      visibleLeft = 0;
      visibleTop = 0;
    } else if (scaleMode === "fill") {
      if (containerAspect > videoAspect) {
        // Container wider than video -> crop top/bottom
        visibleW = containerW;
        visibleH = containerW / videoAspect;
        visibleLeft = 0;
        visibleTop = (containerH - visibleH) / 2;
      } else {
        // Container taller than video -> crop left/right
        visibleH = containerH;
        visibleW = containerH * videoAspect;
        visibleLeft = (containerW - visibleW) / 2;
        visibleTop = 0;
      }
    } else {
      // Default: fit (complete screen visible, letterbox/pillarbox)
      if (containerAspect > videoAspect) {
        // Pillarboxing (bars on left/right)
        visibleH = containerH;
        visibleW = containerH * videoAspect;
        visibleLeft = (containerW - visibleW) / 2;
        visibleTop = 0;
      } else {
        // Letterboxing (bars on top/bottom)
        visibleW = containerW;
        visibleH = containerW / videoAspect;
        visibleLeft = 0;
        visibleTop = (containerH - visibleH) / 2;
      }
    }

    const clickX = e.clientX - containerRect.left;
    const clickY = e.clientY - containerRect.top;

    // Check if click was inside active video area
    const clampedX = Math.max(visibleLeft, Math.min(visibleLeft + visibleW, clickX));
    const clampedY = Math.max(visibleTop, Math.min(visibleTop + visibleH, clickY));

    const normX = Math.max(0, Math.min(1, (clampedX - visibleLeft) / visibleW));
    const normY = Math.max(0, Math.min(1, (clampedY - visibleTop) / visibleH));

    // Physical device pixel dimensions matching the active orientation
    const isLand = (videoW > videoH) || (orientation === "landscape");
    const physicalMaxW = isLand ? 2712 : 1220;
    const physicalMaxH = isLand ? 1220 : 2712;

    const androidX = Math.round(normX * physicalMaxW);
    const androidY = Math.round(normY * physicalMaxH);

    setDebugCoords({
      laptopX: Math.round(clickX),
      laptopY: Math.round(clickY),
      normX: parseFloat(normX.toFixed(4)),
      normY: parseFloat(normY.toFixed(4)),
      androidX,
      androidY,
    });

    return {
      canvasX: clickX,
      canvasY: clickY,
      visibleLeft,
      visibleTop,
      visibleWidth: visibleW,
      visibleHeight: visibleH,
      normX,
      normY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    try {
      if (!document.pointerLockElement) {
        e.currentTarget.setPointerCapture(e.pointerId);
      }
    } catch (_) {}
    isMouseDownRef.current = true;
    downTimeRef.current = performance.now();
    hasMovedRef.current = false;
    const coords = calculateNormalizedCoords(e);
    if (coords) {
      downCoordsRef.current = { x: coords.normX, y: coords.normY };
      onPointerDown?.(coords, e.button);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const coords = calculateNormalizedCoords(e);
    if (!coords) return;
    if (isMouseDownRef.current) {
      if (downCoordsRef.current) {
        const dx = Math.abs(coords.normX - downCoordsRef.current.x);
        const dy = Math.abs(coords.normY - downCoordsRef.current.y);
        if (dx > 0.02 || dy > 0.02) {
          hasMovedRef.current = true;
        }
      }
      onPointerMove?.(coords, true);
    } else {
      onPointerMove?.(coords, false);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    try {
      if (!document.pointerLockElement) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch (_) { }
    const coords = calculateNormalizedCoords(e);
    const duration = performance.now() - downTimeRef.current;
    if (coords) {
      onPointerUp?.(coords, e.button);
      // Robust tap detection: allow small physical click jitter (< 2.5% screen distance)
      // Only fire onTap when NOT pointer-locked! (When locked, LMB is dedicated to Fire)
      const isLocked = Boolean(document.pointerLockElement);
      const isSmallMove = !downCoordsRef.current || Math.hypot(coords.normX - downCoordsRef.current.x, coords.normY - downCoordsRef.current.y) < 0.025;
      if (!isLocked && (!hasMovedRef.current || isSmallMove) && duration < 650 && e.button === 0) {
        onTap?.(coords);
      }
    }
    isMouseDownRef.current = false;
    downCoordsRef.current = null;
    hasMovedRef.current = false;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const coords = calculateNormalizedCoords(e);
    if (coords && onWheelScroll) {
      e.preventDefault();
      onWheelScroll(e.deltaX, e.deltaY, coords);
    }
  };

  return (
    <div
      ref={containerRef}
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "#000000",
        borderRadius: 14,
        overflow: "hidden",
        touchAction: "none",
        userSelect: "none",
      }}
      onPointerDown={disableInput ? undefined : handlePointerDown}
      onPointerMove={disableInput ? undefined : handlePointerMove}
      onPointerUp={disableInput ? undefined : handlePointerUp}
      onPointerCancel={disableInput ? undefined : handlePointerUp}
      onWheel={disableInput ? undefined : handleWheel}
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas
        ref={canvasRef}
        className={className}
        style={{
          position: "absolute",
          width: "100%",
          height: "100%",
          maxWidth: "100%",
          maxHeight: "100%",
          objectFit: scaleMode === "fill" ? "cover" : scaleMode === "stretch" ? "fill" : "contain",
          borderRadius: 14,
          display: streamInfo.isStreaming ? "block" : "none",
          pointerEvents: "none",
          ...style,
        }}
      />

      {/* Stream & Full Diagnostic Telemetry Overlay - Docked in top-right, strictly shown when HUD is enabled */}
      {showDebugOverlay && streamInfo.isStreaming && (
        <div
          style={{
            position: "absolute",
            top: 14,
            right: 14,
            backgroundColor: "rgba(10, 15, 30, 0.90)",
            backdropFilter: "blur(10px)",
            color: "#ffffff",
            padding: "8px 14px",
            borderRadius: "10px",
            fontSize: "11px",
            fontFamily: "monospace",
            pointerEvents: "none",
            display: "flex",
            flexDirection: "column",
            gap: "4px",
            border: "1px solid rgba(255, 255, 255, 0.18)",
            boxShadow: "0 4px 20px rgba(0,0,0,0.5)",
            zIndex: 100,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <span style={{ color: stats.decodedFrames > 0 ? "#10b981" : "#f59e0b", fontSize: "14px" }}>●</span>
            <span style={{ fontWeight: 700, color: "#38bdf8" }}>{streamInfo.width || 720}x{streamInfo.height || 1600}</span>
            <span>|</span>
            <span>Target: <strong style={{ color: "#a78bfa" }}>{targetFps === "auto" ? "Auto (120 Max)" : `${targetFps} FPS`}</strong></span>
            <span>|</span>
            <span style={{ color: stats.decodedFps >= 50 ? "#4ade80" : "#fbbf24", fontWeight: 700 }}>
              Decoded: {stats.decodedFps} FPS
            </span>
            <span>|</span>
            <span style={{ color: "#38bdf8" }}>Rx: {streamInfo.fps} FPS</span>
            <span>|</span>
            <span>Bitrate: <strong>{((streamInfo.bytesReceived * 8) / 1024 / 1024 / Math.max(1, (stats.decodedFrames / Math.max(1, stats.decodedFps || 30)))).toFixed(1)} Mbps</strong></span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "10px", color: "#94a3b8", fontSize: "10px", flexWrap: "wrap" }}>
            <span>Queue: <strong style={{ color: stats.queueSize > 2 ? "#f87171" : "#34d399" }}>{stats.queueSize}</strong></span>
            <span>Interval: <strong>{stats.avgFrameIntervalMs.toFixed(1)}ms</strong></span>
            <span>Frames: <strong>{stats.decodedFrames}</strong></span>
            <span>Dropped: <strong style={{ color: stats.droppedFrames > 0 ? "#fbbf24" : "#94a3b8" }}>{stats.droppedFrames}</strong></span>
            <span>Hardware Max: <strong style={{ color: "#38bdf8" }}>120 Hz</strong></span>
            <span>Host Display: <strong style={{ color: "#38bdf8" }}>144 Hz</strong></span>
          </div>

          {stats.lastError && (
            <div style={{ color: "#f87171", fontSize: "10px", marginTop: "2px" }}>
              Error: {stats.lastError}
            </div>
          )}
        </div>
      )}

      {/* Real-time Touch Calibration & Debug Overlay */}
      {showDebugOverlay && debugCoords && (
        <div
          style={{
            position: "absolute",
            bottom: 10,
            left: 10,
            zIndex: 10,
            backgroundColor: "rgba(15, 23, 42, 0.85)",
            backdropFilter: "blur(6px)",
            color: "#38bdf8",
            padding: "5px 10px",
            borderRadius: "6px",
            fontSize: "10px",
            fontFamily: "monospace",
            pointerEvents: "none",
            border: "1px solid rgba(56, 189, 248, 0.3)",
            display: "flex",
            gap: "10px",
          }}
        >
          <span>Cursor: ({debugCoords.laptopX}, {debugCoords.laptopY})</span>
          <span>Norm: ({(debugCoords.normX * 100).toFixed(1)}%, {(debugCoords.normY * 100).toFixed(1)}%)</span>
          <span style={{ color: "#4ade80", fontWeight: 600 }}>Android: ({debugCoords.androidX}, {debugCoords.androidY})</span>
          <span style={{ color: "#cbd5e1" }}>[{orientation.toUpperCase()}]</span>
        </div>
      )}

      {/* Explicit Connection States Overlay (Requirement 9) */}
      {stats.decodedFrames === 0 && (() => {
        let title = "Waiting for phone connection";
        let subtitle = "Connect your Android device via USB and ensure screen mirroring is active.";
        let dotColor = "#f59e0b";
        let borderColor = "rgba(245, 158, 11, 0.4)";
        let btnText = "Retry Connection";
        let onBtnClick = () => { invoke("start_video_stream", { port: 28101 }).catch(() => {}); };

        if (stats.decoderState === "error" || stats.lastError) {
          title = "Video decoding error";
          subtitle = stats.lastError || "WebCodecs decoder encountered a configuration or decoding failure";
          dotColor = "#ef4444";
          borderColor = "rgba(239, 68, 68, 0.4)";
          btnText = "Reset Decoder";
          onBtnClick = () => { invoke("request_stream_keyframe").catch(() => {}); };
        } else if (stats.rxPackets > 0) {
          title = "Connecting decoder";
          subtitle = `Received ${stats.rxPackets} packets (${stats.rxKeyframe} keyframes). Initializing WebCodecs...`;
          dotColor = "#3b82f6";
          borderColor = "rgba(59, 130, 246, 0.4)";
          btnText = "Request Keyframe";
          onBtnClick = () => { invoke("request_stream_keyframe").catch(() => {}); };
        } else if (streamInfo.isStreaming) {
          title = "Waiting for video frames";
          subtitle = "Connected to video stream receiver. Waiting for initial phone frame...";
          dotColor = "#a855f7";
          borderColor = "rgba(168, 85, 247, 0.4)";
          btnText = "Sync Stream";
          onBtnClick = () => { invoke("request_stream_keyframe").catch(() => {}); };
        } else if (!isMirroring) {
          title = "Stream disconnected";
          subtitle = "Screen mirroring is currently stopped. Click to reconnect.";
          dotColor = "#6b7280";
          borderColor = "rgba(107, 114, 128, 0.3)";
          btnText = "Connect Stream";
          onBtnClick = () => { invoke("start_video_stream", { port: 28101 }).catch(() => {}); };
        }

        return (
          <div
            style={{
              position: "absolute",
              zIndex: 30,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: "10px",
              padding: "20px 28px",
              backgroundColor: "rgba(10, 15, 30, 0.92)",
              border: `1px solid ${borderColor}`,
              borderRadius: "14px",
              boxShadow: "0 10px 32px rgba(0,0,0,0.6)",
              maxWidth: "380px",
              textAlign: "center",
              backdropFilter: "blur(12px)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  backgroundColor: dotColor,
                  boxShadow: `0 0 8px ${dotColor}`,
                  display: "inline-block",
                }}
              />
              <span style={{ fontSize: "14px", fontWeight: 700, color: "#ffffff" }}>
                {title}
              </span>
            </div>
            <span style={{ fontSize: "11px", color: "#94a3b8", lineHeight: 1.4 }}>
              {subtitle}
            </span>
            <button
              onClick={onBtnClick}
              style={{
                marginTop: "4px",
                fontSize: "11px",
                padding: "6px 14px",
                borderRadius: "8px",
                border: "1px solid rgba(255, 255, 255, 0.15)",
                backgroundColor: "rgba(255, 255, 255, 0.08)",
                color: "#ffffff",
                cursor: "pointer",
                fontWeight: 600,
              }}
            >
              {btnText}
            </button>
          </div>
        );
      })()}
    </div>
  );
}
