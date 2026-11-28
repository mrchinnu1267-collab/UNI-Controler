# UNI Controls — Screen Mirroring Guide

UNI Controls features an in-house screen capture and rendering engine built on Android's `MediaProjection` and Windows `WebCodecs` standards.

---

## Architecture Overview

```
[Android Physical Phone]
   │ (MediaProjection VirtualDisplay)
   ▼
[Hardware MediaCodec Encoder] (H.264 AVC Baseline Level 3.1)
   │
   ▼ (TCP stream on port 28101 with UNIV packet framing)
[Tauri Video Receiver] (Rust non-blocking async network thread)
   │
   ▼ (Tauri Event: video-packet)
[WebCodecs VideoDecoder] (Chromium hardware-accelerated decode)
   │
   ▼
[HTML5 Canvas <LiveMirrorCanvas>]
```

---

## Operating Modes & Quality Settings

1. **Auto (Hardware 720p - Recommended):**  
   Encodes at 720p scaled to match your phone's aspect ratio (e.g. 720x1600 on 20:9 displays). Delivers steady 30–40 FPS at 2.0–4.0 Mbps.
2. **Dirty-Region Throttling:**  
   When the phone screen is static, the encoder automatically lowers frame output to ~1.3 FPS to conserve phone battery and eliminate PC CPU waste.
3. **Keyframe on Connect:**  
   Whenever a client connects to port 28101, the companion server automatically requests an immediate sync-frame (`PARAMETER_KEY_REQUEST_SYNC_FRAME`), ensuring instantaneous rendering without waiting for the next I-frame interval.

---

## Controls & Keyboard Shortcuts
- **Fullscreen:** Click the **Fullscreen** button in the mirror toolbar or press `F11`.
- **Quality Selector:** Choose between 720p Auto and alternative profiles from the configuration panel.
- **Orientation:** Supports instant toggle between Portrait and Landscape display modes.
