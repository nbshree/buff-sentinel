use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};

use image::{Rgba, RgbaImage};
use tauri::{
    AppHandle, Manager,
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{TrayIconBuilder, TrayIconEvent},
};

use crate::{buff_assistant, macro_dispatch};

const TRAY_ID: &str = "main";
const TRAY_TOOLTIP: &str = "BuffFlow";
const TRAY_TOOLTIP_MACRO_ENABLED: &str = "BuffFlow · 智能宏已启用";
const MACRO_TRAY_DISABLED: u8 = 1;
const MACRO_TRAY_ENABLED: u8 = 2;
const BADGE_COLOR: [u8; 3] = [239, 68, 68];
const BADGE_RING_COLOR: [u8; 3] = [255, 255, 255];
const MENU_SHOW: &str = "show-window";
const MENU_START_BUFF_MONITOR: &str = "start-buff-monitor";
const MENU_STOP_BUFF_MONITOR: &str = "stop-buff-monitor";
const MENU_TOGGLE_MACRO: &str = "toggle-macro-dispatch";
const MENU_QUIT: &str = "quit";

#[derive(Default)]
pub struct DesktopState {
    is_quitting: AtomicBool,
    macro_tray_state: AtomicU8,
}

impl DesktopState {
    pub fn is_quitting(&self) -> bool {
        self.is_quitting.load(Ordering::Relaxed)
    }
}

pub fn create_tray(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, MENU_SHOW, "显示窗口", true, None::<&str>)?;
    let start = MenuItem::with_id(app, MENU_START_BUFF_MONITOR, "开始监控", true, None::<&str>)?;
    let stop = MenuItem::with_id(app, MENU_STOP_BUFF_MONITOR, "停止监控", true, None::<&str>)?;
    let macro_toggle = MenuItem::with_id(
        app,
        MENU_TOGGLE_MACRO,
        "启用 / 暂停智能宏",
        true,
        None::<&str>,
    )?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, MENU_QUIT, "退出", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[&show, &start, &stop, &macro_toggle, &separator, &quit],
    )?;

    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip(TRAY_TOOLTIP)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().0.as_str() {
            MENU_SHOW => show_main_window(app),
            MENU_START_BUFF_MONITOR => {
                let _ = buff_assistant::start_buff_monitor_internal(app);
            }
            MENU_STOP_BUFF_MONITOR => buff_assistant::stop_buff_monitor_internal(app),
            MENU_TOGGLE_MACRO => macro_dispatch::toggle_enabled_internal(app),
            MENU_QUIT => quit_app(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(event, TrayIconEvent::DoubleClick { .. }) {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon().cloned() {
        tray = tray.icon(icon);
    }
    tray.build(app)?;
    sync_macro_tray_state(app);
    Ok(())
}

pub(crate) fn sync_macro_tray_state(app: &AppHandle) {
    let task_app = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        if let Err(error) = apply_macro_tray_state(&task_app) {
            macro_dispatch::append_system_log(&task_app, format!("托盘状态更新失败：{error}"));
        }
    }) {
        macro_dispatch::append_system_log(app, format!("无法调度托盘状态更新：{error}"));
    }
}

fn apply_macro_tray_state(app: &AppHandle) -> Result<(), String> {
    let enabled = app.state::<macro_dispatch::MacroDispatch>().is_enabled();
    let next_state = if enabled {
        MACRO_TRAY_ENABLED
    } else {
        MACRO_TRAY_DISABLED
    };
    let desktop_state = app
        .try_state::<DesktopState>()
        .ok_or_else(|| "桌面状态尚未初始化".to_string())?;
    if desktop_state.macro_tray_state.load(Ordering::Relaxed) == next_state {
        return Ok(());
    }
    let tray = app
        .tray_by_id(TRAY_ID)
        .ok_or_else(|| "未找到托盘图标".to_string())?;
    let base_icon = app
        .default_window_icon()
        .ok_or_else(|| "未找到应用图标".to_string())?;
    tray.set_icon(Some(macro_tray_icon(base_icon, enabled)))
        .map_err(|error| error.to_string())?;
    let tooltip = if enabled {
        TRAY_TOOLTIP_MACRO_ENABLED
    } else {
        TRAY_TOOLTIP
    };
    tray.set_tooltip(Some(tooltip))
        .map_err(|error| error.to_string())?;
    desktop_state
        .macro_tray_state
        .store(next_state, Ordering::Relaxed);
    Ok(())
}

