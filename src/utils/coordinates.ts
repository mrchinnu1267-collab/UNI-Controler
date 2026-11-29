/**
 * Coordinate Transformation Utility for UNI Controls
 * 
 * Provides unified, mathematically verified conversions between:
 * 1. Client mouse / pointer coordinates
 * 2. Application container bounding box
 * 3. Active rendered video rectangle (Fit, Fill, Stretch, Fullscreen)
 * 4. Normalized [0, 1] device-independent coordinates
 * 5. Physical Android display coordinates across Portrait and Landscape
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

export interface ClickMappingResult {
  isInside: boolean;
  normX: number;
  normY: number;
  deviceX: number;
  deviceY: number;
  videoRect: VideoRect;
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
    return { left: 0, top: 0, width: Math.max(0, containerW), height: Math.max(0, containerH) };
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
 * Checks whether a click relative to the container falls strictly inside the rendered video content.
 * Returns false for clicks on black bars (letterbox/pillarbox).
 */
export function isPointInsideVideo(
  relX: number,
  relY: number,
  containerW: number,
  containerH: number,
  videoRect: VideoRect,
  scaleMode: ScaleMode = "fit"
): boolean {
  if (relX < 0 || relX > containerW || relY < 0 || relY > containerH) {
    return false;
  }

  if (scaleMode === "fit") {
    return (
      relX >= videoRect.left &&
      relX <= videoRect.left + videoRect.width &&
      relY >= videoRect.top &&
      relY <= videoRect.top + videoRect.height
    );
  }

  // In fill or stretch, video covers the entire container
  return true;
}

/**
 * Converts client mouse coordinates (from PointerEvent / MouseEvent)
 * to normalized [0, 1] coordinates strictly relative to the active video rectangle.
 * Clamps coordinates to [0, 1].
 */
export function clientToNormalized(
  clientX: number,
  clientY: number,
  containerRect: DOMRect | { left: number; top: number; width: number; height: number },
  videoRect: VideoRect
): NormalizedPoint {
  const relX = clientX - containerRect.left;
  const relY = clientY - containerRect.top;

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
 * Converts normalized [0, 1] coordinates to physical Android device pixels.
 * Strictly clamps within [0, targetW - 1] and [0, targetH - 1].
 */
export function normalizedToDevicePixels(
  normX: number,
  normY: number,
  physicalWidth: number,
  physicalHeight: number,
  isLandscape: boolean = false
): DevicePoint {
  const targetW = isLandscape
    ? Math.max(physicalWidth, physicalHeight)
    : Math.min(physicalWidth, physicalHeight);
  const targetH = isLandscape
    ? Math.min(physicalWidth, physicalHeight)
    : Math.max(physicalWidth, physicalHeight);

  const maxX = Math.max(0, targetW - 1);
  const maxY = Math.max(0, targetH - 1);

  const devX = Math.min(maxX, Math.max(0, Math.round(normX * targetW)));
  const devY = Math.min(maxY, Math.max(0, Math.round(normY * targetH)));

  return {
    deviceX: devX,
    deviceY: devY,
  };
}

/**
 * Complete single click mapping from screen to Android device.
 * Computes video rectangle, checks bounds, and returns normalized and physical coordinates.
 */
export function mapClickToDevice(
  clientX: number,
  clientY: number,
  containerRect: DOMRect | { left: number; top: number; width: number; height: number },
  videoW: number,
  videoH: number,
  scaleMode: ScaleMode = "fit",
  physicalWidth: number = 1080,
  physicalHeight: number = 2400,
  isLandscape: boolean = false
): ClickMappingResult {
  const containerW = containerRect.width;
  const containerH = containerRect.height;

  const vRect = calculateVideoRect(containerW, containerH, videoW, videoH, scaleMode);
  const relX = clientX - containerRect.left;
  const relY = clientY - containerRect.top;

  const inside = isPointInsideVideo(relX, relY, containerW, containerH, vRect, scaleMode);
  if (!inside || vRect.width <= 0 || vRect.height <= 0) {
    return {
      isInside: false,
      normX: 0,
      normY: 0,
      deviceX: 0,
      deviceY: 0,
      videoRect: vRect,
    };
  }

  const normX = Math.max(0, Math.min(1, (relX - vRect.left) / vRect.width));
  const normY = Math.max(0, Math.min(1, (relY - vRect.top) / vRect.height));

  const dev = normalizedToDevicePixels(normX, normY, physicalWidth, physicalHeight, isLandscape);

  return {
    isInside: true,
    normX,
    normY,
    deviceX: dev.deviceX,
    deviceY: dev.deviceY,
    videoRect: vRect,
  };
}
