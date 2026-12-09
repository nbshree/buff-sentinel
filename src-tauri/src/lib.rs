mod buff_assistant;
mod desktop;
mod feature_access;
mod macro_dispatch;
mod platform;
mod updater;

use tauri::{Manager, RunEvent, WindowEvent};
use tauri_plugin_global_shortcut::ShortcutState;

#[tauri::command]
fn get_app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    platform::enable_per_monitor_dpi_awareness();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            desktop::show_main_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state == ShortcutState::Pressed
                        && !macro_dispatch::handle_coordinate_shortcut(app, *shortcut)
                    {
                        buff_assistant::handle_monitor_hotkey_pressed(app);
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let feature_access = feature_access::FeatureAccess::load(app.handle())?;
            let macro_unlocked = feature_access.status().macro_unlocked;
            app.manage(feature_access);
            let (buff_state, _notices) = buff_assistant::BuffAssistant::load(app.handle())?;
            let (macro_dispatch_state, _macro_notices) =
                macro_dispatch::MacroDispatch::load(app.handle(), macro_unlocked)?;
            app.manage(buff_state);
            app.manage(macro_dispatch_state);
            app.manage(desktop::DesktopState::default());
            app.manage(updater::PendingUpdate::default());
            buff_assistant::initialize_monitor_hotkey(app.handle());
            macro_dispatch::initialize(app.handle());
            updater::schedule_installer_cleanup(app.package_info().name.clone());
            desktop::create_tray(app.handle())?;
            buff_assistant::create_overlay(app.handle())?;
            desktop::show_main_window(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                if !app.state::<desktop::DesktopState>().is_quitting() {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_app_version,
            feature_access::get_feature_access_status,
            feature_access::submit_feedback,
            updater::check_for_update,
            updater::install_update,
            buff_assistant::get_buff_assistant_state,
            buff_assistant::list_buff_capture_windows,
            buff_assistant::list_buff_sound_templates,
            buff_assistant::list_buff_audio_output_devices,
            buff_assistant::capture_buff_preview,
            buff_assistant::clear_buff_capture_target,
            buff_assistant::start_buff_capture_restore,
            buff_assistant::cancel_buff_capture_restore,
            buff_assistant::update_buff_search_region,
            buff_assistant::get_buff_listener_template,
            buff_assistant::request_buff_borderless_capture_access,
            buff_assistant::save_buff_listener,
            buff_assistant::update_buff_listener,
            buff_assistant::delete_buff_listener,
            buff_assistant::update_buff_assistant_settings,
            buff_assistant::reset_buff_assistant_config,
            buff_assistant::start_buff_monitor,
            buff_assistant::stop_buff_monitor,
            buff_assistant::start_buff_template_test,
            buff_assistant::stop_buff_template_test,
            buff_assistant::play_buff_assistant_sound,
            buff_assistant::test_buff_audio_output,
            buff_assistant::import_buff_assistant_sound,
            buff_assistant::open_tts_online,
            buff_assistant::set_buff_overlay_edit_mode,
            buff_assistant::set_buff_overlay_preview_mode,
            macro_dispatch::get_macro_dispatch_state,
            macro_dispatch::capture_macro_dispatch_preview,
            macro_dispatch::save_macro_dispatch_settings,
            macro_dispatch::update_macro_dispatch_search_region,
            macro_dispatch::save_macro_dispatch_state,
            macro_dispatch::save_macro_dispatch_branch,
            macro_dispatch::delete_macro_dispatch_state,
            macro_dispatch::delete_macro_dispatch_branch,
            macro_dispatch::get_macro_dispatch_template,
            macro_dispatch::set_macro_dispatch_enabled,
            macro_dispatch::start_macro_coordinate_capture,
            macro_dispatch::stop_macro_coordinate_capture,
            macro_dispatch::reset_macro_dispatch_config,
        ])
        .build(tauri::generate_context!())
        .expect("error while building BuffFlow");

    app.run(|app, event| match event {
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => desktop::show_main_window(app),
        RunEvent::Exit => {
            let _ = buff_assistant::stop_buff_workspace_activity_internal(app);
            macro_dispatch::stop_current_run_internal(app);
        }
        _ => {}
    });
}
