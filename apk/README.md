# UNI Controls — Android Companion App

This directory contains the pre-built companion APK for the physical Android device.

## File
- **`uni-controls-companion.apk`** — High-performance native Android companion service for UNI Controls.

## Installation via USB ADB
Ensure USB debugging is enabled on your phone and run:
```bash
adb install -r apk/uni-controls-companion.apk
```

## Features
- Low-latency native `MediaProjection` H.264 screen capture at 120 FPS.
- Ultra-low latency TCP command injection service on port `28100`.
- Native high-performance video streaming on port `28101`.
- Android 10 through Android 16 (SDK 36) support.
