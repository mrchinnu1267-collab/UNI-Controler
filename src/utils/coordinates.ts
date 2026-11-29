/**
 * Coordinate Transformation Utility for UNI Controls
 * 
 * Provides unified, mathematically rigorous conversions between:
 * 1. Client mouse / pointer coordinates
 * 2. Application container bounding box
 * 3. Active rendered video rectangle (Fit, Fill, Stretch, Fullscreen)
 * 4. Normalized [0, 1] device-independent coordinates
 * 5. Physical Android display coordinates across Portrait (0°, 180°) and Landscape (90°, 270°)
 */

export type ScaleMode = "fit" | "fill" | "stretch";

export interface VideoRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface NormalizedPoint {
  normX: number;
  normY: number;
}

export interface ContainerPoint {
  x: number;
  y: number;
}

export interface DevicePoint {
  deviceX: number;
  deviceY: number;
}

/**
 * Calculates the exact rendered video rectangle inside a container.
 * Accounts for letterboxing (horizontal bars) and pillarboxing (vertical bars).
 */
export function calculateVideoRect(
  containerW: number,
  containerH: number,
  videoW: number,
  videoH: number,
  scaleMode: ScaleMode = "fit"
): VideoRect {
  if (containerW <= 0 || containerH <= 0 || videoW <= 0 || videoH <= 0) {
    return { left: 0, top: 0, width: containerW, height: containerH };
  }

  if (scaleMode === "stretch") {
    return {
      left: 0,
      top: 0,
      width: containerW,
      height: containerH,
    };
  }

  const containerAspect = containerW / containerH;
  const videoAspect = videoW / videoH;

  if (scaleMode === "fill") {
    if (containerAspect > videoAspect) {
      // Container wider than video -> crop top/bottom
      const width = containerW;
      const height = containerW / videoAspect;
      const top = (containerH - height) / 2;
      return { left: 0, top, width, height };
    } else {
      // Container taller than video -> crop left/right
      const height = containerH;
      const width = containerH * videoAspect;
      const left = (containerW - width) / 2;
      return { left, top: 0, width, height };
    }
  }

  // Default: "fit" (entire video visible, black bars if aspect mismatch)
  if (containerAspect > videoAspect) {
    // Pillarbox: vertical black bars on left/right
    const height = containerH;
    const width = containerH * videoAspect;
    const left = (containerW - width) / 2;
    return { left, top: 0, width, height };
  } else {
    // Letterbox: horizontal black bars on top/bottom
    const width = containerW;
    const height = containerW / videoAspect;
    const top = (containerH - height) / 2;
    return { left: 0, top, width, height };
  }
}

/**
 * Converts client mouse coordinates (e.g. from PointerEvent / MouseEvent)
 * to normalized [0, 1] coordinates strictly relative to the active video rectangle.
 * Clamps coordinates to [0, 1] to prevent out-of-bounds Android touches.
 */
export function clientToNormalized(
  clientX: number,
  clientY: number,
  containerRect: DOMRect | { left: number; top: number; width: number; height: number },
  videoRect: VideoRect
): NormalizedPoint {
  const relX = clientX - containerRect.left;
  const relY = clientY - containerRect.top;

  // Offset by video visible rect
  const videoRelX = relX - videoRect.left;
  const videoRelY = relY - videoRect.top;

  if (videoRect.width <= 0 || videoRect.height <= 0) {
    return { normX: 0.5, normY: 0.5 };
  }

  const rawNormX = videoRelX / videoRect.width;
  const rawNormY = videoRelY / videoRect.height;

  return {
    normX: Math.max(0, Math.min(1, rawNormX)),
    normY: Math.max(0, Math.min(1, rawNormY)),
  };
}

/**
 * Converts normalized [0, 1] coordinates to pixel coordinates relative to the container.
 * Used for positioning control badges and HUD markers directly on top of the video content.
 */
export function normalizedToContainerPixels(
  normX: number,
  normY: number,
  videoRect: VideoRect
): ContainerPoint {
  return {
    x: videoRect.left + normX * videoRect.width,
    y: videoRect.top + normY * videoRect.height,
  };
}

/**
 * Converts normalized [0, 1] coordinates to physical Android device pixels.
 */
export function normalizedToDevicePixels(
  normX: number,
  normY: number,
  physicalWidth: number,
  physicalHeight: number,
  rotation: number = 0
): DevicePoint {
  // If rotated 90 or 270 degrees, dimensions swap
  const isLandscape = rotation === 1 || rotation === 3 || physicalWidth > physicalHeight;
  const targetW = isLandscape ? Math.max(physicalWidth, physicalHeight) : Math.min(physicalWidth, physicalHeight);
  const targetH = isLandscape ? Math.min(physicalWidth, physicalHeight) : Math.max(physicalWidth, physicalHeight);

  return {
    deviceX: Math.round(normX * targetW),
    deviceY: Math.round(normY * targetH),
  };
}
