# UNI Controls — Gaming Controls & Profiles Guide

UNI Controls provides an emulator-grade visual keymapping editor that translates keyboard and mouse actions into native Android gestures.

---

## Supported Controls

| Control Kind | Supported Gesture | Default Key | Usage |
| :--- | :--- | :--- | :--- |
| **D-Pad / Joystick** | 4-way & vector drag | `W`, `A`, `S`, `D` | Character / vehicle analog movement |
| **Action Tap** | Single short tap ($50\text{ ms}$) | Configurable key or mouse click | Skill triggers, jump, attack |
| **Long Press** | Sustained hold ($>500\text{ ms}$) | Configurable key or mouse click | Aim-down-sights (ADS), charge attacks |
| **Burst Tap** | Rapid sequential tap burst | `R` (Reload) or custom | Rapid-fire weapons, quick reload |
| **Directional Swipe**| Linear vector swipe | Arrow keys or custom | Menu navigation, camera flicks |
| **Free Look** | 360° mouse camera panning | `Mouse1` (Middle Click) | Free look / camera rotation |

---

## Visual Keymapping Editor Workflow

1. Go to the **Gaming** screen.
2. Click **Edit Keymaps** in the top-right header.
3. **Move a Control:** Click and drag any overlay circle to reposition it over the desired in-game button.
4. **Change Key Binding:** Click the control circle to select it, then press the desired keyboard key or click a mouse button (Left, Middle, Right).
5. **Adjust Radius & Opacity:** Use the inspector sliders to adjust gesture vector length and opacity.
6. **Save Changes:** Click **Save Changes** in the top bar.

---

## Game-Specific Profiles & Automatic App Detection

- **Package Binding:** Each profile can be linked to an Android application ID (e.g. `com.dts.freefireth` for Free Fire).
- **Auto-Detection:** When **Auto-detect games** is enabled, UNI Controls polls the phone's active window every 1.5 seconds via `get_foreground_app`. When you switch games on your phone, UNI Controls automatically switches the active keymapping profile!
- **Default Fallback:** When you return to the home screen or another unlinked app, UNI Controls cleanly restores your designated **Default Profile**.
- **JSON Import / Export:** Export schemes to `.json` files to share with friends or back up your configurations.