fn macro_tray_icon(base: &Image<'_>, enabled: bool) -> Image<'static> {
    if !enabled {
        return base.clone().to_owned();
    }
    let width = base.width();
    let height = base.height();
    let Some(mut image) = RgbaImage::from_raw(width, height, base.rgba().to_vec()) else {
        return base.clone().to_owned();
    };
    draw_macro_badge(&mut image);
    Image::new_owned(image.into_raw(), width, height)
}

fn draw_macro_badge(image: &mut RgbaImage) {
    let width = image.width();
    let height = image.height();
    let shortest_edge = width.min(height) as f32;
    if shortest_edge == 0.0 {
        return;
    }
    let radius = (shortest_edge * 0.135).clamp(3.0, 18.0);
    let ring_width = (shortest_edge * 0.045).clamp(1.0, 3.0);
    let outer_radius = radius + ring_width;
    let inset = (shortest_edge * 0.20).max(outer_radius + 1.0);
    let center_x = width as f32 - inset;
    let center_y = height as f32 - inset;
    let min_x = (center_x - outer_radius - 1.0).floor().max(0.0) as u32;
    let max_x = (center_x + outer_radius + 1.0).ceil().min(width as f32) as u32;
    let min_y = (center_y - outer_radius - 1.0).floor().max(0.0) as u32;
    let max_y = (center_y + outer_radius + 1.0).ceil().min(height as f32) as u32;

    for y in min_y..max_y {
        for x in min_x..max_x {
            let dx = x as f32 + 0.5 - center_x;
            let dy = y as f32 + 0.5 - center_y;
            let distance = (dx * dx + dy * dy).sqrt();
            let ring_coverage = circle_coverage(distance, outer_radius);
            let badge_coverage = circle_coverage(distance, radius);
            let pixel = image.get_pixel_mut(x, y);
            if ring_coverage > 0.0 {
                blend_pixel(pixel, BADGE_RING_COLOR, ring_coverage);
            }
            if badge_coverage > 0.0 {
                blend_pixel(pixel, BADGE_COLOR, badge_coverage);
            }
        }
    }
}

fn circle_coverage(distance: f32, radius: f32) -> f32 {
    (radius + 0.5 - distance).clamp(0.0, 1.0)
}

fn blend_pixel(pixel: &mut Rgba<u8>, color: [u8; 3], coverage: f32) {
    let source_alpha = coverage.clamp(0.0, 1.0);
    let destination_alpha = f32::from(pixel[3]) / 255.0;
    let output_alpha = source_alpha + destination_alpha * (1.0 - source_alpha);
    if output_alpha <= f32::EPSILON {
        *pixel = Rgba([color[0], color[1], color[2], 0]);
        return;
    }

    for channel in 0..3 {
        let destination = f32::from(pixel[channel]);
        let source = f32::from(color[channel]);
        pixel[channel] = ((source * source_alpha
            + destination * destination_alpha * (1.0 - source_alpha))
            / output_alpha)
            .round() as u8;
    }
    pixel[3] = (output_alpha * 255.0).round() as u8;
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn quit_app(app: &AppHandle) {
    let _ = buff_assistant::stop_buff_workspace_activity_internal(app);
    macro_dispatch::stop_current_run_internal(app);
    app.state::<DesktopState>()
        .is_quitting
        .store(true, Ordering::Relaxed);
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn macro_badge_is_drawn_in_the_bottom_right() {
        let mut image = RgbaImage::from_pixel(32, 32, Rgba([0, 0, 0, 0]));

        draw_macro_badge(&mut image);

        let badge_pixels = image
            .enumerate_pixels()
            .filter(|(_, _, pixel)| pixel[0] > 200 && pixel[1] < 110 && pixel[3] > 128)
            .map(|(x, y, _)| (x, y))
            .collect::<Vec<_>>();
        assert!(!badge_pixels.is_empty());
        assert!(
            badge_pixels
                .iter()
                .all(|(x, y)| *x >= image.width() / 2 && *y >= image.height() / 2)
        );
        assert_eq!(*image.get_pixel(2, 2), Rgba([0, 0, 0, 0]));
    }

    #[test]
    fn disabled_tray_icon_keeps_the_original_pixels() {
        let pixels = vec![12, 34, 56, 255].repeat(32 * 32);
        let base = Image::new_owned(pixels.clone(), 32, 32);

        let icon = macro_tray_icon(&base, false);

        assert_eq!((icon.width(), icon.height()), (32, 32));
        assert_eq!(icon.rgba(), pixels);
    }
}
