#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, State, Theme, UserAttentionType, WebviewWindow, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_notification::NotificationExt;

#[derive(Serialize, Deserialize, Clone)]
struct DesktopPrefs {
    minimize_to_tray: bool,
}

impl Default for DesktopPrefs {
    fn default() -> Self {
        Self {
            minimize_to_tray: true,
        }
    }
}

struct AppState {
    prefs: Mutex<DesktopPrefs>,
    quitting: AtomicBool,
}

fn prefs_path() -> Option<PathBuf> {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(PathBuf::from))?;
    Some(base.join("WhisperAero").join("tauri-prefs.json"))
}

fn load_prefs() -> DesktopPrefs {
    let Some(path) = prefs_path() else {
        return DesktopPrefs::default();
    };
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<DesktopPrefs>(&s).ok())
        .unwrap_or_default()
}

fn save_prefs(prefs: &DesktopPrefs) {
    let Some(path) = prefs_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(prefs) {
        let _ = fs::write(path, json);
    }
}

fn restore_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeStatePayload {
    platform: &'static str,
    app_version: &'static str,
    notifications_granted: bool,
    launch_on_startup: bool,
    minimize_to_tray: bool,
}

#[tauri::command]
fn whisper_get_state(app: AppHandle, state: State<AppState>) -> NativeStatePayload {
    let minimize_to_tray = state
        .prefs
        .lock()
        .map(|p| p.minimize_to_tray)
        .unwrap_or(true);
    let launch_on_startup = app.autolaunch().is_enabled().unwrap_or(false);
    let app_version = option_env!("WHISPER_APP_VERSION").unwrap_or("2026.11.27.78");
    NativeStatePayload {
        platform: "windows",
        app_version,
        notifications_granted: true,
        launch_on_startup,
        minimize_to_tray,
    }
}

#[tauri::command]
fn whisper_notify(app: AppHandle, title: String, body: String) {
    if let Some(win) = app.get_webview_window("main") {
        let focused = win.is_focused().unwrap_or(false);
        let visible = win.is_visible().unwrap_or(false);
        let minimized = win.is_minimized().unwrap_or(false);
        if focused && visible && !minimized {
            return;
        }
        let _ = win.request_user_attention(Some(UserAttentionType::Informational));
    }
    let clean_title = if title.trim().is_empty() {
        "Whisper".to_string()
    } else {
        title
    };
    let clean_body = if body.trim().is_empty() {
        "New message".to_string()
    } else {
        body
    };
    let _ = app
        .notification()
        .builder()
        .title(&clean_title)
        .body(&clean_body)
        .show();
}

#[tauri::command]
fn whisper_test_notification(app: AppHandle) {
    let _ = app
        .notification()
        .builder()
        .title("Whisper Native Alerts")
        .body("Windows desktop notifications are working!")
        .show();
}

#[tauri::command]
fn whisper_set_minimize_to_tray(state: State<AppState>, enabled: bool) -> bool {
    if let Ok(mut prefs) = state.prefs.lock() {
        prefs.minimize_to_tray = enabled;
        save_prefs(&prefs);
    }
    enabled
}

#[tauri::command]
fn whisper_set_startup(app: AppHandle, enabled: bool) -> bool {
    let autolaunch = app.autolaunch();
    if enabled {
        let _ = autolaunch.enable();
    } else {
        let _ = autolaunch.disable();
    }
    autolaunch.is_enabled().unwrap_or(enabled)
}

#[tauri::command]
fn whisper_set_theme(window: WebviewWindow, dark: bool) {
    let theme = if dark { Theme::Dark } else { Theme::Light };
    let _ = window.set_theme(Some(theme));
}

#[tauri::command]
fn whisper_install_update(app: AppHandle, url: String, version: String) -> Result<(), String> {
    if !url.starts_with("https://github.com/zenosama0/whisper-aero/releases/") {
        return Err("Invalid update source URL".to_string());
    }
    let safe_ver: String = version
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-' || *c == '_')
        .collect();
    let ver_tag = if safe_ver.is_empty() {
        "latest".to_string()
    } else {
        safe_ver
    };

    let exe_path = std::env::current_exe().map_err(|e| e.to_string())?;
    let temp_dir = std::env::temp_dir();
    let temp_exe = temp_dir.join(format!("Whisper-update-{ver_tag}.exe"));
    let cmd_path = temp_dir.join("whisper-apply-update.cmd");
    let pid = std::process::id();

    let script = format!(
        "@echo off\r\ncurl.exe -fsSL \"{url}\" -o \"{temp_exe}\" || exit /b 1\r\n:wait\r\ntasklist /FI \"PID eq {pid}\" 2>NUL | find \"{pid}\" >NUL\r\nif not errorlevel 1 (\r\n  timeout /t 1 /nobreak >NUL\r\n  goto wait\r\n)\r\ncopy /Y \"{temp_exe}\" \"{exe_path}\" >NUL\r\nstart \"\" \"{exe_path}\"\r\ndel \"{temp_exe}\" >NUL 2>&1\r\ndel \"%~f0\" >NUL 2>&1\r\n",
        url = url,
        temp_exe = temp_exe.display(),
        pid = pid,
        exe_path = exe_path.display()
    );

    fs::write(&cmd_path, script).map_err(|e| e.to_string())?;

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        std::process::Command::new("cmd.exe")
            .args(["/c", &cmd_path.to_string_lossy()])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = cmd_path;
    }

    if let Some(state) = app.try_state::<AppState>() {
        state.quitting.store(true, Ordering::SeqCst);
    }
    app.exit(0);
    Ok(())
}

fn main() {
    let initial_prefs = load_prefs();
    tauri::Builder::default()
        .manage(AppState {
            prefs: Mutex::new(initial_prefs),
            quitting: AtomicBool::new(false),
        })
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            restore_main_window(app);
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .invoke_handler(tauri::generate_handler![
            whisper_get_state,
            whisper_notify,
            whisper_test_notification,
            whisper_set_minimize_to_tray,
            whisper_set_startup,
            whisper_set_theme,
            whisper_install_update,
        ])
        .setup(|app| {
            let open_item = MenuItem::with_id(app, "open", "Open Whisper", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit Whisper", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Whisper")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => restore_main_window(app),
                    "quit" => {
                        if let Some(state) = app.try_state::<AppState>() {
                            state.quitting.store(true, Ordering::SeqCst);
                        }
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        restore_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _tray = tray_builder.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                if let Some(state) = app.try_state::<AppState>() {
                    if state.quitting.load(Ordering::SeqCst) {
                        return;
                    }
                    let minimize = state
                        .prefs
                        .lock()
                        .map(|p| p.minimize_to_tray)
                        .unwrap_or(true);
                    if minimize {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Whisper desktop shell")
        .run(|_app, _event| {});
}
