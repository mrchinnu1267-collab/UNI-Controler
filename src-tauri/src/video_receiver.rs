use serde::{Deserialize, Serialize};
use std::fs::OpenOptions;
use std::io::{BufReader, Read, Write};
use std::net::TcpStream;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub const VIDEO_PORT: u16 = 28101;
pub const VIDEO_MAGIC: u32 = 0x554E4956; // "UNIV"

pub fn log_pipeline(line: &str) {
    let log_path = r"C:\Users\mrchi\UNI Controler\uni-controls\video_pipeline.log";
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(log_path) {
        let _ = writeln!(f, "{}", line);
    }
}

#[tauri::command]
pub fn log_frontend_pipeline(entry: String) {
    log_pipeline(&format!("[JS] {}", entry));
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoPacketPayload {
    pub packet_type: u8, // 1=CONFIG, 2=KEYFRAME, 3=DELTA
    pub width: u16,
    pub height: u16,
    pub pts_us: i64,
    pub data_base64: String,
}

pub static LAST_KEYFRAME_PACKET: Mutex<Option<VideoPacketPayload>> = Mutex::new(None);

pub fn dispatch_cached_keyframe(app_handle: &AppHandle) -> bool {
    if let Ok(guard) = LAST_KEYFRAME_PACKET.lock() {
        if let Some(ref packet) = *guard {
            let _ = app_handle.emit("video-packet", packet.clone());
            log_pipeline("[KEYFRAME_DISPATCH] Successfully replayed cached keyframe to window");
            return true;
        }
    }
    false
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoStreamState {
    pub is_streaming: bool,
    pub width: u16,
    pub height: u16,
    pub fps: u32,
    pub bytes_received: u64,
    pub frames_received: u64,
    pub error: Option<String>,
}

#[derive(Clone)]
struct VideoSession {
    running: Arc<AtomicBool>,
    handle: Arc<Mutex<Option<thread::JoinHandle<()>>>>,
    child: Arc<Mutex<Option<Child>>>,
    mode: String,
}

static SESSION: Mutex<Option<VideoSession>> = Mutex::new(None);

#[tauri::command]
pub fn start_video_stream(
    app_handle: AppHandle,
    host: Option<String>,
    port: Option<u16>,
    mode: Option<String>,
    serial: Option<String>,
) -> Result<String, String> {
    let target_host = host.unwrap_or_else(|| "127.0.0.1".to_string());
    let target_port = port.unwrap_or(VIDEO_PORT);
    let address = format!("{}:{}", target_host, target_port);
    let requested_mode = mode.unwrap_or_else(|| "adb".to_string());
    log_pipeline(&format!("[START] start_video_stream called: address={}, mode={}", address, requested_mode));

    let mut session_guard = SESSION.lock().map_err(|e| e.to_string())?;

    // If an identical or active stream session is already running, reuse it without restarting
    if let Some(ref existing) = *session_guard {
        if existing.running.load(Ordering::SeqCst) && (existing.mode == requested_mode || requested_mode == "reuse") {
            log_pipeline(&format!("[START] Video stream session already active in mode '{}', reusing stream for window", existing.mode));
            return Ok(format!("Video stream already active in mode '{}'", existing.mode));
        }
    }

    if let Some(existing) = session_guard.take() {
        existing.running.store(false, Ordering::SeqCst);
        if let Ok(mut child_guard) = existing.child.lock() {
            if let Some(ref mut c) = *child_guard {
                let _ = c.kill();
                let _ = c.wait();
            }
        }
        if let Ok(mut handle_guard) = existing.handle.lock() {
            let _ = handle_guard.take().map(|h| h.join());
        }
    }

    let running = Arc::new(AtomicBool::new(true));
    let running_clone = running.clone();
    let app_handle_clone = app_handle.clone();
    let child_arc = Arc::new(Mutex::new(None));
    let child_arc_clone = child_arc.clone();

    let is_companion = requested_mode == "companion";
    let session_mode = requested_mode.clone();

    let handle = thread::Builder::new()
        .name("UNIVideoReceiver".into())
        .spawn(move || {
            if is_companion {
                log_pipeline("[START] Companion TCP MediaProjection mode requested");
                run_video_receiver_loop(app_handle_clone, address, running_clone);
            } else {
                log_pipeline("[START] Pure USB ADB screenrecord engine engaged");
                run_adb_screenrecord_loop(app_handle_clone, serial, running_clone, child_arc_clone);
            }
        })
        .map_err(|e| format!("Failed to spawn video receiver thread: {}", e))?;

    *session_guard = Some(VideoSession {
        running,
        handle: Arc::new(Mutex::new(Some(handle))),
        child: child_arc,
        mode: session_mode,
    });

    Ok(format!("Video stream listener initiated (mode: {}, port: {})", requested_mode, target_port))
}

#[tauri::command]
pub fn start_usb_screen_capture(
    app_handle: AppHandle,
    serial: Option<String>,
) -> Result<String, String> {
    start_video_stream(app_handle, None, None, Some("adb".into()), serial)
}

#[tauri::command]
pub fn stop_video_stream() -> Result<String, String> {
    let mut session_guard = SESSION.lock().map_err(|e| e.to_string())?;
    if let Some(session) = session_guard.take() {
        session.running.store(false, Ordering::SeqCst);
        if let Ok(mut child_guard) = session.child.lock() {
            if let Some(ref mut c) = *child_guard {
                let _ = c.kill();
                let _ = c.wait();
            }
        }
        if let Ok(mut handle_guard) = session.handle.lock() {
            let _ = handle_guard.take().map(|h| h.join());
        }
        Ok("Video streaming stopped".into())
    } else {
        Ok("No active video streaming session".into())
    }
}

fn run_video_receiver_loop(app_handle: AppHandle, address: String, running: Arc<AtomicBool>) {
    let _ = app_handle.emit(
        "video-status",
        VideoStreamState {
            is_streaming: false,
            width: 0,
            height: 0,
            fps: 0,
            bytes_received: 0,
            frames_received: 0,
            error: None,
        },
    );

    let mut total_bytes: u64 = 0;
    let mut total_frames: u64 = 0;
    let mut last_width: u16 = 0;
    let mut last_height: u16 = 0;

    // Resilient reconnection loop: automatically reconnect if disconnected while running is true
    while running.load(Ordering::SeqCst) {
        log_pipeline(&format!("[TCP_CONNECT] Connecting to {}...", address));
        let mut stream = match TcpStream::connect(&address) {
            Ok(s) => {
                log_pipeline(&format!("[TCP_CONNECTED] Connected successfully to {}", address));
                let _ = s.set_read_timeout(Some(Duration::from_millis(500)));
                let _ = s.set_nodelay(true);
                s
            }
            Err(e) => {
                log_pipeline(&format!("[TCP_ERR] Failed to connect to {}: {}", address, e));
                let _ = app_handle.emit(
                    "video-status",
                    VideoStreamState {
                        is_streaming: false,
                        width: last_width,
                        height: last_height,
                        fps: 0,
                        bytes_received: total_bytes,
                        frames_received: total_frames,
                        error: None,
                    },
                );
                thread::sleep(Duration::from_millis(500));
                continue;
            }
        };

        let mut header_buf = [0u8; 24];
        let mut fps_counter = 0;
        let mut last_fps_time = std::time::Instant::now();
        let mut cached_sps_pps: Option<Vec<u8>> = None;

        let _ = app_handle.emit(
            "video-status",
            VideoStreamState {
                is_streaming: true,
                width: last_width,
                height: last_height,
                fps: 0,
                bytes_received: total_bytes,
                frames_received: total_frames,
                error: None,
            },
        );

        while running.load(Ordering::SeqCst) {
            // Read 24-byte packet header
            match read_exact_or_timeout(&mut stream, &mut header_buf, &running) {
                Ok(true) => {}
                Ok(false) => {
                    continue;
                }
                Err(e) => {
                    eprintln!("Video TCP read error: {}", e);
                    thread::sleep(Duration::from_millis(500));
                    break; // Break inner loop to re-connect cleanly
                }
            }

            // Validate Magic
            let magic = u32::from_be_bytes([header_buf[0], header_buf[1], header_buf[2], header_buf[3]]);
            if magic != VIDEO_MAGIC {
                eprintln!("Invalid video packet magic: 0x{:08X}", magic);
                break;
            }

            let packet_type = header_buf[4];
            let width = u16::from_be_bytes([header_buf[8], header_buf[9]]);
            let height = u16::from_be_bytes([header_buf[10], header_buf[11]]);
            let payload_len = u32::from_be_bytes([
                header_buf[12],
                header_buf[13],
                header_buf[14],
                header_buf[15],
            ]) as usize;
            let pts_us = i64::from_be_bytes([
                header_buf[16],
                header_buf[17],
                header_buf[18],
                header_buf[19],
                header_buf[20],
                header_buf[21],
                header_buf[22],
                header_buf[23],
            ]);

            if payload_len == 0 || payload_len > 10 * 1024 * 1024 {
                eprintln!("Invalid payload length: {}", payload_len);
                break;
            }

            let mut payload = vec![0u8; payload_len];
            match read_exact_or_timeout(&mut stream, &mut payload, &running) {
                Ok(true) => {
                    total_bytes += (24 + payload_len) as u64;
                    total_frames += 1;
                    last_width = width;
                    last_height = height;

                    fps_counter += 1;
                    if last_fps_time.elapsed().as_millis() >= 1000 {
                        let current_fps = fps_counter;
                        fps_counter = 0;
                        last_fps_time = std::time::Instant::now();

                        let _ = app_handle.emit(
                            "video-status",
                            VideoStreamState {
                                is_streaming: true,
                                width,
                                height,
                                fps: current_fps,
                                bytes_received: total_bytes,
                                frames_received: total_frames,
                                error: None,
                            },
                        );
                    }

                    if packet_type == 1 {
                        cached_sps_pps = Some(payload.clone());
                    } else if packet_type == 2 {
                        // Check if keyframe already has SPS (NAL 7)
                        let mut has_sps = false;
                        let check_len = payload.len().saturating_sub(4).min(32);
                        for i in 0..check_len {
                            if payload[i] == 0 && payload[i + 1] == 0 && (payload[i + 2] == 1 || (payload[i + 2] == 0 && payload[i + 3] == 1)) {
                                let offset = if payload[i + 2] == 1 { i + 3 } else { i + 4 };
                                if (payload[offset] & 0x1F) == 7 {
                                    has_sps = true;
                                    break;
                                }
                            }
                        }
                        if !has_sps {
                            if let Some(ref sps) = cached_sps_pps {
                                let mut merged = sps.clone();
                                merged.extend_from_slice(&payload);
                                payload = merged;
                            }
                        }
                    }

                    let b64 = base64_encode(&payload);

                    if total_frames <= 30 || packet_type == 1 || packet_type == 2 || total_frames % 60 == 0 {
                        let hex_preview = payload
                            .iter()
                            .take(16)
                            .map(|b| format!("{:02X}", b))
                            .collect::<Vec<_>>()
                            .join("-");
                        log_pipeline(&format!(
                            "[RUST_RX] Frame #{}: type={}, len={}, pts={}, hex={}",
                            total_frames, packet_type, payload_len, pts_us, hex_preview
                        ));
                    }

                    let _ = app_handle.emit(
                        "video-packet",
                        VideoPacketPayload {
                            packet_type,
                            width,
                            height,
                            pts_us,
                            data_base64: b64,
                        },
                    );
                }
                Ok(false) => {
                    continue;
                }
                Err(e) => {
                    eprintln!("Failed to read video payload: {}", e);
                    thread::sleep(Duration::from_millis(500));
                    break;
                }
            }
        }
    }

    let _ = app_handle.emit(
        "video-status",
        VideoStreamState {
            is_streaming: false,
            width: last_width,
            height: last_height,
            fps: 0,
            bytes_received: total_bytes,
            frames_received: total_frames,
            error: None,
        },
    );
}

fn find_start_code(data: &[u8], start: usize) -> Option<(usize, usize)> {
    if data.len() < start + 3 {
        return None;
    }
    let end = data.len() - 3;
    for i in start..=end {
        if data[i] == 0 && data[i + 1] == 0 {
            if data[i + 2] == 1 {
                if i > 0 && data[i - 1] == 0 {
                    return Some((i - 1, 4));
                }
                return Some((i, 3));
            }
        }
    }
    None
}

fn run_adb_screenrecord_loop(
    app_handle: AppHandle,
    serial: Option<String>,
    running: Arc<AtomicBool>,
    child_slot: Arc<Mutex<Option<Child>>>,
) {
    let adb_path = match crate::android_devices::find_adb() {
        Some(p) => p,
        None => {
            log_pipeline("[ADB_CAPTURE] Cannot find adb executable");
            return;
        }
    };

    let _ = app_handle.emit(
        "video-status",
        VideoStreamState {
            is_streaming: false,
            width: 720,
            height: 1600,
            fps: 0,
            bytes_received: 0,
            frames_received: 0,
            error: None,
        },
    );

    let mut total_bytes: u64 = 0;
    let mut total_frames: u64 = 0;
    let last_width: u16 = 1220;
    let last_height: u16 = 2712;
    let stream_start = std::time::Instant::now();

    while running.load(Ordering::SeqCst) {
        let target_serial = serial.clone().or_else(|| {
            let scan = crate::android_devices::scan_android_devices();
            scan.devices.into_iter().find(|d| d.authorized).map(|d| d.serial)
        });

        let target_serial = match target_serial {
            Some(s) => s,
            None => {
                log_pipeline("[ADB_CAPTURE] No authorized device found, waiting...");
                thread::sleep(Duration::from_millis(1000));
                continue;
            }
        };

        log_pipeline(&format!("[ADB_CAPTURE] Launching screenrecord on {}...", target_serial));

        // Terminate any previous screenrecord instance on target device
        let mut kill_cmd = Command::new(&adb_path);
        kill_cmd.args(["-s", &target_serial, "shell", "pkill", "-f", "screenrecord"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            kill_cmd.creation_flags(0x08000000);
        }
        let _ = kill_cmd.output();

        let mut cmd = Command::new(&adb_path);
        cmd.args([
            "-s",
            &target_serial,
            "exec-out",
            "screenrecord",
            "--output-format=h264",
            "--bit-rate",
            "8000000",
            "--time-limit",
            "180",
            "-",
        ]);
        cmd.stdout(Stdio::piped());
        cmd.stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                log_pipeline(&format!("[ADB_CAPTURE_ERR] Failed to spawn adb: {}", e));
                thread::sleep(Duration::from_millis(1000));
                continue;
            }
        };

        let stdout = match child.stdout.take() {
            Some(s) => s,
            None => {
                let _ = child.kill();
                continue;
            }
        };

        if let Ok(mut lock) = child_slot.lock() {
            *lock = Some(child);
        }

        let _ = app_handle.emit(
            "video-status",
            VideoStreamState {
                is_streaming: true,
                width: last_width,
                height: last_height,
                fps: 0,
                bytes_received: total_bytes,
                frames_received: total_frames,
                error: None,
            },
        );

        let mut reader = BufReader::with_capacity(128 * 1024, stdout);
        let mut chunk_buf = [0u8; 32768];
        let mut acc_buf = Vec::with_capacity(256 * 1024);
        let mut cached_sps_pps: Option<Vec<u8>> = None;
        let mut fps_counter = 0;
        let mut last_fps_time = std::time::Instant::now();

        while running.load(Ordering::SeqCst) {
            match reader.read(&mut chunk_buf) {
                Ok(0) => {
                    log_pipeline("[ADB_CAPTURE] EOF from screenrecord pipe");
                    break;
                }
                Ok(n) => {
                    total_bytes += n as u64;
                    acc_buf.extend_from_slice(&chunk_buf[..n]);

                    // Extract and dispatch NAL units from acc_buf
                    loop {
                        let first = match find_start_code(&acc_buf, 0) {
                            Some(pos) => pos,
                            None => {
                                if acc_buf.len() > 1024 * 1024 {
                                    acc_buf.clear();
                                }
                                break;
                            }
                        };

                        let next = match find_start_code(&acc_buf, first.0 + first.1) {
                            Some(pos) => pos,
                            None => {
                                if first.0 > 0 {
                                    acc_buf.drain(0..first.0);
                                }
                                break;
                            }
                        };

                        let nal_bytes = acc_buf[first.0..next.0].to_vec();
                        let nal_offset = first.1;
                        let nal_type = if nal_bytes.len() > nal_offset {
                            nal_bytes[nal_offset] & 0x1F
                        } else {
                            0
                        };

                        let pts_us = stream_start.elapsed().as_micros() as i64;
                        let mut packet_type: u8 = 3; // default delta
                        let mut final_payload = nal_bytes;

                        if nal_type == 7 {
                            // SPS
                            packet_type = 1;
                            cached_sps_pps = Some(final_payload.clone());
                        } else if nal_type == 8 {
                            // PPS
                            packet_type = 1;
                            if let Some(ref mut sps) = cached_sps_pps {
                                sps.extend_from_slice(&final_payload);
                            }
                        } else if nal_type == 5 {
                            // IDR Keyframe
                            packet_type = 2;
                            if let Some(ref sps) = cached_sps_pps {
                                let mut merged = sps.clone();
                                merged.extend_from_slice(&final_payload);
                                final_payload = merged;
                            }
                        }

                        let is_video_frame = nal_type == 5 || nal_type == 1;
                        if is_video_frame {
                            total_frames += 1;
                            fps_counter += 1;
                        }

                        let b64 = base64_encode(&final_payload);
                        let packet_payload = VideoPacketPayload {
                            packet_type,
                            width: last_width,
                            height: last_height,
                            pts_us,
                            data_base64: b64,
                        };

                        if packet_type == 2 {
                            if let Ok(mut lock) = LAST_KEYFRAME_PACKET.lock() {
                                *lock = Some(packet_payload.clone());
                            }
                        }

                        let _ = app_handle.emit("video-packet", packet_payload);

                        if last_fps_time.elapsed().as_millis() >= 1000 {
                            let current_fps = fps_counter;
                            fps_counter = 0;
                            last_fps_time = std::time::Instant::now();

                            let _ = app_handle.emit(
                                "video-status",
                                VideoStreamState {
                                    is_streaming: true,
                                    width: last_width,
                                    height: last_height,
                                    fps: current_fps,
                                    bytes_received: total_bytes,
                                    frames_received: total_frames,
                                    error: None,
                                },
                            );
                        }

                        acc_buf.drain(0..next.0);
                    }
                }
                Err(e) => {
                    log_pipeline(&format!("[ADB_CAPTURE_READ_ERR] {}", e));
                    break;
                }
            }
        }

        // Clean up child process
        if let Ok(mut lock) = child_slot.lock() {
            if let Some(mut c) = lock.take() {
                let _ = c.kill();
                let _ = c.wait();
            }
        }

        if running.load(Ordering::SeqCst) {
            log_pipeline("[ADB_CAPTURE] screenrecord exited, auto-restarting in 50ms...");
            thread::sleep(Duration::from_millis(50));
        }
    }

    let _ = app_handle.emit(
        "video-status",
        VideoStreamState {
            is_streaming: false,
            width: last_width,
            height: last_height,
            fps: 0,
            bytes_received: total_bytes,
            frames_received: total_frames,
            error: None,
        },
    );
}

fn read_exact_or_timeout(
    stream: &mut TcpStream,
    buf: &mut [u8],
    running: &Arc<AtomicBool>,
) -> std::io::Result<bool> {
    let mut total_read = 0;
    while total_read < buf.len() {
        if !running.load(Ordering::SeqCst) {
            return Ok(false);
        }
        match stream.read(&mut buf[total_read..]) {
            Ok(0) => {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::UnexpectedEof,
                    "TCP stream closed by remote",
                ));
            }
            Ok(n) => {
                total_read += n;
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::TimedOut || e.kind() == std::io::ErrorKind::WouldBlock => {
                // Timeout, yield to check if still running
                thread::sleep(Duration::from_millis(5));
                continue;
            }
            Err(e) => return Err(e),
        }
    }
    Ok(true)
}

fn base64_encode(data: &[u8]) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut result = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0];
        let b1 = if chunk.len() > 1 { chunk[1] } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] } else { 0 };

        result.push(TABLE[(b0 >> 2) as usize] as char);
        result.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);

        if chunk.len() > 1 {
            result.push(TABLE[(((b1 & 0x0F) << 2) | (b2 >> 6)) as usize] as char);
        } else {
            result.push('=');
        }

        if chunk.len() > 2 {
            result.push(TABLE[(b2 & 0x3F) as usize] as char);
        } else {
            result.push('=');
        }
    }
    result
}
