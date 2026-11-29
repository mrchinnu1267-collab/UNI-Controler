use serde::{Deserialize, Serialize};
use std::env;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AndroidDevice {
    pub serial: String,
    pub state: String,
    pub model: Option<String>,
    pub product: Option<String>,
    pub device: Option<String>,
    pub transport_id: Option<String>,
    pub authorized: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdbScanResult {
    pub adb_available: bool,
    pub adb_path: Option<String>,
    pub adb_version: Option<String>,
    pub devices: Vec<AndroidDevice>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AdbForwardEntry {
    pub serial: String,
    pub local: String,
    pub remote: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdbForwardResult {
    pub success: bool,
    pub serial: String,
    pub local_port: u16,
    pub remote_port: u16,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CompanionCapabilities {
    pub screen_capture: bool,
    pub input_injection: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CompanionHandshakeAck {
    pub r#type: String,
    pub protocol_version: u32,
    pub companion_version: String,
    pub capabilities: CompanionCapabilities,
    #[serde(default)]
    pub message: Option<String>,
}

fn push_candidate(candidates: &mut Vec<PathBuf>, path: PathBuf) {
    if !candidates.iter().any(|existing| existing == &path) {
        candidates.push(path);
    }
}

pub fn find_adb() -> Option<PathBuf> {
    let mut candidates = Vec::new();

    // 1. Check relative to current executable (installed application package)
    if let Ok(exe) = env::current_exe() {
        if let Some(parent) = exe.parent() {
            push_candidate(&mut candidates, parent.join("resources").join("platform-tools").join("adb.exe"));
            push_candidate(&mut candidates, parent.join("platform-tools").join("adb.exe"));
            push_candidate(&mut candidates, parent.join("adb.exe"));
        }
    }

    // 2. Check current working directory & development resources
    if let Ok(cwd) = env::current_dir() {
        push_candidate(&mut candidates, cwd.join("src-tauri").join("resources").join("platform-tools").join("adb.exe"));
        push_candidate(&mut candidates, cwd.join("resources").join("platform-tools").join("adb.exe"));
        push_candidate(&mut candidates, cwd.join("platform-tools").join("adb.exe"));
        push_candidate(&mut candidates, cwd.join("adb.exe"));
    }

    if let Ok(explicit) = env::var("ADB") {
        let value = PathBuf::from(explicit);
        if value.is_file() {
            push_candidate(&mut candidates, value);
        }
    }

    for variable in ["ANDROID_SDK_ROOT", "ANDROID_HOME"] {
        if let Ok(root) = env::var(variable) {
            push_candidate(
                &mut candidates,
                PathBuf::from(root).join("platform-tools").join("adb.exe"),
            );
        }
    }

    if let Ok(local_app_data) = env::var("LOCALAPPDATA") {
        push_candidate(
            &mut candidates,
            PathBuf::from(local_app_data)
                .join("Android")
                .join("Sdk")
                .join("platform-tools")
                .join("adb.exe"),
        );
    }

    if let Ok(user_profile) = env::var("USERPROFILE") {
        push_candidate(
            &mut candidates,
            PathBuf::from(user_profile)
                .join("AppData")
                .join("Local")
                .join("Android")
                .join("Sdk")
                .join("platform-tools")
                .join("adb.exe"),
        );
    }

    if let Some(path_value) = env::var_os("PATH") {
        for directory in env::split_paths(&path_value) {
            push_candidate(&mut candidates, directory.join("adb.exe"));
            push_candidate(&mut candidates, directory.join("adb"));
        }
    }

    candidates.into_iter().find(|candidate| candidate.is_file())
}

fn create_adb_command(adb_path: &Path) -> Command {
    let mut cmd = Command::new(adb_path);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn run_adb_args<I, S>(adb_path: &Path, args: I) -> Result<Output, String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<std::ffi::OsStr>,
{
    let mut cmd = create_adb_command(adb_path);
    cmd.args(args);
    cmd.output()
        .map_err(|e| format!("Failed to start ADB process: {e}"))
}

fn clean_value(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.replace('_', " "))
    }
}

pub fn parse_device_line(line: &str) -> Option<AndroidDevice> {
    let mut fields = line.split_whitespace();
    let serial = fields.next()?;
    let state = fields.next()?;

    if serial == "List" || serial.starts_with('*') || serial == "daemon" {
        return None;
    }

    let mut model = None;
    let mut product = None;
    let mut device = None;
    let mut transport_id = None;

    for field in fields {
        if let Some((key, value)) = field.split_once(':') {
            match key {
                "model" => model = clean_value(value),
                "product" => product = clean_value(value),
                "device" => device = clean_value(value),
                "transport_id" => transport_id = clean_value(value),
                _ => {}
            }
        }
    }

    Some(AndroidDevice {
        serial: serial.to_string(),
        state: state.to_string(),
        authorized: state == "device",
        model,
        product,
        device,
        transport_id,
    })
}

pub fn parse_forward_line(line: &str) -> Option<AdbForwardEntry> {
    let mut parts = line.split_whitespace();
    let serial = parts.next()?;
    let local = parts.next()?;
    let remote = parts.next()?;

    if serial.starts_with('*') || serial == "List" {
        return None;
    }

    Some(AdbForwardEntry {
        serial: serial.to_string(),
        local: local.to_string(),
        remote: remote.to_string(),
    })
}

fn empty_result(message: impl Into<String>) -> AdbScanResult {
    AdbScanResult {
        adb_available: false,
        adb_path: None,
        adb_version: None,
        devices: Vec::new(),
        message: message.into(),
    }
}

fn path_for_display(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// Finds Android Debug Bridge and lists USB or already-paired wireless devices.
#[tauri::command]
pub fn scan_android_devices() -> AdbScanResult {
    let Some(adb_path) = find_adb() else {
        return empty_result(
            "ADB was not found. Install Android SDK Platform-Tools or add platform-tools to PATH, then restart UNI Controls.",
        );
    };

    let adb_version_output = match run_adb_args(&adb_path, ["version"]) {
        Ok(output) if output.status.success() => output,
        Ok(output) => {
            let details = String::from_utf8_lossy(&output.stderr);
            return AdbScanResult {
                adb_available: false,
                adb_path: Some(path_for_display(&adb_path)),
                adb_version: None,
                devices: Vec::new(),
                message: format!("ADB was found but could not report its version: {}", details.trim()),
            };
        }
        Err(error) => {
            return AdbScanResult {
                adb_available: false,
                adb_path: Some(path_for_display(&adb_path)),
                adb_version: None,
                devices: Vec::new(),
                message: format!("Could not start ADB: {error}"),
            };
        }
    };

    let version_text = String::from_utf8_lossy(&adb_version_output.stdout);
    let adb_version = version_text.lines().next().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);

    let device_output = match run_adb_args(&adb_path, ["devices", "-l"]) {
        Ok(output) if output.status.success() => output,
        Ok(output) => {
            let details = String::from_utf8_lossy(&output.stderr);
            return AdbScanResult {
                adb_available: true,
                adb_path: Some(path_for_display(&adb_path)),
                adb_version,
                devices: Vec::new(),
                message: format!("ADB is installed, but device listing failed: {}", details.trim()),
            };
        }
        Err(error) => {
            return AdbScanResult {
                adb_available: true,
                adb_path: Some(path_for_display(&adb_path)),
                adb_version,
                devices: Vec::new(),
                message: format!("ADB is installed, but could not scan devices: {error}"),
            };
        }
    };

    let output_text = String::from_utf8_lossy(&device_output.stdout);
    let devices: Vec<AndroidDevice> = output_text.lines().filter_map(parse_device_line).collect();

    let message = if devices.is_empty() {
        "ADB is ready. No Android devices were detected. Check the USB cable, USB debugging and the phone's authorization prompt. Previously paired wireless devices can also appear here.".to_string()
    } else {
        format!("ADB detected {} Android device(s).", devices.len())
    };

    AdbScanResult {
        adb_available: true,
        adb_path: Some(path_for_display(&adb_path)),
        adb_version,
        devices,
        message,
    }
}

/// Lists all active ADB port forwards, optionally filtered by device serial.
#[tauri::command]
pub fn list_adb_forwards(serial: Option<String>) -> Result<Vec<AdbForwardEntry>, String> {
    let adb_path = find_adb().ok_or_else(|| "ADB executable was not found.".to_string())?;

    let output = run_adb_args(&adb_path, ["forward", "--list"])?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Failed to list port forwards: {}", stderr.trim()));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let forwards: Vec<AdbForwardEntry> = stdout
        .lines()
        .filter_map(parse_forward_line)
        .filter(|entry| {
            if let Some(ref target_serial) = serial {
                &entry.serial == target_serial
            } else {
                true
            }
        })
        .collect();

    Ok(forwards)
}

/// Verifies whether a specific device is still connected and authorized.
#[tauri::command]
pub fn verify_device_connection(serial: String) -> Result<AndroidDevice, String> {
    let adb_path = find_adb().ok_or_else(|| "ADB executable was not found.".to_string())?;

    let output = run_adb_args(&adb_path, ["devices", "-l"])?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Failed to inspect device state: {}", stderr.trim()));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let device = stdout
        .lines()
        .filter_map(parse_device_line)
        .find(|d| d.serial == serial);

    match device {
        Some(dev) if dev.authorized => Ok(dev),
        Some(dev) => Err(format!(
            "Device {} is in '{}' state. Please unlock the phone and approve USB debugging.",
            dev.serial, dev.state
        )),
        None => Err(format!("Device {} is disconnected or not recognized by ADB.", serial)),
    }
}

/// Starts an ADB port forward from desktop port to Android companion port.
#[tauri::command]
pub fn start_adb_forward(serial: String, local_port: u16, remote_port: u16) -> Result<AdbForwardResult, String> {
    let adb_path = find_adb().ok_or_else(|| "ADB executable was not found.".to_string())?;

    verify_device_connection(serial.clone())?;

    let local_spec = format!("tcp:{}", local_port);
    let remote_spec = format!("tcp:{}", remote_port);

    let output = run_adb_args(
        &adb_path,
        ["-s", &serial, "forward", &local_spec, &remote_spec],
    )?;

    if output.status.success() {
        Ok(AdbForwardResult {
            success: true,
            serial,
            local_port,
            remote_port,
            message: format!("Forwarded local {} to device {}", local_spec, remote_spec),
        })
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        Err(format!("ADB forward failed: {}", stderr.trim()))
    }
}

/// Removes a specific ADB port forward on the target device.
#[tauri::command]
pub fn stop_adb_forward(serial: String, local_port: u16) -> Result<AdbForwardResult, String> {
    let adb_path = find_adb().ok_or_else(|| "ADB executable was not found.".to_string())?;

    let local_spec = format!("tcp:{}", local_port);
    let output = run_adb_args(
        &adb_path,
        ["-s", &serial, "forward", "--remove", &local_spec],
    )?;

    if output.status.success() {
        Ok(AdbForwardResult {
            success: true,
            serial,
            local_port,
            remote_port: 0,
            message: format!("Removed forward for {}", local_spec),
        })
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        Err(format!("ADB remove forward failed: {}", stderr.trim()))
    }
}

/// Removes all active ADB port forwards for the target device.
#[tauri::command]
pub fn stop_all_adb_forwards(serial: String) -> Result<String, String> {
    let adb_path = find_adb().ok_or_else(|| "ADB executable was not found.".to_string())?;

    let output = run_adb_args(
        &adb_path,
        ["-s", &serial, "forward", "--remove-all"],
    )?;

    if output.status.success() {
        Ok(format!("Removed all ADB forwards for device {}", serial))
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        Err(format!("ADB remove-all forward failed: {}", stderr.trim()))
    }
}

/// Installs the companion APK on the target device via ADB.
#[tauri::command]
pub fn install_companion_apk(serial: String, apk_path: Option<String>) -> Result<String, String> {
    let adb_path = find_adb().ok_or_else(|| "ADB executable was not found.".to_string())?;

    let resolved_path = if let Some(path) = apk_path {
        PathBuf::from(path)
    } else {
        let mut candidates = Vec::new();

        // 1. Check relative to current executable (installed application package)
        if let Ok(exe) = env::current_exe() {
            if let Some(parent) = exe.parent() {
                push_candidate(&mut candidates, parent.join("resources").join("app-debug.apk"));
                push_candidate(&mut candidates, parent.join("resources").join("companion-app.apk"));
                push_candidate(&mut candidates, parent.join("app-debug.apk"));
            }
        }

        // 2. Check current working directory & development locations
        if let Ok(cwd) = env::current_dir() {
            push_candidate(&mut candidates, cwd.join("src-tauri").join("resources").join("app-debug.apk"));
            push_candidate(&mut candidates, cwd.join("resources").join("app-debug.apk"));
            push_candidate(&mut candidates, cwd.join("android-companion").join("app").join("build").join("outputs").join("apk").join("debug").join("app-debug.apk"));
            push_candidate(&mut candidates, cwd.join("app-debug.apk"));
        }

        push_candidate(&mut candidates, PathBuf::from("android-companion/app/build/outputs/apk/debug/app-debug.apk"));
        push_candidate(&mut candidates, PathBuf::from("../android-companion/app/build/outputs/apk/debug/app-debug.apk"));
        push_candidate(&mut candidates, PathBuf::from("app-debug.apk"));

        candidates
            .into_iter()
            .find(|p| p.is_file())
            .ok_or_else(|| {
                "Companion APK not found in bundled resources or build output directory.".to_string()
            })?
    };

    if !resolved_path.is_file() {
        return Err(format!("APK file does not exist at: {}", resolved_path.display()));
    }

    verify_device_connection(serial.clone())?;

    let path_str = resolved_path.to_string_lossy().to_string();
    let output = run_adb_args(&adb_path, ["-s", &serial, "install", "-r", &path_str])?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);

    if output.status.success() && stdout.contains("Success") {
        Ok(format!("Companion APK installed successfully on {}.", serial))
    } else {
        let combined = format!("{} {}", stdout.trim(), stderr.trim());
        Err(format!("Installation failed: {}", combined.trim()))
    }
}

/// Launches the companion app on the target device using Android Activity Manager.
#[tauri::command]
pub fn launch_companion_app(serial: String) -> Result<String, String> {
    let adb_path = find_adb().ok_or_else(|| "ADB executable was not found.".to_string())?;

    verify_device_connection(serial.clone())?;

    let output = run_adb_args(
        &adb_path,
        [
            "-s",
            &serial,
            "shell",
            "am",
            "start",
            "-n",
            "com.unicontrols.companion/.MainActivity",
        ],
    )?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);

    if stdout.contains("Error:") || stderr.contains("Error:") {
        Err(format!(
            "Failed to launch app: {}. Ensure the companion APK is installed on the device.",
            stdout.trim()
        ))
    } else {
        Ok("UNI Controls Companion launched on device.".to_string())
    }
}

/// Performs the Phase 2 TCP handshake over the forwarded local port.
#[tauri::command]
pub fn perform_companion_handshake(local_port: u16) -> Result<CompanionHandshakeAck, String> {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpStream;
    use std::time::Duration;

    let target_addr = format!("127.0.0.1:{}", local_port);
    let socket_addr = target_addr
        .parse()
        .map_err(|e| format!("Invalid loopback address {target_addr}: {e}"))?;

    let mut stream = match TcpStream::connect_timeout(&socket_addr, Duration::from_secs(3)) {
        Ok(s) => s,
        Err(e) => {
            return Err(format!(
                "Connection failed on {target_addr}: {e}. Ensure ADB port forwarding is enabled (tcp:{local_port}) and the companion server is started on the phone."
            ));
        }
    };

    stream
        .set_read_timeout(Some(Duration::from_secs(3)))
        .map_err(|e| format!("Failed to set socket read timeout: {e}"))?;
    stream
        .set_write_timeout(Some(Duration::from_secs(3)))
        .map_err(|e| format!("Failed to set socket write timeout: {e}"))?;

    // Desktop sends newline-delimited JSON hello message
    let handshake_payload = "{\"type\":\"hello\",\"protocolVersion\":1}\n";
    stream
        .write_all(handshake_payload.as_bytes())
        .map_err(|e| format!("Failed to send hello to companion: {e}"))?;
    stream
        .flush()
        .map_err(|e| format!("Failed to flush stream: {e}"))?;

    let mut reader = BufReader::new(stream);
    let mut response_line = String::new();
    reader
        .read_line(&mut response_line)
        .map_err(|e| format!("Failed to read handshake response from companion: {e}"))?;

    let trimmed = response_line.trim();
    if trimmed.is_empty() {
        return Err("Companion server returned an empty response.".to_string());
    }

    let parsed: serde_json::Value = serde_json::from_str(trimmed)
        .map_err(|e| format!("Malformed JSON from companion: {e} (Raw: {trimmed})"))?;

    if let Some(msg_type) = parsed.get("type").and_then(|t| t.as_str()) {
        if msg_type == "error" {
            let error_msg = parsed.get("message").and_then(|m| m.as_str()).unwrap_or("Unknown error");
            let error_code = parsed.get("code").and_then(|c| c.as_str()).unwrap_or("UNKNOWN");
            return Err(format!("Companion server rejected handshake [{error_code}]: {error_msg}"));
        }
    }

    let ack: CompanionHandshakeAck = serde_json::from_str(trimmed)
        .map_err(|e| format!("Invalid handshake response structure: {e} (Raw: {trimmed})"))?;

    if ack.r#type != "hello_ack" {
        return Err(format!("Expected message type 'hello_ack', received '{}'", ack.r#type));
    }

    if ack.protocol_version != 1 {
        return Err(format!("Incompatible companion protocol version: {}", ack.protocol_version));
    }

    COMPANION_VERIFIED.store(true, std::sync::atomic::Ordering::Relaxed);
    Ok(ack)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InputAckResponse {
    pub r#type: String,
    pub action: String,
    pub success: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForegroundAppResponse {
    pub r#type: String,
    pub package_name: String,
}

#[tauri::command]
pub fn send_input_tap(port: Option<u16>, x: f32, y: f32, duration: Option<u64>) -> Result<InputAckResponse, String> {
    let target_port = port.unwrap_or(28100);
    let payload = serde_json::json!({
        "type": "input_tap",
        "x": x,
        "y": y,
        "duration": duration.unwrap_or(50)
    });
    send_companion_command(target_port, &payload.to_string())
}

#[tauri::command]
pub fn send_input_swipe(
    port: Option<u16>,
    start_x: f32,
    start_y: f32,
    end_x: f32,
    end_y: f32,
    duration: Option<u64>,
) -> Result<InputAckResponse, String> {
    let target_port = port.unwrap_or(28100);
    let payload = serde_json::json!({
        "type": "input_swipe",
        "startX": start_x,
        "startY": start_y,
        "endX": end_x,
        "endY": end_y,
        "duration": duration.unwrap_or(200)
    });
    send_companion_command(target_port, &payload.to_string())
}

#[tauri::command]
pub fn send_input_drag(
    port: Option<u16>,
    points: Vec<serde_json::Value>,
    duration: Option<u64>,
) -> Result<InputAckResponse, String> {
    let target_port = port.unwrap_or(28100);
    let payload = serde_json::json!({
        "type": "input_drag",
        "points": points,
        "duration": duration.unwrap_or(300)
    });
    send_companion_command(target_port, &payload.to_string())
}

#[tauri::command]
pub fn send_input_long_press(
    port: Option<u16>,
    x: f32,
    y: f32,
    duration: Option<u64>,
) -> Result<InputAckResponse, String> {
    let target_port = port.unwrap_or(28100);
    let payload = serde_json::json!({
        "type": "input_long_press",
        "x": x,
        "y": y,
        "duration": duration.unwrap_or(600)
    });
    send_companion_command(target_port, &payload.to_string())
}



#[tauri::command]
pub fn send_input_key(port: Option<u16>, key_code: Option<i64>, key: Option<String>) -> Result<InputAckResponse, String> {
    let target_port = port.unwrap_or(28100);
    let payload = serde_json::json!({
        "type": "input_key",
        "keyCode": key_code,
        "key": key
    });
    send_companion_command(target_port, &payload.to_string())
}

#[tauri::command]
pub fn send_input_zoom(port: Option<u16>, zoom_in: bool, center_x: Option<f32>, center_y: Option<f32>, duration: Option<u64>) -> Result<InputAckResponse, String> {
    let target_port = port.unwrap_or(28100);
    let payload = serde_json::json!({
        "type": "input_zoom",
        "zoomIn": zoom_in,
        "centerX": center_x.unwrap_or(0.5),
        "centerY": center_y.unwrap_or(0.5),
        "duration": duration.unwrap_or(150)
    });
    send_companion_command(target_port, &payload.to_string())
}

#[tauri::command]
pub fn send_input_touch_down(port: Option<u16>, x: f32, y: f32) -> Result<InputAckResponse, String> {
    let target_port = port.unwrap_or(28100);
    let payload = serde_json::json!({
        "type": "input_down",
        "x": x,
        "y": y
    });
    send_companion_command(target_port, &payload.to_string())
}

#[tauri::command]
pub fn send_input_touch_up(port: Option<u16>, x: f32, y: f32) -> Result<InputAckResponse, String> {
    let target_port = port.unwrap_or(28100);
    let payload = serde_json::json!({
        "type": "input_up",
        "x": x,
        "y": y
    });
    send_companion_command(target_port, &payload.to_string())
}

#[tauri::command]
pub fn send_input_touch_move(port: Option<u16>, x: f32, y: f32) -> Result<InputAckResponse, String> {
    let target_port = port.unwrap_or(28100);
    let payload = serde_json::json!({
        "type": "input_move",
        "x": x,
        "y": y
    });
    send_companion_command(target_port, &payload.to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceDisplayInfo {
    pub width: u32,
    pub height: u32,
    pub rotation: u32,
    pub is_landscape: bool,
}

#[tauri::command]
pub fn get_device_display_info(serial: Option<String>) -> Result<DeviceDisplayInfo, String> {
    // 1. Fast cache check (30s TTL) to avoid blocking input injection with synchronous dumpsys
    {
        let cache = CACHED_DISPLAY_INFO.lock().unwrap();
        if let Some((ref info, ref timestamp)) = *cache {
            if timestamp.elapsed() < std::time::Duration::from_secs(30) {
                return Ok(info.clone());
            }
        }
    }

    let adb = find_adb().ok_or_else(|| "ADB executable not found".to_string())?;
    let target_serial = {
        let mut cache = CACHED_ADB_SERIAL.lock().unwrap();
        if let Some(ref s) = serial {
            *cache = Some(s.clone());
            Some(s.clone())
        } else if let Some(ref s) = *cache {
            Some(s.clone())
        } else {
            let found = scan_android_devices().devices.into_iter().find(|d| d.authorized).map(|d| d.serial);
            if let Some(ref f) = found {
                *cache = Some(f.clone());
            }
            found
        }
    };

    let mut cmd = Command::new(&adb);
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    if let Some(ref s) = target_serial {
        cmd.args(["-s", s]);
    }
    cmd.args(["shell", "dumpsys", "display"]);

    let output = cmd.output().map_err(|e| format!("Failed to query dumpsys display: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout);

    // Check mCurrentOrientation first (1 = 90 deg landscape, 3 = 270 deg landscape)
    let mut current_orient = None;
    for line in stdout.lines() {
        if line.contains("mCurrentOrientation=") {
            if let Some(val_str) = line.split("mCurrentOrientation=").nth(1) {
                if let Some(digit) = val_str.trim().chars().next().and_then(|c| c.to_digit(10)) {
                    current_orient = Some(digit);
                }
            }
        }
    }

    // Prioritize mOverrideDisplayInfo as it reflects the currently active window/game rotation
    let mut parsed_info = None;
    for line in stdout.lines() {
        if line.contains("mOverrideDisplayInfo") {
            if let Some(info) = parse_display_info_line(line, current_orient) {
                parsed_info = Some(info);
                break;
            }
        }
    }

    // Fall back to DisplayDeviceInfo if mOverrideDisplayInfo was absent
    if parsed_info.is_none() {
        for line in stdout.lines() {
            if line.contains("DisplayDeviceInfo") {
                if let Some(info) = parse_display_info_line(line, current_orient) {
                    parsed_info = Some(info);
                    break;
                }
            }
        }
    }

    let result = parsed_info.unwrap_or_else(|| {
        let is_land = current_orient == Some(1) || current_orient == Some(3);
        DeviceDisplayInfo {
            width: if is_land { 2712 } else { 1220 },
            height: if is_land { 1220 } else { 2712 },
            rotation: current_orient.unwrap_or(0),
            is_landscape: is_land,
        }
    });

    // Update cache
    {
        let mut cache = CACHED_DISPLAY_INFO.lock().unwrap();
        *cache = Some((result.clone(), std::time::Instant::now()));
    }

    Ok(result)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamFramerateResponse {
    pub success: bool,
    pub target_fps: u32,
    pub measured_display_fps: f32,
}

#[tauri::command]
pub fn set_stream_framerate(fps: u32, port: Option<u16>) -> Result<StreamFramerateResponse, String> {
    let target_port = port.unwrap_or(28100);
    let payload = serde_json::json!({
        "type": "set_stream_framerate",
        "fps": fps
    });

    let mut stream = TcpStream::connect(format!("127.0.0.1:{target_port}"))
        .map_err(|e| format!("Failed to connect to companion at 127.0.0.1:{target_port}: {e}"))?;

    stream
        .set_read_timeout(Some(Duration::from_millis(1500)))
        .map_err(|e| format!("Failed to set read timeout: {e}"))?;
    stream
        .set_write_timeout(Some(Duration::from_millis(1500)))
        .map_err(|e| format!("Failed to set write timeout: {e}"))?;

    let message = format!("{}\n", payload.to_string());
    stream
        .write_all(message.as_bytes())
        .map_err(|e| format!("Failed to write command to companion: {e}"))?;
    stream.flush().map_err(|e| format!("Failed to flush stream: {e}"))?;

    let mut reader = BufReader::new(stream);
    let mut response_line = String::new();
    reader
        .read_line(&mut response_line)
        .map_err(|e| format!("Failed to read response from companion: {e}"))?;

    let trimmed = response_line.trim();
    let parsed: serde_json::Value = serde_json::from_str(trimmed)
        .map_err(|e| format!("Failed to parse response JSON '{trimmed}': {e}"))?;

    let success = parsed.get("success").and_then(|v| v.as_bool()).unwrap_or(false);
    let target_fps = parsed.get("targetFps").and_then(|v| v.as_u64()).unwrap_or(fps as u64) as u32;
    let measured_display_fps = parsed.get("measuredDisplayFps").and_then(|v| v.as_f64()).unwrap_or(60.0) as f32;

    Ok(StreamFramerateResponse {
        success,
        target_fps,
        measured_display_fps,
    })
}

#[tauri::command]
pub fn request_stream_keyframe(app_handle: AppHandle, port: Option<u16>) -> Result<bool, String> {
    if crate::video_receiver::dispatch_cached_keyframe(&app_handle) {
        return Ok(true);
    }

    let target_port = port.unwrap_or(28100);
    let payload = serde_json::json!({
        "type": "request_keyframe"
    });

    let mut stream = TcpStream::connect(format!("127.0.0.1:{target_port}"))
        .map_err(|e| format!("Failed to connect to companion at 127.0.0.1:{target_port}: {e}"))?;

    stream
        .set_read_timeout(Some(Duration::from_millis(1500)))
        .map_err(|e| format!("Failed to set read timeout: {e}"))?;
    stream
        .set_write_timeout(Some(Duration::from_millis(1500)))
        .map_err(|e| format!("Failed to set write timeout: {e}"))?;

    let message = format!("{}\n", payload.to_string());
    stream
        .write_all(message.as_bytes())
        .map_err(|e| format!("Failed to write command to companion: {e}"))?;
    stream.flush().map_err(|e| format!("Failed to flush stream: {e}"))?;

    let mut reader = BufReader::new(stream);
    let mut response_line = String::new();
    reader
        .read_line(&mut response_line)
        .map_err(|e| format!("Failed to read response from companion: {e}"))?;

    let trimmed = response_line.trim();
    let parsed: serde_json::Value = serde_json::from_str(trimmed)
        .map_err(|e| format!("Failed to parse response JSON '{trimmed}': {e}"))?;

    let success = parsed.get("success").and_then(|v| v.as_bool()).unwrap_or(false);
    Ok(success)
}

#[tauri::command]
pub fn get_foreground_app(port: Option<u16>, serial: Option<String>) -> Result<ForegroundAppResponse, String> {
    let target_port = port.unwrap_or(28100);
    let payload = serde_json::json!({
        "type": "get_foreground_app"
    });

    // 1. Try companion TCP query first (low latency, official AccessibilityService)
    if let Ok(mut stream) = TcpStream::connect(format!("127.0.0.1:{target_port}")) {
        let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
        let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));
        let message = format!("{}\n", payload.to_string());
        if stream.write_all(message.as_bytes()).is_ok() {
            let mut reader = BufReader::new(stream);
            let mut response_line = String::new();
            if reader.read_line(&mut response_line).is_ok() {
                let trimmed = response_line.trim();
                if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(trimmed) {
                    if let Some(pkg) = parsed.get("packageName").and_then(|p| p.as_str()) {
                        if pkg != "unknown" && !pkg.is_empty() && !pkg.starts_with("com.motorola.gamemode") && !pkg.starts_with("com.android.systemui") {
                            return Ok(ForegroundAppResponse {
                                r#type: "foreground_app_ack".to_string(),
                                package_name: pkg.to_string(),
                            });
                        }
                    }
                }
            }
        }
    }

    // 2. Fallback to ADB inspection if companion doesn't know yet
    if let Some(s) = serial {
        if let Some(adb_path) = find_adb() {
            if let Ok(output) = run_adb_args(&adb_path, ["-s", &s, "shell", "dumpsys", "window"]) {
                let stdout = String::from_utf8_lossy(&output.stdout);
                for line in stdout.lines() {
                    if line.contains("mCurrentFocus") || line.contains("mFocusedApp") {
                        if let Some(part) = line.split("u0 ").nth(1) {
                            if let Some(pkg) = part.split('/').next() {
                                let clean_pkg = pkg.trim();
                                if !clean_pkg.is_empty() && !clean_pkg.starts_with('{') {
                                    return Ok(ForegroundAppResponse {
                                        r#type: "foreground_app_ack".to_string(),
                                        package_name: clean_pkg.to_string(),
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(ForegroundAppResponse {
        r#type: "foreground_app_ack".to_string(),
        package_name: "unknown".to_string(),
    })
}

/// Connects to a wireless Android device using ADB over TCP/IP (e.g., 192.168.1.50:5555).
#[tauri::command]
pub fn connect_wireless_device(address: String) -> Result<String, String> {
    let adb_path = find_adb().ok_or_else(|| "ADB executable was not found.".to_string())?;
    let target = address.trim();
    if target.is_empty() {
        return Err("IP address or host:port cannot be empty".to_string());
    }
    let full_address = if target.contains(':') {
        target.to_string()
    } else {
        format!("{}:5555", target)
    };

    let output = run_adb_args(&adb_path, ["connect", &full_address])?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let combined = format!("{} {}", stdout.trim(), stderr.trim());

    if combined.contains("connected to") || combined.contains("already connected") {
        Ok(format!("Successfully connected to wireless device at {}", full_address))
    } else {
        Err(format!("Wireless connection failed: {}", combined.trim()))
    }
}

/// Disconnects a wireless Android device using ADB.
#[tauri::command]
pub fn disconnect_wireless_device(address: String) -> Result<String, String> {
    let adb_path = find_adb().ok_or_else(|| "ADB executable was not found.".to_string())?;
    let target = address.trim();
    let output = run_adb_args(&adb_path, ["disconnect", target])?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    Ok(format!("Disconnected: {}", stdout.trim()))
}

static COMPANION_CLIENT: Mutex<Option<TcpStream>> = Mutex::new(None);
static COMPANION_VERIFIED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static CACHED_ADB_SERIAL: Mutex<Option<String>> = Mutex::new(None);
static CACHED_DISPLAY_INFO: Mutex<Option<(DeviceDisplayInfo, std::time::Instant)>> = Mutex::new(None);

pub fn parse_display_info_line(line: &str, current_orient: Option<u32>) -> Option<DeviceDisplayInfo> {
    let mut width = 0u32;
    let mut height = 0u32;
    let mut rotation = current_orient.unwrap_or(0);

    if let Some(real_idx) = line.find("real ") {
        let after = &line[real_idx + 5..];
        if let Some((w_str, rest)) = after.split_once(" x ") {
            if let Ok(w) = w_str.trim().parse::<u32>() {
                width = w;
                if let Some(h_end) = rest.find(|c: char| !c.is_ascii_digit()) {
                    if let Ok(h) = rest[..h_end].trim().parse::<u32>() {
                        height = h;
                    }
                } else if let Ok(h) = rest.trim().parse::<u32>() {
                    height = h;
                }
            }
        }
    } else if let Some(idx) = line.find(" x ") {
        let before = &line[..idx];
        let after = &line[idx + 3..];
        if let Some(w_start) = before.rfind(|c: char| !c.is_ascii_digit()) {
            if let Ok(w) = before[w_start + 1..].trim().parse::<u32>() {
                width = w;
            }
        }
        if let Some(h_end) = after.find(|c: char| !c.is_ascii_digit()) {
            if let Ok(h) = after[..h_end].trim().parse::<u32>() {
                height = h;
            }
        } else if let Ok(h) = after.trim().parse::<u32>() {
            height = h;
        }
    }

    if let Some(rot_idx) = line.find("rotation ") {
        let after = &line[rot_idx + 9..];
        if let Some(rot_char) = after.chars().next() {
            if let Some(digit) = rot_char.to_digit(10) {
                rotation = digit;
            }
        }
    }

    if width > 0 && height > 0 {
        let is_landscape = current_orient == Some(1) || current_orient == Some(3) || rotation == 1 || rotation == 3 || width > height;
        let (final_w, final_h) = if is_landscape {
            (width.max(height), width.min(height))
        } else {
            (width.min(height), width.max(height))
        };
        let final_rot = if is_landscape {
            if rotation == 1 || rotation == 3 { rotation } else { current_orient.unwrap_or(1) }
        } else {
            if rotation == 0 || rotation == 2 { rotation } else { current_orient.unwrap_or(0) }
        };

        Some(DeviceDisplayInfo {
            width: final_w,
            height: final_h,
            rotation: final_rot,
            is_landscape,
        })
    } else {
        None
    }
}

#[tauri::command]
pub fn open_screen_viewer(app: AppHandle) -> Result<(), String> {
    let _ = crate::video_receiver::start_video_stream(app.clone(), None, Some(crate::video_receiver::VIDEO_PORT), None, None);

    if let Some(window) = app.get_webview_window("screen-viewer") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }

    WebviewWindowBuilder::new(&app, "screen-viewer", WebviewUrl::App("index.html?view=viewer#viewer".into()))
        .title("UNI Controls — Screen Viewer")
        .inner_size(900.0, 750.0)
        .min_inner_size(400.0, 400.0)
        .background_color(tauri::utils::config::Color(5, 7, 12, 255))
        .resizable(true)
        .build()
        .map_err(|e| format!("Failed to create viewer window: {e}"))?;

    Ok(())
}

#[tauri::command]
pub fn open_gaming_viewer(app: AppHandle) -> Result<(), String> {
    let _ = crate::video_receiver::start_video_stream(app.clone(), None, Some(crate::video_receiver::VIDEO_PORT), None, None);

    if let Some(window) = app.get_webview_window("gaming-viewer") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }

    WebviewWindowBuilder::new(&app, "gaming-viewer", WebviewUrl::App("index.html?view=gaming#gaming".into()))
        .title("UNI Controls — Gaming Screen")
        .inner_size(1280.0, 720.0)
        .min_inner_size(600.0, 400.0)
        .background_color(tauri::utils::config::Color(5, 7, 12, 255))
        .resizable(true)
        .build()
        .map_err(|e| format!("Failed to create gaming window: {e}"))?;

    Ok(())
}

fn send_companion_command(port: u16, json_str: &str) -> Result<InputAckResponse, String> {
    // If companion handshake has not succeeded, immediately dispatch to ADB fallback
    // to avoid a 500ms TCP read_line hang on forwarded ports where no companion is listening.
    if !COMPANION_VERIFIED.load(std::sync::atomic::Ordering::Relaxed) {
        return dispatch_adb_input_fallback(json_str);
    }

    let mut client_lock = COMPANION_CLIENT.lock().unwrap();

    let mut stream = if let Some(s) = client_lock.take() {
        s
    } else {
        match TcpStream::connect(format!("127.0.0.1:{port}")) {
            Ok(s) => {
                let _ = s.set_nodelay(true);
                let _ = s.set_read_timeout(Some(Duration::from_millis(50)));
                let _ = s.set_write_timeout(Some(Duration::from_millis(50)));
                s
            }
            Err(_) => {
                COMPANION_VERIFIED.store(false, std::sync::atomic::Ordering::Relaxed);
                return dispatch_adb_input_fallback(json_str);
            }
        }
    };

    let message = format!("{json_str}\n");
    let send_success = stream.write_all(message.as_bytes()).and_then(|_| stream.flush()).is_ok();

    if !send_success {
        COMPANION_VERIFIED.store(false, std::sync::atomic::Ordering::Relaxed);
        return dispatch_adb_input_fallback(json_str);
    }

    let mut reader = BufReader::new(&stream);
    let mut response_line = String::new();
    let read_res = reader.read_line(&mut response_line);

    if read_res.is_err() || response_line.trim().is_empty() {
        COMPANION_VERIFIED.store(false, std::sync::atomic::Ordering::Relaxed);
        return dispatch_adb_input_fallback(json_str);
    }

    // Keep active stream alive in pool for next low-latency command
    *client_lock = Some(stream);

    let trimmed = response_line.trim();
    let parsed: serde_json::Value = serde_json::from_str(trimmed)
        .map_err(|e| format!("Malformed JSON response: {e} (Raw: {trimmed})"))?;

    if let Some(msg_type) = parsed.get("type").and_then(|t| t.as_str()) {
        if msg_type == "error" {
            let msg = parsed.get("message").and_then(|m| m.as_str()).unwrap_or("Unknown error");
            return Err(msg.to_string());
        }
    }

    let ack: InputAckResponse = serde_json::from_str(trimmed)
        .map_err(|e| format!("Invalid input ack structure: {e}"))?;

    Ok(ack)
}

fn dispatch_adb_input_fallback(json_str: &str) -> Result<InputAckResponse, String> {
    let adb = find_adb().ok_or_else(|| "ADB executable not found for input injection".to_string())?;
    let parsed: serde_json::Value = serde_json::from_str(json_str)
        .map_err(|e| format!("Invalid JSON: {e}"))?;

    let cmd_type = parsed.get("type").and_then(|t| t.as_str()).unwrap_or("");
    let mut adb_cmd = Command::new(&adb);

    // Retrieve or cache target serial to avoid running synchronous `adb devices -l` on every single input event
    let target_serial = {
        let mut cache = CACHED_ADB_SERIAL.lock().unwrap();
        if let Some(ref s) = *cache {
            Some(s.clone())
        } else {
            let found = scan_android_devices().devices.into_iter().find(|d| d.authorized).map(|d| d.serial);
            if let Some(ref f) = found {
                *cache = Some(f.clone());
            }
            found
        }
    };

    if let Some(ref serial) = target_serial {
        adb_cmd.args(["-s", serial]);
    }

    let disp_info = get_device_display_info(target_serial.clone()).unwrap_or(DeviceDisplayInfo {
        width: 1220,
        height: 2712,
        rotation: 0,
        is_landscape: false,
    });
    let max_w = disp_info.width as f64;
    let max_h = disp_info.height as f64;

    match cmd_type {
        "input_tap" => {
            let x = parsed.get("x").and_then(|v| v.as_f64()).unwrap_or(0.5);
            let y = parsed.get("y").and_then(|v| v.as_f64()).unwrap_or(0.5);
            let px = (x * max_w).round() as i32;
            let py = (y * max_h).round() as i32;
            adb_cmd.args(["shell", "input", "tap", &px.to_string(), &py.to_string()]);
        }
        "input_down" | "touch_down" => {
            let x = parsed.get("x").and_then(|v| v.as_f64()).unwrap_or(0.5);
            let y = parsed.get("y").and_then(|v| v.as_f64()).unwrap_or(0.5);
            let px = (x * max_w).round() as i32;
            let py = (y * max_h).round() as i32;
            adb_cmd.args(["shell", "input", "motionevent", "DOWN", &px.to_string(), &py.to_string()]);
        }
        "input_up" | "touch_up" => {
            let x = parsed.get("x").and_then(|v| v.as_f64()).unwrap_or(0.5);
            let y = parsed.get("y").and_then(|v| v.as_f64()).unwrap_or(0.5);
            let px = (x * max_w).round() as i32;
            let py = (y * max_h).round() as i32;
            adb_cmd.args(["shell", "input", "motionevent", "UP", &px.to_string(), &py.to_string()]);
        }
        "input_move" | "touch_move" => {
            let x = parsed.get("x").and_then(|v| v.as_f64()).unwrap_or(0.5);
            let y = parsed.get("y").and_then(|v| v.as_f64()).unwrap_or(0.5);
            let px = (x * max_w).round() as i32;
            let py = (y * max_h).round() as i32;
            adb_cmd.args(["shell", "input", "motionevent", "MOVE", &px.to_string(), &py.to_string()]);
        }
        "input_swipe" => {
            let sx = (parsed.get("startX").and_then(|v| v.as_f64()).unwrap_or(0.5) * max_w).round() as i32;
            let sy = (parsed.get("startY").and_then(|v| v.as_f64()).unwrap_or(0.5) * max_h).round() as i32;
            let ex = (parsed.get("endX").and_then(|v| v.as_f64()).unwrap_or(0.5) * max_w).round() as i32;
            let ey = (parsed.get("endY").and_then(|v| v.as_f64()).unwrap_or(0.5) * max_h).round() as i32;
            let dur = parsed.get("duration").and_then(|v| v.as_u64()).unwrap_or(120);
            adb_cmd.args([
                "shell",
                "input",
                "swipe",
                &sx.to_string(),
                &sy.to_string(),
                &ex.to_string(),
                &ey.to_string(),
                &dur.to_string(),
            ]);
        }
        "input_long_press" => {
            let x = (parsed.get("x").and_then(|v| v.as_f64()).unwrap_or(0.5) * max_w).round() as i32;
            let y = (parsed.get("y").and_then(|v| v.as_f64()).unwrap_or(0.5) * max_h).round() as i32;
            let dur = parsed.get("duration").and_then(|v| v.as_u64()).unwrap_or(600);
            adb_cmd.args([
                "shell",
                "input",
                "swipe",
                &x.to_string(),
                &y.to_string(),
                &x.to_string(),
                &y.to_string(),
                &dur.to_string(),
            ]);
        }
        "input_drag" => {
            if let Some(pts) = parsed.get("points").and_then(|p| p.as_array()) {
                if let Some(first) = pts.first() {
                    let x = (first.get("x").and_then(|v| v.as_f64()).unwrap_or(0.5) * max_w).round() as i32;
                    let y = (first.get("y").and_then(|v| v.as_f64()).unwrap_or(0.5) * max_h).round() as i32;
                    adb_cmd.args(["shell", "input", "tap", &x.to_string(), &y.to_string()]);
                }
            }
        }
        "input_key" | "keyevent" => {
            if let Some(code) = parsed.get("keyCode").and_then(|v| v.as_i64()) {
                adb_cmd.args(["shell", "input", "keyevent", &code.to_string()]);
            } else if let Some(key) = parsed.get("key").and_then(|v| v.as_str()) {
                adb_cmd.args(["shell", "input", "keyevent", key]);
            }
        }
        "input_zoom" => {
            let zoom_in = parsed.get("zoomIn").and_then(|v| v.as_bool()).unwrap_or(true);
            let cx = (parsed.get("centerX").and_then(|v| v.as_f64()).unwrap_or(0.5) * max_w).round() as i32;
            let cy = (parsed.get("centerY").and_then(|v| v.as_f64()).unwrap_or(0.5) * max_h).round() as i32;
            let offset = 220;
            let dur = parsed.get("duration").and_then(|v| v.as_u64()).unwrap_or(150);
            if zoom_in {
                // Pinch out: start near center and swipe outwards
                adb_cmd.args([
                    "shell", "input", "swipe",
                    &cx.to_string(), &(cy - 40).to_string(),
                    &cx.to_string(), &(cy - offset).to_string(),
                    &dur.to_string()
                ]);
            } else {
                // Pinch in: start outwards and swipe inwards towards center
                adb_cmd.args([
                    "shell", "input", "swipe",
                    &cx.to_string(), &(cy - offset).to_string(),
                    &cx.to_string(), &(cy - 40).to_string(),
                    &dur.to_string()
                ]);
            }
        }
        _ => return Err(format!("Unsupported fallback input type: {cmd_type}")),
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        adb_cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let status = adb_cmd.status().map_err(|e| {
        if let Ok(mut cache) = CACHED_ADB_SERIAL.lock() {
            *cache = None;
        }
        format!("ADB input failed to start: {e}")
    })?;

    if !status.success() {
        if let Ok(mut cache) = CACHED_ADB_SERIAL.lock() {
            *cache = None;
        }
        if let Ok(mut cache_disp) = CACHED_DISPLAY_INFO.lock() {
            *cache_disp = None;
        }
        return Err(format!("ADB input command exited with status: {:?}", status.code()));
    }

    Ok(InputAckResponse {
        r#type: "input_ack".into(),
        success: true,
        action: cmd_type.into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_find_adb_finds_file() {
        let adb = find_adb();
        assert!(adb.is_some(), "ADB executable should be found on system");
        let path = adb.unwrap();
        assert!(path.is_file(), "Found ADB path must be a valid file");
    }

    #[test]
    fn test_parse_authorized_device_line() {
        let line = "192.168.1.100:5555 device product:husky model:Pixel_8 device:husky transport_id:1";
        let dev = parse_device_line(line).expect("Should parse authorized device line");
        assert_eq!(dev.serial, "192.168.1.100:5555");
        assert_eq!(dev.state, "device");
        assert!(dev.authorized);
        assert_eq!(dev.model.as_deref(), Some("Pixel 8"));
        assert_eq!(dev.product.as_deref(), Some("husky"));
        assert_eq!(dev.transport_id.as_deref(), Some("1"));
    }

    #[test]
    fn test_parse_unauthorized_device_line() {
        let line = "R58M123456X unauthorized usb:1-1 transport_id:4";
        let dev = parse_device_line(line).expect("Should parse unauthorized device line");
        assert_eq!(dev.serial, "R58M123456X");
        assert_eq!(dev.state, "unauthorized");
        assert!(!dev.authorized);
    }

    #[test]
    fn test_parse_header_line_returns_none() {
        assert!(parse_device_line("List of devices attached").is_none());
        assert!(parse_device_line("* daemon not running; starting now at tcp:5037").is_none());
    }

    #[test]
    fn test_parse_forward_line() {
        let line = "emulator-5554 tcp:28100 tcp:28100";
        let forward = parse_forward_line(line).expect("Should parse forward line");
        assert_eq!(forward.serial, "emulator-5554");
        assert_eq!(forward.local, "tcp:28100");
        assert_eq!(forward.remote, "tcp:28100");
    }

    #[test]
    fn test_parse_valid_handshake_ack_json() {
        let json_str = r#"{"type":"hello_ack","protocolVersion":1,"companionVersion":"0.1.0","capabilities":{"screenCapture":false,"inputInjection":false}}"#;
        let ack: CompanionHandshakeAck = serde_json::from_str(json_str).expect("Valid handshake ack JSON should parse");
        assert_eq!(ack.r#type, "hello_ack");
        assert_eq!(ack.protocol_version, 1);
        assert_eq!(ack.companion_version, "0.1.0");
        assert!(!ack.capabilities.screen_capture);
        assert!(!ack.capabilities.input_injection);
    }

    #[test]
    fn test_parse_error_handshake_json() {
        let json_str = r#"{"type":"error","code":"UNSUPPORTED_PROTOCOL","message":"Protocol version 2 is not supported."}"#;
        let parsed: serde_json::Value = serde_json::from_str(json_str).expect("Should parse error JSON");
        assert_eq!(parsed["type"], "error");
        assert_eq!(parsed["code"], "UNSUPPORTED_PROTOCOL");
    }

    #[test]
    fn test_parse_display_info_landscape() {
        let line = r#"mOverrideDisplayInfo=DisplayInfo{"Built-in Screen", displayId 0, real 2712 x 1220, rotation 1}"#;
        let info = parse_display_info_line(line, Some(1)).expect("Should parse landscape display info");
        assert_eq!(info.width, 2712);
        assert_eq!(info.height, 1220);
        assert_eq!(info.rotation, 1);
        assert!(info.is_landscape);
    }

    #[test]
    fn test_parse_display_info_portrait() {
        let line = r#"DisplayDeviceInfo{"Built-in Screen": 1220 x 2712, rotation 0}"#;
        let info = parse_display_info_line(line, Some(0)).expect("Should parse portrait display info");
        assert_eq!(info.width, 1220);
        assert_eq!(info.height, 2712);
        assert_eq!(info.rotation, 0);
        assert!(!info.is_landscape);
    }
}
