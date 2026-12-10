mod input;
mod model;
mod storage;

use std::{
    borrow::Cow,
    io::Cursor,
    path::PathBuf,
    sync::{
        Mutex, MutexGuard,
        atomic::{AtomicU64, Ordering},
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use image::{DynamicImage, GrayImage, Luma, RgbaImage};
use serde::Deserialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

use crate::buff_assistant::{
    self,
    capture::{CapturedImage, capture_snapshot},
    detector::{
        TemplateData, bright_text_feature, bright_text_radius, match_template,
        rgba_to_gray_with_buffer,
    },
    model::{
        BuffMatchMode, BuffTarget, BuffTemplatePreview, BuffTemplateSummary, CapturePreview,
        NormalizedRect,
    },
    storage as buff_storage, windows,
};

use model::{DEFAULT_ACTION_DELAY_MS, default_mouse_button, modifier_label};
pub use model::{
    InputGesture, InputModifier, MacroAction, MacroActionKind, MacroActivity, MacroDispatchBranch,
    MacroDispatchConfig, MacroDispatchSettings, MacroDispatchState, MacroDispatchStateSnapshot,
    MacroMatchResult, MatchOutcome,
};

const STATE_EVENT: &str = "macro-dispatch-state";
const MATCH_EVENT: &str = "macro-dispatch-match";
const SHARED_FRAME_WAIT_TIMEOUT: Duration = Duration::from_millis(800);
const SHARED_RECOGNITION_RETRY_WINDOW: Duration = Duration::from_millis(650);
const SHARED_RECOGNITION_RETRY_INTERVAL: Duration = Duration::from_millis(120);
const MAX_SHARED_RECOGNITION_ATTEMPTS: u32 = 5;
const PRE_ACTION_SETTLE_DELAY: Duration = Duration::from_millis(80);
static ID_SEQUENCE: AtomicU64 = AtomicU64::new(0);

struct StoredPreview {
    png: Vec<u8>,
    target: BuffTarget,
}

struct RuntimeData {
    config: MacroDispatchConfig,
    activity: MacroActivity,
    storage_directory: PathBuf,
    preview: Option<StoredPreview>,
    coordinate_capture_branch_id: Option<String>,
    registered_coordinate_accelerator: Option<String>,
    last_match: Option<MacroMatchResult>,
    last_error: Option<String>,
    hotkey_errors: Vec<String>,
    logs: Vec<String>,
    run_token: u64,
    run_cursor_origin: Option<(i32, i32)>,
}

pub struct MacroDispatch {
    inner: Mutex<RuntimeData>,
}

impl MacroDispatch {
    pub fn load(app: &AppHandle, macro_unlocked: bool) -> Result<(Self, Vec<String>), String> {
        let directory = storage::storage_directory(app)?;
        let (mut config, mut notices) = storage::load_config(&directory);
        if apply_feature_access(&mut config, macro_unlocked) {
            notices.push("智能宏入口已锁定，本次启动保持暂停".into());
            if let Err(error) = storage::save_config(&directory, &config) {
                notices.push(error);
            }
        }
        let activity = if config.settings.enabled {
            MacroActivity::Ready
        } else {
            MacroActivity::Disabled
        };
        Ok((
            Self {
                inner: Mutex::new(RuntimeData {
                    config,
                    activity,
                    storage_directory: directory,
                    preview: None,
                    coordinate_capture_branch_id: None,
                    registered_coordinate_accelerator: None,
                    last_match: None,
                    last_error: None,
                    hotkey_errors: Vec::new(),
                    logs: notices.clone(),
                    run_token: 0,
                    run_cursor_origin: None,
                }),
            },
            notices,
        ))
    }

    fn lock(&self) -> MutexGuard<'_, RuntimeData> {
        self.inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(crate) fn is_enabled(&self) -> bool {
        self.lock().config.settings.enabled
    }

    fn snapshot(&self, app: &AppHandle) -> MacroDispatchStateSnapshot {
        let inner = self.lock();
        let target = buff_assistant::shared_target(app);
        let target_ready = inner.config.is_ready(target.as_ref());
        MacroDispatchStateSnapshot {
            config: inner.config.clone(),
            activity: inner.activity,
            target,
            target_ready,
            coordinate_capture_branch_id: inner.coordinate_capture_branch_id.clone(),
            last_match: inner.last_match.clone(),
            last_error: inner.last_error.clone(),
            hotkey_errors: inner.hotkey_errors.clone(),
            logs: inner.logs.clone(),
        }
    }
}

pub fn initialize(app: &AppHandle) {
    let result = input::install(app.clone());
    let state = app.state::<MacroDispatch>();
    let mut inner = state.lock();
    match result {
        Ok(()) => inner.hotkey_errors.clear(),
        Err(error) => {
            inner.hotkey_errors = vec![error.clone()];
            push_log_locked(&mut inner, format!("输入监听初始化失败：{error}"));
        }
    }
}

#[tauri::command]
pub fn get_macro_dispatch_state(
    app: AppHandle,
    state: State<'_, MacroDispatch>,
) -> MacroDispatchStateSnapshot {
    state.snapshot(&app)
}

#[tauri::command]
pub fn capture_macro_dispatch_preview(
    app: AppHandle,
    state: State<'_, MacroDispatch>,
) -> Result<CapturePreview, String> {
    if let Some((png, target)) = buff_assistant::shared_preview(&app) {
        let image = image::load_from_memory(&png)
            .map_err(|error| format!("读取共享捕获预览失败：{error}"))?;
        let preview = CapturePreview {
            window_id: windows::find_target(&target)
                .ok()
                .flatten()
                .map(|window| window.as_raw_hwnd() as usize)
                .unwrap_or_default()
                .to_string(),
            data_url: png_bytes_data_url(&png),
            width: image.width(),
            height: image.height(),
            target: target.clone(),
        };
        state.lock().preview = Some(StoredPreview { png, target });
        emit_state(&app, state.snapshot(&app));
        return Ok(preview);
    }
    let target = buff_assistant::shared_target(&app)
        .ok_or_else(|| "请先在共享捕获中选择并捕获游戏窗口".to_string())?;
    let (window, candidate) = windows::resolve_target(&target)?
        .ok_or_else(|| "当前共享游戏窗口不可用，请回到共享捕获重新捕获".to_string())?;
    if !windows::is_window_ready(window) {
        return Err("游戏窗口已最小化或不可见，请恢复窗口后重试".into());
    }
    let result = capture_snapshot(window, buff_assistant::shared_capture_border_setting(&app))
        .and_then(|outcome| {
            let image = outcome.value;
            let png = encode_png(&image)?;
            let preview_target = BuffTarget {
                reference_width: image.width,
                reference_height: image.height,
                ..windows::target_from_candidate(&candidate)
            };
            state.lock().preview = Some(StoredPreview {
                png: png.clone(),
                target: preview_target.clone(),
            });
            Ok(CapturePreview {
                window_id: candidate.id,
                data_url: png_bytes_data_url(&png),
                width: image.width,
                height: image.height,
                target: preview_target,
            })
        });
    if let Err(error) = &result {
        record_error(&app, state.inner(), error);
    } else {
        emit_state(&app, state.snapshot(&app));
    }
    result
}

#[tauri::command]
pub fn save_macro_dispatch_settings(
    app: AppHandle,
    state: State<'_, MacroDispatch>,
    mut settings: MacroDispatchSettings,
) -> Result<MacroDispatchStateSnapshot, String> {
    if settings.enabled {
        crate::feature_access::ensure_macro_unlocked(&app)?;
    }
    settings.sanitize()?;
    validate_against_buff_hotkey(&app, &settings)?;
    {
        let inner = state.lock();
        if is_busy(inner.activity) && settings.enabled {
            return Err("智能宏正在执行，请先等待完成或使用紧急停止".into());
        }
    }
    let target = buff_assistant::shared_target(&app);
    let before_enabled = state.lock().config.settings.enabled;
    let (old_settings, mut next_config, directory) = {
        let inner = state.lock();
        (
            inner.config.settings.clone(),
            inner.config.clone(),
            inner.storage_directory.clone(),
        )
    };
    next_config.settings = settings.clone();
    if settings.enabled && !next_config.is_ready(target.as_ref()) {
        return Err("请先完成共享窗口目标、搜索区域和至少一个完整状态/分支".into());
    }
    next_config.sanitize()?;
    storage::save_config(&directory, &next_config)?;
    let stopped = before_enabled && !next_config.settings.enabled;
    let snapshot = {
        let mut inner = state.lock();
        clear_coordinate_capture_locked(&app, &mut inner);
        inner.config = next_config;
        if stopped {
            stop_run_locked(&mut inner);
        } else {
            inner.activity = if inner.config.settings.enabled {
                MacroActivity::Ready
            } else {
                MacroActivity::Disabled
            };
        }
        inner.last_error = None;
        let message = if inner.config.settings.enabled {
            "智能宏已启用"
        } else if old_settings.enabled {
            "智能宏已暂停"
        } else {
            "智能宏设置已保存"
        };
        push_log_locked(&mut inner, message);
        snapshot_from_runtime(&app, &inner)
    };
    emit_state(&app, snapshot.clone());
    Ok(snapshot)
}

#[tauri::command]
pub fn update_macro_dispatch_search_region(
    app: AppHandle,
    state: State<'_, MacroDispatch>,
    search_region: NormalizedRect,
) -> Result<MacroDispatchStateSnapshot, String> {
    ensure_configuration_editable(state.inner())?;
    let directory = state.lock().storage_directory.clone();
    let snapshot = {
        let mut inner = state.lock();
        clear_coordinate_capture_locked(&app, &mut inner);
        inner.config.search_region = Some(search_region.sanitized());
        storage::save_config(&directory, &inner.config)?;
        inner.last_error = None;
        push_log_locked(&mut inner, "共享识别区域已保存");
        snapshot_from_runtime(&app, &inner)
    };
    emit_state(&app, snapshot.clone());
    Ok(snapshot)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveMacroStateRequest {
    state_id: Option<String>,
    name: String,
    enabled: bool,
    match_mode: crate::buff_assistant::model::BuffMatchMode,
    threshold: f32,
    search_region: Option<NormalizedRect>,
    crop: Option<NormalizedRect>,
    mask_data_url: Option<String>,
}

#[tauri::command]
pub fn save_macro_dispatch_state(
    app: AppHandle,
    state: State<'_, MacroDispatch>,
    request: SaveMacroStateRequest,
) -> Result<MacroDispatchStateSnapshot, String> {
    ensure_configuration_editable(state.inner())?;
    let directory = state.lock().storage_directory.clone();
    let (preview_target, template) = if let Some(crop) = request.crop {
        let region = request
            .search_region
            .ok_or_else(|| "请先框选共享识别区域".to_string())?;
        create_template(
            &app,
            state.inner(),
            &directory,
            "macro-state",
            region,
            crop,
            request.mask_data_url.as_deref(),
        )?
    } else {
        (None, None)
    };
    let snapshot = {
        let mut inner = state.lock();
        clear_coordinate_capture_locked(&app, &mut inner);
        let id = request.state_id.unwrap_or_else(|| create_id("state"));
        let existing_index = inner.config.states.iter().position(|item| item.id == id);
        if existing_index.is_none() && inner.config.states.len() >= model::MAX_STATES {
            return Err(format!("最多只能添加 {} 个状态", model::MAX_STATES));
        }
        let existing_template =
            existing_index.and_then(|index| inner.config.states[index].template.clone());
        let mask_only_update = template.is_none() && request.mask_data_url.is_some();
        let next_template = template.or(existing_template);
        if next_template.is_none() {
            return Err("状态需要先采集识别模板".into());
        }
        if mask_only_update
            && let (Some(mask_data_url), Some(template)) =
                (request.mask_data_url.as_deref(), next_template.as_ref())
        {
            save_existing_template_mask(&directory, template, mask_data_url)?;
        }
        if let Some(region) = request.search_region {
            inner.config.search_region = Some(region.sanitized());
        }
        if inner.config.search_region.is_none() {
            return Err("状态需要先框选共享识别区域".into());
        }
        if let Some(target) = preview_target {
            inner.config.target_fingerprint = Some((&target).into());
        }
        if let Some(index) = existing_index {
            if let Some(old) = inner.config.states[index].template.take()
                && next_template.as_ref().is_some_and(|next| next.id != old.id)
            {
                let _ = buff_storage::delete_template(&directory, &old);
            }
            inner.config.states[index].name = request.name;
            inner.config.states[index].enabled = request.enabled;
            inner.config.states[index].match_mode = request.match_mode;
            inner.config.states[index].threshold = request.threshold;
            inner.config.states[index].template = next_template;
        } else {
            inner.config.states.push(MacroDispatchState {
                id,
                name: request.name,
                enabled: request.enabled,
                match_mode: request.match_mode,
                threshold: request.threshold,
                template: next_template,
                branches: Vec::new(),
            });
        }
        inner.config.settings.enabled = false;
        inner.config.sanitize()?;
        inner.activity = MacroActivity::Disabled;
        storage::save_config(&directory, &inner.config)?;
        inner.last_error = None;
        push_log_locked(&mut inner, "状态配置已保存");
        snapshot_from_runtime(&app, &inner)
    };
    emit_state(&app, snapshot.clone());
    Ok(snapshot)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveMacroBranchRequest {
    state_id: String,
    branch_id: Option<String>,
    name: String,
    enabled: bool,
    restore_cursor: bool,
    search_region: Option<NormalizedRect>,
    crop: Option<NormalizedRect>,
    mask_data_url: Option<String>,
    actions: Vec<MacroAction>,
}

#[tauri::command]
pub fn save_macro_dispatch_branch(
    app: AppHandle,
    state: State<'_, MacroDispatch>,
    request: SaveMacroBranchRequest,
) -> Result<MacroDispatchStateSnapshot, String> {
    ensure_configuration_editable(state.inner())?;
    let directory = state.lock().storage_directory.clone();
    let (preview_target, template) = if let Some(crop) = request.crop {
        let region = request
            .search_region
            .ok_or_else(|| "请先框选共享识别区域".to_string())?;
        create_template(
            &app,
            state.inner(),
            &directory,
            "macro-branch",
            region,
            crop,
            request.mask_data_url.as_deref(),
        )?
    } else {
        (None, None)
    };
    let snapshot = {
        let mut inner = state.lock();
        clear_coordinate_capture_locked(&app, &mut inner);
        let state_index = inner
            .config
            .states
            .iter()
            .position(|item| item.id == request.state_id)
            .ok_or_else(|| "状态不存在".to_string())?;
        let id = request.branch_id.unwrap_or_else(|| create_id("branch"));
        let existing_index = inner.config.states[state_index]
            .branches
            .iter()
            .position(|item| item.id == id);
        if existing_index.is_none()
            && inner.config.states[state_index].branches.len() >= model::MAX_BRANCHES_PER_STATE
        {
            return Err(format!(
                "每个状态最多只能添加 {} 个分支",
                model::MAX_BRANCHES_PER_STATE
            ));
        }
        let old_template = existing_index.and_then(|index| {
            inner.config.states[state_index].branches[index]
                .template
                .clone()
        });
        let mask_only_update = template.is_none() && request.mask_data_url.is_some();
        let next_template = template.or(old_template);
        if next_template.is_none() {
            return Err("分支需要先采集识别模板".into());
        }
        if mask_only_update
            && let (Some(mask_data_url), Some(template)) =
                (request.mask_data_url.as_deref(), next_template.as_ref())
        {
            save_existing_template_mask(&directory, template, mask_data_url)?;
        }
        if let Some(region) = request.search_region {
            inner.config.search_region = Some(region.sanitized());
        }
        if let Some(target) = preview_target {
            inner.config.target_fingerprint = Some((&target).into());
        }
        let mut branch = MacroDispatchBranch {
            id,
            name: request.name,
            enabled: request.enabled,
            template: next_template,
            restore_cursor: request.restore_cursor,
            actions: request.actions,
        };
        branch.sanitize()?;
        if let Some(index) = existing_index {
            let previous = inner.config.states[state_index].branches[index].clone();
            if let Some(old) = previous.template
                && branch
                    .template
                    .as_ref()
                    .is_some_and(|next| next.id != old.id)
            {
                let _ = buff_storage::delete_template(&directory, &old);
            }
            inner.config.states[state_index].branches[index] = branch;
        } else {
            inner.config.states[state_index].branches.push(branch);
        }
        inner.config.settings.enabled = false;
        inner.config.sanitize()?;
        inner.activity = MacroActivity::Disabled;
        storage::save_config(&directory, &inner.config)?;
        inner.last_error = None;
        push_log_locked(&mut inner, "分支配置已保存");
        snapshot_from_runtime(&app, &inner)
    };
    emit_state(&app, snapshot.clone());
    Ok(snapshot)
}

#[tauri::command]
pub fn delete_macro_dispatch_state(
    app: AppHandle,
    state: State<'_, MacroDispatch>,
    state_id: String,
) -> Result<MacroDispatchStateSnapshot, String> {
    ensure_configuration_editable(state.inner())?;
    let directory = state.lock().storage_directory.clone();
    let snapshot = {
        let mut inner = state.lock();
        clear_coordinate_capture_locked(&app, &mut inner);
        let index = inner
            .config
            .states
            .iter()
            .position(|item| item.id == state_id)
            .ok_or_else(|| "状态不存在".to_string())?;
        let removed = inner.config.states.remove(index);
        if let Some(template) = removed.template {
            let _ = buff_storage::delete_template(&directory, &template);
        }
        for branch in removed.branches {
            if let Some(template) = branch.template {
                let _ = buff_storage::delete_template(&directory, &template);
            }
        }
        inner.config.settings.enabled = false;
        inner.activity = MacroActivity::Disabled;
        storage::save_config(&directory, &inner.config)?;
        push_log_locked(&mut inner, "状态及所属分支已删除");
        snapshot_from_runtime(&app, &inner)
    };
    emit_state(&app, snapshot.clone());
    Ok(snapshot)
}

#[tauri::command]
pub fn delete_macro_dispatch_branch(
    app: AppHandle,
    state: State<'_, MacroDispatch>,
    state_id: String,
    branch_id: String,
) -> Result<MacroDispatchStateSnapshot, String> {
    ensure_configuration_editable(state.inner())?;
    let directory = state.lock().storage_directory.clone();
    let snapshot = {
        let mut inner = state.lock();
        clear_coordinate_capture_locked(&app, &mut inner);
        let state_config = inner
            .config
            .states
            .iter_mut()
            .find(|item| item.id == state_id)
            .ok_or_else(|| "状态不存在".to_string())?;
        let index = state_config
            .branches
            .iter()
            .position(|item| item.id == branch_id)
            .ok_or_else(|| "分支不存在".to_string())?;
        let removed = state_config.branches.remove(index);
        if let Some(template) = removed.template {
            let _ = buff_storage::delete_template(&directory, &template);
        }
        inner.config.settings.enabled = false;
        inner.activity = MacroActivity::Disabled;
        storage::save_config(&directory, &inner.config)?;
        push_log_locked(&mut inner, "分支已删除");
        snapshot_from_runtime(&app, &inner)
    };
    emit_state(&app, snapshot.clone());
    Ok(snapshot)
}

#[tauri::command]
pub fn get_macro_dispatch_template(
    state: State<'_, MacroDispatch>,
    state_id: String,
    branch_id: Option<String>,
) -> Result<BuffTemplatePreview, String> {
    let (directory, summary) = {
        let inner = state.lock();
        let state_config = inner
            .config
            .states
            .iter()
            .find(|item| item.id == state_id)
            .ok_or_else(|| "状态不存在".to_string())?;
        let template = if let Some(branch_id) = branch_id {
            state_config
                .branches
                .iter()
                .find(|item| item.id == branch_id)
                .and_then(|branch| branch.template.clone())
        } else {
            state_config.template.clone()
        }
        .ok_or_else(|| "模板尚未配置".to_string())?;
        (inner.storage_directory.clone(), template)
    };
    let (image, mask, source) = buff_storage::load_template_editor_assets(&directory, &summary)?;
    Ok(BuffTemplatePreview {
        image_data_url: png_bytes_data_url(&image),
        mask_data_url: png_bytes_data_url(&mask),
        source_data_url: source.as_deref().map(png_bytes_data_url),
        crop: summary.crop,
    })
}

#[tauri::command]
pub fn set_macro_dispatch_enabled(
    app: AppHandle,
    _state: State<'_, MacroDispatch>,
    enabled: bool,
) -> Result<MacroDispatchStateSnapshot, String> {
    set_enabled_internal(&app, enabled)
}

fn clear_coordinate_capture_state_locked(inner: &mut RuntimeData) -> Option<String> {
    inner.coordinate_capture_branch_id = None;
    inner.registered_coordinate_accelerator.take()
}

fn record_coordinate_unregister_error_locked(
    inner: &mut RuntimeData,
    accelerator: &str,
    error: &str,
) {
    let message = format!("注销坐标采集快捷键 {accelerator} 失败：{error}");
    inner.hotkey_errors.push(message.clone());
    push_log_locked(inner, message);
}

fn clear_coordinate_capture_locked(app: &AppHandle, inner: &mut RuntimeData) {
    if let Some(accelerator) = clear_coordinate_capture_state_locked(inner)
        && let Err(error) = app.global_shortcut().unregister(accelerator.as_str())
    {
        record_coordinate_unregister_error_locked(inner, &accelerator, &error.to_string());
    }
}

#[tauri::command]
pub fn start_macro_coordinate_capture(
    app: AppHandle,
    state: State<'_, MacroDispatch>,
    state_id: String,
    branch_id: String,
) -> Result<MacroDispatchStateSnapshot, String> {
    ensure_configuration_editable(state.inner())?;
    let (exists, coordinate_gesture, accelerator) = {
        let inner = state.lock();
        (
            inner.config.states.iter().any(|item| {
                item.id == state_id && item.branches.iter().any(|branch| branch.id == branch_id)
            }),
            inner.config.settings.coordinate_gesture.clone(),
            coordinate_accelerator(&inner.config.settings),
        )
    };
    if !exists {
        return Err("目标分支不存在".into());
    }
    let Some(coordinate_gesture) = coordinate_gesture else {
        return Err("请先设置坐标采集手势".into());
    };
    {
        let mut inner = state.lock();
        clear_coordinate_capture_locked(&app, &mut inner);
    }
    if let Some(accelerator) = &accelerator {
        app.global_shortcut()
            .register(accelerator.as_str())
            .map_err(|error| format!("注册坐标采集快捷键 {accelerator} 失败：{error}"))?;
    }
    let snapshot = {
        let mut inner = state.lock();
        inner.coordinate_capture_branch_id = Some(branch_id);
        inner.registered_coordinate_accelerator = accelerator;
        let hint = format!(
            "坐标采集中：移动鼠标后按 {} 记录屏幕坐标",
            input::gesture_label(&coordinate_gesture)
        );
        push_log_locked(&mut inner, hint);
        snapshot_from_runtime(&app, &inner)
    };
    emit_state(&app, snapshot.clone());
    Ok(snapshot)
}

#[tauri::command]
pub fn stop_macro_coordinate_capture(
    app: AppHandle,
    state: State<'_, MacroDispatch>,
) -> MacroDispatchStateSnapshot {
    let snapshot = {
        let mut inner = state.lock();
        clear_coordinate_capture_locked(&app, &mut inner);
        push_log_locked(&mut inner, "已停止坐标采集");
        snapshot_from_runtime(&app, &inner)
    };
    emit_state(&app, snapshot.clone());
    snapshot
}

#[tauri::command]
pub fn reset_macro_dispatch_config(
    app: AppHandle,
    state: State<'_, MacroDispatch>,
) -> Result<MacroDispatchStateSnapshot, String> {
    ensure_configuration_editable(state.inner())?;
    let directory = state.lock().storage_directory.clone();
    storage::reset_data(&directory)?;
    let snapshot = {
        let mut inner = state.lock();
        clear_coordinate_capture_locked(&app, &mut inner);
        inner.config = MacroDispatchConfig::default();
        inner.activity = MacroActivity::Disabled;
        inner.preview = None;
        inner.last_match = None;
        inner.last_error = None;
        inner.logs.clear();
        push_log_locked(&mut inner, "智能宏配置已清空");
        snapshot_from_runtime(&app, &inner)
    };
    emit_state(&app, snapshot.clone());
    Ok(snapshot)
}

pub(crate) fn set_enabled_internal(
    app: &AppHandle,
    enabled: bool,
) -> Result<MacroDispatchStateSnapshot, String> {
    let state = app.state::<MacroDispatch>();
    if enabled {
        crate::feature_access::ensure_macro_unlocked(app)?;
        ensure_configuration_editable(state.inner())?;
    }
    let target = buff_assistant::shared_target(app);
    let (mut settings, mut config, directory) = {
        let inner = state.lock();
        (
            inner.config.settings.clone(),
            inner.config.clone(),
            inner.storage_directory.clone(),
        )
    };
    settings.enabled = enabled;
    settings.sanitize()?;
    validate_against_buff_hotkey(app, &settings)?;
    config.settings = settings;
    if enabled && !config.is_ready(target.as_ref()) {
        return Err("请先完成共享窗口目标、搜索区域和至少一个完整状态/分支".into());
    }
    storage::save_config(&directory, &config)?;
    let snapshot = {
        let mut inner = state.lock();
        clear_coordinate_capture_locked(app, &mut inner);
        inner.config = config;
        if enabled {
            inner.activity = MacroActivity::Ready;
        } else {
            stop_run_locked(&mut inner);
        }
        inner.last_error = None;
        push_log_locked(
            &mut inner,
            if enabled {
                "智能宏已启用"
            } else {
                "智能宏已暂停"
            },
        );
        snapshot_from_runtime(app, &inner)
    };
    emit_state(app, snapshot.clone());
    Ok(snapshot)
}

pub(crate) fn toggle_enabled_internal(app: &AppHandle) {
    let enabled = app.state::<MacroDispatch>().lock().config.settings.enabled;
    if let Err(error) = set_enabled_internal(app, !enabled) {
        let state = app.state::<MacroDispatch>();
        record_error(app, state.inner(), &error);
    }
}

pub(crate) fn stop_current_run_internal(app: &AppHandle) {
    let state = app.state::<MacroDispatch>();
    let snapshot = {
        let mut inner = state.lock();
        stop_run_locked(&mut inner);
        snapshot_from_runtime(app, &inner)
    };
    emit_state(app, snapshot);
}

pub(crate) fn validate_buff_monitor_hotkey(
    app: &AppHandle,
    monitor_hotkey: Option<&str>,
) -> Result<(), String> {
    let Some(monitor_hotkey) = monitor_hotkey else {
        return Ok(());
    };
    let Some(state) = app.try_state::<MacroDispatch>() else {
        return Ok(());
    };
    let settings = state.lock().config.settings.clone();
    let monitor = normalize_accelerator(monitor_hotkey);
    let mut gestures = Vec::new();
    if let Some(trigger) = &settings.trigger_gesture {
        gestures.push(("触发手势", trigger));
    }
    if let Some(coordinate) = &settings.coordinate_gesture {
        gestures.push(("坐标采集手势", coordinate));
    }
    if let Some(toggle) = &settings.toggle_gesture {
        gestures.push(("启停热键", toggle));
    }
    for (label, gesture) in gestures {
        if let InputGesture::Key { key, modifiers } = gesture {
            let accelerator = key_accelerator(key, modifiers);
            if accelerator == monitor {
                return Err(format!("{label}与 Buff 监控热键冲突：{monitor_hotkey}"));
            }
        }
    }
    Ok(())
}

pub(crate) fn handle_global_gesture(app: &AppHandle, gesture: InputGesture) -> bool {
    let Some(state) = app.try_state::<MacroDispatch>() else {
        return false;
    };
    let key = gesture.conflict_key();
    let (enabled, toggle, coordinate, trigger, coordinate_branch, activity) = {
        let inner = state.lock();
        (
            inner.config.settings.enabled,
            inner
                .config
                .settings
                .toggle_gesture
                .as_ref()
                .map(InputGesture::conflict_key),
            inner
                .config
                .settings
                .coordinate_gesture
                .as_ref()
                .map(InputGesture::conflict_key),
            inner
                .config
                .settings
                .trigger_gesture
                .as_ref()
                .map(InputGesture::conflict_key),
            inner.coordinate_capture_branch_id.clone(),
            inner.activity,
        )
    };
    if toggle.as_deref() == Some(key.as_str()) {
        let app = app.clone();
        thread::spawn(move || toggle_enabled_internal(&app));
        return true;
    }
    if coordinate.as_deref() == Some(key.as_str())
        && coordinate_branch.is_some()
        && matches!(gesture, InputGesture::Mouse { .. })
    {
        capture_coordinate_async(app.clone());
        return true;
    }
    if trigger.as_deref() == Some(key.as_str()) && enabled {
        if is_busy(activity) {
            append_log(app, "智能宏执行中，本次触发已忽略");
        } else {
            start_trigger_async(app.clone());
        }
    }
    false
}

pub(crate) fn handle_coordinate_shortcut(app: &AppHandle, shortcut: Shortcut) -> bool {
    let (armed, accelerator) = {
        let Some(state) = app.try_state::<MacroDispatch>() else {
            return false;
        };
        let inner = state.lock();
        (
            inner.coordinate_capture_branch_id.is_some(),
            coordinate_accelerator(&inner.config.settings),
        )
    };
    let Some(accelerator) = accelerator else {
        return false;
    };
    let Ok(configured) = accelerator.parse::<Shortcut>() else {
        return false;
    };
    if shortcut.id() != configured.id() {
        return false;
    }
    if armed {
        capture_coordinate_async(app.clone());
    }
    true
}

fn start_trigger_async(app: AppHandle) {
    let state = app.state::<MacroDispatch>();
    let token = {
        let mut inner = state.lock();
        if !inner.config.settings.enabled || is_busy(inner.activity) {
            return;
        }
        inner.run_token = inner.run_token.wrapping_add(1).max(1);
        inner.activity = MacroActivity::Capturing;
        inner.last_error = None;
        let snapshot = snapshot_from_runtime(&app, &inner);
        let token = inner.run_token;
        drop(inner);
        emit_state(&app, snapshot);
        token
    };
    thread::spawn(move || run_trigger(app, token));
}

fn run_trigger(app: AppHandle, token: u64) {
    let (config, show_border) = {
        let state = app.state::<MacroDispatch>();
        let inner = state.lock();
        if inner.run_token != token {
            return;
        }
        (
            inner.config.clone(),
            buff_assistant::shared_capture_border_setting(&app),
        )
    };
    let Some(trigger_gesture) = &config.settings.trigger_gesture else {
        finish_with_outcome(
            &app,
            token,
            MacroMatchResult::outcome(MatchOutcome::Error),
            "触发手势未设置，已取消本次执行".into(),
        );
        return;
    };
    if !input::wait_for_gesture_release(trigger_gesture, Duration::from_millis(1_000)) {
        finish_with_outcome(
            &app,
            token,
            MacroMatchResult::outcome(MatchOutcome::Error),
            "等待触发手势释放超时，已取消前置宏动作".into(),
        );
        return;
    }
    if let Some(pre_action) = &config.settings.pre_action_gesture {
        if !wait_for_token(&app, token, PRE_ACTION_SETTLE_DELAY) {
            return;
        }
        if let Err(error) = input::send_gesture(pre_action) {
            finish_with_outcome(
                &app,
                token,
                MacroMatchResult::outcome(MatchOutcome::Error),
                format!("前置宏动作执行失败：{error}"),
            );
            return;
        }
        append_log(
            &app,
            format!("已执行前置宏动作：{}", input::gesture_label(pre_action)),
        );
    } else {
        append_log(&app, "未配置前置宏动作，直接进入识别");
    }
    let capture_deadline = Instant::now() + Duration::from_millis(config.settings.trigger_delay_ms);
    let prepared = match prepare_recognition(&app, &config) {
        Ok(prepared) => prepared,
        Err(outcome) => {
            finish_with_match(&app, token, MacroMatchResult::outcome(outcome));
            return;
        }
    };
    if !run_is_active(&app, token) {
        return;
    }
    let remaining = capture_deadline.saturating_duration_since(Instant::now());
    if !remaining.is_zero() && !wait_for_token(&app, token, remaining) {
        return;
    }
    let target = prepared.target.clone();
    let search_region = match config.search_region {
        Some(region) => region,
        None => {
            finish_with_outcome(
                &app,
                token,
                MacroMatchResult::outcome(MatchOutcome::Error),
                "智能宏搜索区域未配置".into(),
            );
            return;
        }
    };
    let Some((window, _candidate)) = windows::resolve_target(&target).unwrap_or(None) else {
        finish_with_outcome(
            &app,
            token,
            MacroMatchResult::outcome(MatchOutcome::TargetUnavailable),
            "共享游戏窗口已经关闭".into(),
        );
        return;
    };
    if !windows::is_window_ready(window) {
        finish_with_outcome(
            &app,
            token,
            MacroMatchResult::outcome(MatchOutcome::TargetUnavailable),
            "游戏窗口已最小化或不可见".into(),
        );
        return;
    }
    let mut recognition_frame =
        match capture_recognition_frame(&app, &target, search_region, show_border) {
            Ok(frame) => frame,
            Err(error) => {
                finish_with_outcome(
                    &app,
                    token,
                    MacroMatchResult::outcome(MatchOutcome::Error),
                    error,
                );
                return;
            }
        };
    {
        let state = app.state::<MacroDispatch>();
        let mut inner = state.lock();
        if inner.run_token != token {
            return;
        }
        inner.activity = MacroActivity::Matching;
        let snapshot = snapshot_from_runtime(&app, &inner);
        drop(inner);
        emit_state(&app, snapshot);
    }
    let retry_deadline = Instant::now() + SHARED_RECOGNITION_RETRY_WINDOW;
    let mut attempt = 1;
    let matched = loop {
        match resolve_match(&app, &config, &prepared, &recognition_frame) {
            Ok(value) => break value,
            Err(outcome)
                if recognition_frame.shared
                    && retryable_recognition_miss(outcome)
                    && attempt < MAX_SHARED_RECOGNITION_ATTEMPTS
                    && Instant::now() < retry_deadline =>
            {
                append_log(
                    &app,
                    format!(
                        "第 {attempt} 次共享帧识别未命中，等待 {} ms 后重新取帧",
                        SHARED_RECOGNITION_RETRY_INTERVAL.as_millis()
                    ),
                );
                if !wait_for_token(&app, token, SHARED_RECOGNITION_RETRY_INTERVAL) {
                    return;
                }
                recognition_frame =
                    match capture_recognition_frame(&app, &target, search_region, show_border) {
                        Ok(frame) => frame,
                        Err(error) => {
                            finish_with_outcome(
                                &app,
                                token,
                                MacroMatchResult::outcome(MatchOutcome::Error),
                                error,
                            );
                            return;
                        }
                    };
                attempt += 1;
            }
            Err(outcome) => {
                finish_with_match(&app, token, MacroMatchResult::outcome(outcome));
                return;
            }
        }
    };
    let (state_config, branch) = matched;
    let result = MacroMatchResult {
        outcome: MatchOutcome::Matched,
        state_id: Some(state_config.id.clone()),
        state_name: Some(state_config.name.clone()),
        state_confidence: Some(state_config.confidence),
        branch_id: Some(branch.id.clone()),
        branch_name: Some(branch.name.clone()),
        branch_confidence: Some(branch.confidence),
        matched_at_unix_ms: now_millis(),
    };
    let branch_config = config
        .states
        .iter()
        .find(|item| item.id == state_config.id)
        .and_then(|item| item.branches.iter().find(|item| item.id == branch.id));
    let actions = branch_config
        .map(|item| item.actions.clone())
        .unwrap_or_default();
    let restore_cursor = branch_config
        .map(|item| item.restore_cursor)
        .unwrap_or(true);
    let cursor_origin = input::get_cursor_position().ok();
    {
        let state = app.state::<MacroDispatch>();
        let mut inner = state.lock();
        if inner.run_token != token {
            return;
        }
        inner.activity = MacroActivity::Executing;
        inner.last_match = Some(result.clone());
        inner.run_cursor_origin = if restore_cursor { cursor_origin } else { None };
        let snapshot = snapshot_from_runtime(&app, &inner);
        drop(inner);
        emit_state(&app, snapshot);
    }
    append_log(
        &app,
        format!(
            "命中状态“{}” {:.1}% → 分支“{}” {:.1}%，开始执行",
            state_config.name,
            state_config.confidence * 100.0,
            branch.name,
            branch.confidence * 100.0
        ),
    );
    let execution = execute_actions(&app, token, &actions);
    let restore_result = if restore_cursor {
        restore_cursor_for_run(&app, token, cursor_origin)
    } else {
        Ok(())
    };
    match execution.and(restore_result) {
        Ok(()) => finish_success(&app, token),
        Err(error) => finish_with_outcome(&app, token, result, format!("宏动作执行失败：{error}")),
    }
}

#[derive(Clone)]
struct ScoredState {
    id: String,
    name: String,
    confidence: f32,
    threshold: f32,
    match_mode: BuffMatchMode,
}

#[derive(Clone, Debug)]
struct ScoredBranch {
    id: String,
    name: String,
    confidence: f32,
    threshold: f32,
}

struct PreparedRecognition {
    target: BuffTarget,
    states: Vec<PreparedState>,
}

struct PreparedState {
    id: String,
    name: String,
    threshold: f32,
    match_mode: BuffMatchMode,
    template: PreparedTemplate,
    branches: Vec<PreparedBranch>,
}

struct PreparedBranch {
    id: String,
    name: String,
    template: PreparedTemplate,
}

struct PreparedTemplate {
    raw: TemplateData,
    scaled: TemplateData,
    scale: f32,
    match_mode: BuffMatchMode,
}

impl PreparedTemplate {
    fn for_scale(&self, scale: f32) -> Result<Cow<'_, TemplateData>, String> {
        if (scale - self.scale).abs() <= 0.01 {
            Ok(Cow::Borrowed(&self.scaled))
        } else {
            scale_template(&self.raw, scale, self.match_mode).map(Cow::Owned)
        }
    }
}

fn prepare_recognition(
    app: &AppHandle,
    config: &MacroDispatchConfig,
) -> Result<PreparedRecognition, MatchOutcome> {
    let directory = app
        .state::<MacroDispatch>()
        .lock()
        .storage_directory
        .clone();
    let target = buff_assistant::shared_target(app).ok_or(MatchOutcome::TargetUnavailable)?;
    let Some((window, _)) = windows::resolve_target(&target).unwrap_or(None) else {
        return Err(MatchOutcome::TargetUnavailable);
    };
    if !windows::is_window_ready(window) {
        return Err(MatchOutcome::TargetUnavailable);
    }
    let geometry = windows::client_geometry(window).map_err(|_| MatchOutcome::Error)?;
    let expected_scale = scale_from_dimensions(geometry.width, geometry.height, &target)
        .map_err(|_| MatchOutcome::Error)?;
    let mut states = Vec::new();
    for state in config
        .states
        .iter()
        .filter(|state| state.enabled && state.template.is_some())
    {
        let summary = state.template.as_ref().expect("filtered template");
        let raw =
            buff_storage::load_template(&directory, summary).map_err(|_| MatchOutcome::Error)?;
        let scaled = scale_template(&raw, expected_scale, state.match_mode)
            .map_err(|_| MatchOutcome::Error)?;
        let template = PreparedTemplate {
            raw,
            scaled,
            scale: expected_scale,
            match_mode: state.match_mode,
        };
        let mut branches = Vec::new();
        for branch in state
            .branches
            .iter()
            .filter(|branch| branch.enabled && branch.template.is_some())
        {
            let summary = branch.template.as_ref().expect("filtered template");
            let raw = buff_storage::load_template(&directory, summary)
                .map_err(|_| MatchOutcome::Error)?;
            let scaled = scale_template(&raw, expected_scale, state.match_mode)
                .map_err(|_| MatchOutcome::Error)?;
            branches.push(PreparedBranch {
                id: branch.id.clone(),
                name: branch.name.clone(),
                template: PreparedTemplate {
                    raw,
                    scaled,
                    scale: expected_scale,
                    match_mode: state.match_mode,
                },
            });
        }
        states.push(PreparedState {
            id: state.id.clone(),
            name: state.name.clone(),
            threshold: state.threshold,
            match_mode: state.match_mode,
            template,
            branches,
        });
    }
    Ok(PreparedRecognition { target, states })
}

fn resolve_match(
    app: &AppHandle,
    config: &MacroDispatchConfig,
    prepared: &PreparedRecognition,
    frame: &RecognitionFrame,
) -> Result<(ScoredState, ScoredBranch), MatchOutcome> {
    let region = config.search_region.ok_or(MatchOutcome::Error)?;
    let image = &frame.image;
    let gray = rgba_to_gray_with_buffer(image.width, image.height, &image.rgba, Vec::new())
        .map_err(|_| MatchOutcome::Error)?;
    let search = if frame.shared {
        gray
    } else {
        let (x, y, end_x, end_y) = region.pixel_bounds(gray.width(), gray.height());
        image::imageops::crop_imm(&gray, x, y, end_x - x, end_y - y).to_image()
    };
    let scale = scale_from_dimensions(frame.source_width, frame.source_height, &prepared.target)
        .map_err(|_| MatchOutcome::Error)?;
    let bright_search = prepared
        .states
        .iter()
        .any(|state| state.match_mode == BuffMatchMode::BrightText)
        .then(|| bright_text_feature(&search, bright_text_radius(scale)));
    let mut states = Vec::new();
    for state in &prepared.states {
        let template = state
            .template
            .for_scale(scale)
            .map_err(|_| MatchOutcome::Error)?;
        let state_search = match state.match_mode {
            BuffMatchMode::Pixel => &search,
            BuffMatchMode::BrightText => bright_search
                .as_ref()
                .expect("bright-text states create a shared feature image"),
        };
        states.push(ScoredState {
            id: state.id.clone(),
            name: state.name.clone(),
            confidence: match_template(state_search, template.as_ref()),
            threshold: state.threshold,
            match_mode: state.match_mode,
        });
    }
    let state_scores = states
        .iter()
        .map(|state| format!("{} {:.1}%", state.name, state.confidence * 100.0))
        .collect::<Vec<_>>()
        .join("，");
    append_log(app, format!("状态模板得分：{state_scores}"));
    let state = choose_candidate(states, config.settings.ambiguity_margin)?;
    let prepared_state = prepared
        .states
        .iter()
        .find(|candidate| candidate.id == state.id)
        .ok_or(MatchOutcome::Error)?;
    let mut branches = Vec::new();
    for branch in &prepared_state.branches {
        let template = branch
            .template
            .for_scale(scale)
            .map_err(|_| MatchOutcome::Error)?;
        let state_search = match state.match_mode {
            BuffMatchMode::Pixel => &search,
            BuffMatchMode::BrightText => bright_search
                .as_ref()
                .expect("bright-text states create a shared feature image"),
        };
        branches.push(ScoredBranch {
            id: branch.id.clone(),
            name: branch.name.clone(),
            confidence: match_template(state_search, template.as_ref()),
            threshold: prepared_state.threshold,
        });
    }
    let branch_scores = branches
        .iter()
        .map(|branch| format!("{} {:.1}%", branch.name, branch.confidence * 100.0))
        .collect::<Vec<_>>()
        .join("，");
    append_log(
        app,
        format!("状态“{}”的分支模板得分：{branch_scores}", state.name),
    );
    let branch =
        choose_candidate(branches, config.settings.ambiguity_margin).map_err(|outcome| {
            match outcome {
                MatchOutcome::StateMiss => MatchOutcome::BranchMiss,
                MatchOutcome::AmbiguousState => MatchOutcome::AmbiguousBranch,
                other => other,
            }
        })?;
    Ok((state, branch))
}

struct RecognitionFrame {
    image: CapturedImage,
    shared: bool,
    source_width: u32,
    source_height: u32,
}

fn capture_recognition_frame(
    app: &AppHandle,
    target: &BuffTarget,
    search_region: NormalizedRect,
    show_border: bool,
) -> Result<RecognitionFrame, String> {
    if let Some(request) = buff_assistant::request_shared_frame(app, search_region) {
        append_log(
            app,
            format!(
                "Buff 捕获运行中，正在请求共享识别帧（最长等待 {} ms）",
                SHARED_FRAME_WAIT_TIMEOUT.as_millis()
            ),
        );
        let started = Instant::now();
        match buff_assistant::wait_for_shared_frame(app, request, SHARED_FRAME_WAIT_TIMEOUT) {
            Some(frame) => {
                append_log(
                    app,
                    format!(
                        "已复用共享识别帧：区域 {}×{}，完整帧 {}×{}，等待 {} ms",
                        frame.image.width,
                        frame.image.height,
                        frame.source_width,
                        frame.source_height,
                        started.elapsed().as_millis()
                    ),
                );
                return Ok(RecognitionFrame {
                    image: frame.image,
                    shared: true,
                    source_width: frame.source_width,
                    source_height: frame.source_height,
                });
            }
            None if buff_assistant::runtime_capture_active(app) => {
                return Err(format!(
                    "等待共享识别帧超时（{} ms）；为避免双路捕获导致画面失真，未启动独立快照",
                    SHARED_FRAME_WAIT_TIMEOUT.as_millis()
                ));
            }
            None => {
                append_log(app, "共享捕获已停止，改用独立识别快照");
            }
        }
    } else {
        append_log(app, "Buff 捕获未运行，使用独立识别快照");
    }

    let Some((window, _candidate)) = windows::resolve_target(target).unwrap_or(None) else {
        return Err("共享游戏窗口已经关闭".into());
    };
    if !windows::is_window_ready(window) {
        return Err("游戏窗口已最小化或不可见".into());
    }
    let started = Instant::now();
    let image = capture_snapshot(window, show_border)?.value;
    append_log(
        app,
        format!(
            "独立识别快照完成：{}×{}，耗时 {} ms",
            image.width,
            image.height,
            started.elapsed().as_millis()
        ),
    );
    Ok(RecognitionFrame {
        source_width: image.width,
        source_height: image.height,
        image,
        shared: false,
    })
}

fn retryable_recognition_miss(outcome: MatchOutcome) -> bool {
    matches!(
        outcome,
        MatchOutcome::StateMiss
            | MatchOutcome::BranchMiss
            | MatchOutcome::AmbiguousState
            | MatchOutcome::AmbiguousBranch
    )
}

trait Scored {
    fn confidence(&self) -> f32;
    fn threshold(&self) -> f32;
}

impl Scored for ScoredState {
    fn confidence(&self) -> f32 {
        self.confidence
    }

    fn threshold(&self) -> f32 {
        self.threshold
    }
}

impl Scored for ScoredBranch {
    fn confidence(&self) -> f32 {
        self.confidence
    }

    fn threshold(&self) -> f32 {
        self.threshold
    }
}

fn choose_candidate<T: Scored + Clone>(
    mut items: Vec<T>,
    ambiguity_margin: f32,
) -> Result<T, MatchOutcome> {
    items.sort_by(|left, right| {
        right
            .confidence()
            .partial_cmp(&left.confidence())
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    let Some(best) = items.first() else {
        return Err(MatchOutcome::StateMiss);
    };
    if best.confidence() < best.threshold() {
        return Err(MatchOutcome::StateMiss);
    }
    if items
        .get(1)
        .is_some_and(|runner_up| best.confidence() - runner_up.confidence() < ambiguity_margin)
    {
        return Err(MatchOutcome::AmbiguousState);
    }
    Ok(best.clone())
}

fn restore_cursor_for_run(
    app: &AppHandle,
    token: u64,
    cursor_origin: Option<(i32, i32)>,
) -> Result<(), String> {
    let state = app.state::<MacroDispatch>();
    let mut inner = state.lock();
    if finalization_decision(inner.run_token, token) == RunFinalization::DeniedStale {
        return Ok(());
    }
    let result = cursor_origin
        .ok_or_else(|| "未记录触发前鼠标位置".to_string())
        .and_then(|(x, y)| input::move_cursor(x, y));
    inner.run_cursor_origin = None;
    result
}

fn execute_actions(app: &AppHandle, token: u64, actions: &[MacroAction]) -> Result<(), String> {
    for action in actions.iter().filter(|action| action.enabled) {
        if !run_is_active(app, token) {
            return Err("宏已停止".into());
        }
        match &action.action {
            MacroActionKind::Move { x, y } => {
                input::move_cursor(*x as i32, *y as i32)?;
            }
            MacroActionKind::Click {
                x,
                y,
                button,
                click_count,
            } => {
                input::click(*x as i32, *y as i32, *button, *click_count)?;
            }
            MacroActionKind::MouseButton { button } => {
                input::mouse_button(*button)?;
            }
            MacroActionKind::Key { key, modifiers } => {
                input::send_key(key, modifiers)?;
            }
            MacroActionKind::Wait { duration_ms } => {
                if !wait_for_token(app, token, Duration::from_millis(*duration_ms)) {
                    return Err("宏已停止".into());
                }
            }
        }
        if action.delay_after_ms > 0
            && !wait_for_token(app, token, Duration::from_millis(action.delay_after_ms))
        {
            return Err("宏已停止".into());
        }
    }
    Ok(())
}

fn capture_coordinate_async(app: AppHandle) {
    thread::spawn(move || {
        if let Err(error) = capture_coordinate(&app) {
            record_error(&app, app.state::<MacroDispatch>().inner(), &error);
        }
    });
}

fn capture_coordinate(app: &AppHandle) -> Result<(), String> {
    let (branch_id, directory) = {
        let state = app.state::<MacroDispatch>();
        let inner = state.lock();
        (
            inner
                .coordinate_capture_branch_id
                .clone()
                .ok_or_else(|| "当前未处于坐标采集模式".to_string())?,
            inner.storage_directory.clone(),
        )
    };
    let (cursor_x, cursor_y) = input::get_cursor_position()?;
    let state = app.state::<MacroDispatch>();
    let snapshot = {
        let mut inner = state.lock();
        if inner.coordinate_capture_branch_id.as_deref() != Some(branch_id.as_str()) {
            return Ok(());
        }
        let mut found = false;
        for state_config in &mut inner.config.states {
            if let Some(branch) = state_config
                .branches
                .iter_mut()
                .find(|branch| branch.id == branch_id)
            {
                if branch.actions.len() >= model::MAX_ACTIONS_PER_BRANCH {
                    return Err("分支动作数量已达到上限".into());
                }
                branch.actions.push(MacroAction {
                    id: create_id("action"),
                    enabled: true,
                    delay_after_ms: DEFAULT_ACTION_DELAY_MS,
                    action: MacroActionKind::Click {
                        x: f64::from(cursor_x),
                        y: f64::from(cursor_y),
                        button: default_mouse_button(),
                        click_count: 1,
                    },
                });
                found = true;
                break;
            }
        }
        if !found {
            clear_coordinate_capture_locked(app, &mut inner);
            return Err("坐标采集目标分支已不存在".into());
        }
        storage::save_config(&directory, &inner.config)?;
        push_log_locked(&mut inner, format!("采集屏幕坐标 ({cursor_x}, {cursor_y})"));
        snapshot_from_runtime(app, &inner)
    };
    emit_state(app, snapshot);
    Ok(())
}

fn finish_success(app: &AppHandle, token: u64) {
    let state = app.state::<MacroDispatch>();
    let snapshot = {
        let mut inner = state.lock();
        if finalization_decision(inner.run_token, token) == RunFinalization::DeniedStale {
            return;
        }
        inner.run_token = inner.run_token.wrapping_add(1);
        inner.run_cursor_origin = None;
        inner.activity = if inner.config.settings.enabled {
            MacroActivity::Ready
        } else {
            MacroActivity::Disabled
        };
        push_log_locked(&mut inner, "智能宏执行完成");
        snapshot_from_runtime(app, &inner)
    };
    emit_state(app, snapshot);
}

fn finish_with_outcome(app: &AppHandle, token: u64, result: MacroMatchResult, message: String) {
    let state = app.state::<MacroDispatch>();
    let snapshot = {
        let mut inner = state.lock();
        if finalization_decision(inner.run_token, token) == RunFinalization::DeniedStale {
            return;
        }
        input::release_safety();
        if let Some((x, y)) = inner.run_cursor_origin.take() {
            let _ = input::move_cursor(x, y);
        }
        inner.run_token = inner.run_token.wrapping_add(1);
        inner.activity = if inner.config.settings.enabled {
            MacroActivity::Ready
        } else {
            MacroActivity::Disabled
        };
        inner.last_match = Some(result.clone());
        inner.last_error = Some(message.clone());
        push_log_locked(&mut inner, message);
        snapshot_from_runtime(app, &inner)
    };
    let _ = app.emit(MATCH_EVENT, result);
    emit_state(app, snapshot);
}

fn finish_with_match(app: &AppHandle, token: u64, result: MacroMatchResult) {
    let message = match result.outcome {
        MatchOutcome::StateMiss => "未匹配到任何状态模板",
        MatchOutcome::BranchMiss => "状态已命中，但未匹配到分支模板",
        MatchOutcome::AmbiguousState => "多个状态模板得分接近，已拒绝执行",
        MatchOutcome::AmbiguousBranch => "多个分支模板得分接近，已拒绝执行",
        MatchOutcome::TargetUnavailable => "共享游戏窗口不可用",
        MatchOutcome::Matched => "智能宏匹配完成",
        MatchOutcome::Error => "智能宏识别失败",
    };
    finish_with_outcome(app, token, result, message.into());
}

fn stop_run_locked(inner: &mut RuntimeData) {
    if is_busy(inner.activity) {
        input::release_safety();
    }
    if let Some((x, y)) = inner.run_cursor_origin.take() {
        let _ = input::move_cursor(x, y);
    }
    inner.run_token = inner.run_token.wrapping_add(1);
    inner.activity = if inner.config.settings.enabled {
        MacroActivity::Ready
    } else {
        MacroActivity::Disabled
    };
}

fn wait_for_token(app: &AppHandle, token: u64, duration: Duration) -> bool {
    let started = Instant::now();
    while started.elapsed() < duration {
        if !run_is_active(app, token) {
            return false;
        }
        thread::sleep(Duration::from_millis(20).min(duration.saturating_sub(started.elapsed())));
    }
    run_is_active(app, token)
}

fn run_is_active(app: &AppHandle, token: u64) -> bool {
    let state = app.state::<MacroDispatch>();
    let inner = state.lock();
    inner.run_token == token && inner.config.settings.enabled
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum RunFinalization {
    Allowed,
    DeniedStale,
}

fn finalization_decision(current_token: u64, expected_token: u64) -> RunFinalization {
    if current_token == expected_token {
        RunFinalization::Allowed
    } else {
        RunFinalization::DeniedStale
    }
}

fn is_busy(activity: MacroActivity) -> bool {
    matches!(
        activity,
        MacroActivity::Capturing | MacroActivity::Matching | MacroActivity::Executing
    )
}

fn ensure_configuration_editable(state: &MacroDispatch) -> Result<(), String> {
    let inner = state.lock();
    if is_busy(inner.activity) || inner.config.settings.enabled {
        Err("请先暂停智能宏，再修改配置".into())
    } else {
        Ok(())
    }
}

fn create_template(
    app: &AppHandle,
    state: &MacroDispatch,
    directory: &std::path::Path,
    prefix: &str,
    search_region: NormalizedRect,
    crop: NormalizedRect,
    mask_data_url: Option<&str>,
) -> Result<(Option<BuffTarget>, Option<BuffTemplateSummary>), String> {
    let preview = {
        let existing = state
            .lock()
            .preview
            .as_ref()
            .map(|preview| (preview.png.clone(), preview.target.clone()));
        buff_assistant::shared_preview(app)
            .or(existing)
            .ok_or_else(|| "请先在共享捕获中完成游戏窗口预览".to_string())?
    };
    state.lock().preview = Some(StoredPreview {
        png: preview.0.clone(),
        target: preview.1.clone(),
    });
    let source = image::load_from_memory(&preview.0)
        .map_err(|error| format!("读取捕获预览失败：{error}"))?;
    let template = crop_template_from_preview(&source, search_region, crop)?;
    let width = template.width();
    let height = template.height();
    let mask = decode_mask(mask_data_url, width, height)?;
    let template_id = format!("{prefix}-{}", now_millis());
    let region = search_region.sanitized();
    let (region_x, region_y, region_end_x, region_end_y) =
        region.pixel_bounds(source.width(), source.height());
    let source_region = source.crop_imm(
        region_x,
        region_y,
        region_end_x - region_x,
        region_end_y - region_y,
    );
    let mut summary = buff_storage::save_template(
        directory,
        &template_id,
        &template,
        &mask,
        Some(&source_region),
    )?;
    summary.crop = Some(crop);
    Ok((Some(preview.1), Some(summary)))
}

fn crop_template_from_preview(
    preview: &DynamicImage,
    search_region: NormalizedRect,
    crop: NormalizedRect,
) -> Result<DynamicImage, String> {
    let (region_x, region_y, region_end_x, region_end_y) =
        search_region.pixel_bounds(preview.width(), preview.height());
    let region = preview.crop_imm(
        region_x,
        region_y,
        region_end_x - region_x,
        region_end_y - region_y,
    );
    let (x, y, end_x, end_y) = crop.pixel_bounds(region.width(), region.height());
    let width = end_x - x;
    let height = end_y - y;
    if width < 8 || height < 8 {
        return Err("模板区域过小，请重新框选".into());
    }
    Ok(region.crop_imm(x, y, width, height))
}

fn decode_mask(data_url: Option<&str>, width: u32, height: u32) -> Result<GrayImage, String> {
    let Some(data_url) = data_url else {
        return Ok(GrayImage::from_pixel(width, height, Luma([255])));
    };
    let encoded = data_url
        .split_once(',')
        .map(|(_, encoded)| encoded)
        .ok_or_else(|| "模板遮罩格式无效".to_string())?;
    let bytes = BASE64
        .decode(encoded)
        .map_err(|error| format!("解析模板遮罩失败：{error}"))?;
    let mask = image::load_from_memory(&bytes)
        .map_err(|error| format!("读取模板遮罩失败：{error}"))?
        .into_luma8();
    if mask.dimensions() == (width, height) {
        Ok(mask)
    } else {
        Ok(image::imageops::resize(
            &mask,
            width,
            height,
            image::imageops::FilterType::Nearest,
        ))
    }
}

fn save_existing_template_mask(
    directory: &std::path::Path,
    template: &BuffTemplateSummary,
    mask_data_url: &str,
) -> Result<(), String> {
    let mask = decode_mask(Some(mask_data_url), template.width, template.height)?;
    buff_storage::save_template_mask(directory, template, &mask)
}

fn scale_template(
    template: &TemplateData,
    scale: f32,
    match_mode: BuffMatchMode,
) -> Result<TemplateData, String> {
    match match_mode {
        BuffMatchMode::Pixel => Ok(template.scaled(scale)),
        BuffMatchMode::BrightText => template.bright_text_scaled(scale),
    }
}

fn scale_from_dimensions(width: u32, height: u32, target: &BuffTarget) -> Result<f32, String> {
    let width_scale = width as f32 / target.reference_width.max(1) as f32;
    let height_scale = height as f32 / target.reference_height.max(1) as f32;
    let difference = (width_scale - height_scale).abs() / width_scale.max(height_scale).max(0.001);
    if difference > 0.15 {
        Err("游戏窗口宽高比变化过大，请重新采集模板".into())
    } else {
        Ok((width_scale + height_scale) / 2.0)
    }
}

fn validate_against_buff_hotkey(
    app: &AppHandle,
    settings: &MacroDispatchSettings,
) -> Result<(), String> {
    let Some(monitor) = app
        .state::<buff_assistant::BuffAssistant>()
        .snapshot()
        .config
        .settings
        .monitor_hotkey
    else {
        return Ok(());
    };
    let monitor = normalize_accelerator(&monitor);
    let mut gestures = Vec::new();
    if let Some(trigger) = &settings.trigger_gesture {
        gestures.push(("触发手势", trigger));
    }
    if let Some(coordinate) = &settings.coordinate_gesture {
        gestures.push(("坐标采集手势", coordinate));
    }
    if let Some(toggle) = &settings.toggle_gesture {
        gestures.push(("启停热键", toggle));
    }
    for (label, gesture) in gestures {
        if let InputGesture::Key { key, modifiers } = gesture
            && key_accelerator(key, modifiers) == monitor
        {
            return Err(format!("{label}与 Buff 监控热键冲突：{monitor}"));
        }
    }
    Ok(())
}

fn key_accelerator(key: &str, modifiers: &[InputModifier]) -> String {
    modifiers
        .iter()
        .map(|modifier| modifier_label(*modifier))
        .chain(std::iter::once(key))
        .collect::<Vec<_>>()
        .join("+")
        .to_ascii_lowercase()
}

fn coordinate_accelerator(settings: &MacroDispatchSettings) -> Option<String> {
    let InputGesture::Key { key, modifiers } = settings.coordinate_gesture.as_ref()? else {
        return None;
    };
    Some(key_accelerator(key, modifiers))
}

fn normalize_accelerator(value: &str) -> String {
    value
        .replace("CommandOrControl", "Ctrl")
        .replace("Control", "Ctrl")
        .replace(' ', "")
        .to_ascii_lowercase()
}

fn snapshot_from_runtime(app: &AppHandle, inner: &RuntimeData) -> MacroDispatchStateSnapshot {
    let target = buff_assistant::shared_target(app);
    let target_ready = inner.config.is_ready(target.as_ref());
    MacroDispatchStateSnapshot {
        config: inner.config.clone(),
        activity: inner.activity,
        target,
        target_ready,
        coordinate_capture_branch_id: inner.coordinate_capture_branch_id.clone(),
        last_match: inner.last_match.clone(),
        last_error: inner.last_error.clone(),
        hotkey_errors: inner.hotkey_errors.clone(),
        logs: inner.logs.clone(),
    }
}

fn emit_state(app: &AppHandle, snapshot: MacroDispatchStateSnapshot) {
    crate::desktop::sync_macro_tray_state(app);
    let _ = app.emit(STATE_EVENT, snapshot);
}

pub(crate) fn append_system_log(app: &AppHandle, message: impl Into<String>) {
    let state = app.state::<MacroDispatch>();
    let snapshot = {
        let mut inner = state.lock();
        push_log_locked(&mut inner, message.into());
        snapshot_from_runtime(app, &inner)
    };
    // 直接发送状态，避免托盘更新失败时再次触发托盘同步。
    let _ = app.emit(STATE_EVENT, snapshot);
}

fn append_log(app: &AppHandle, message: impl Into<String>) {
    let state = app.state::<MacroDispatch>();
    let snapshot = {
        let mut inner = state.lock();
        push_log_locked(&mut inner, message.into());
        snapshot_from_runtime(app, &inner)
    };
    emit_state(app, snapshot);
}

fn push_log_locked(inner: &mut RuntimeData, message: impl Into<String>) {
    inner.logs.insert(0, message.into());
    inner.logs.truncate(150);
}

fn record_error(app: &AppHandle, state: &MacroDispatch, message: &str) {
    let snapshot = {
        let mut inner = state.lock();
        inner.last_error = Some(message.to_string());
        inner.activity = MacroActivity::Error;
        push_log_locked(&mut inner, message);
        snapshot_from_runtime(app, &inner)
    };
    emit_state(app, snapshot);
}

fn encode_png(image: &CapturedImage) -> Result<Vec<u8>, String> {
    let rgba = RgbaImage::from_raw(image.width, image.height, image.rgba.clone())
        .ok_or_else(|| "捕获画面像素格式无效".to_string())?;
    let mut bytes = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(rgba)
        .write_to(&mut bytes, image::ImageFormat::Png)
        .map_err(|error| format!("编码 PNG 失败：{error}"))?;
    Ok(bytes.into_inner())
}

fn png_bytes_data_url(png: &[u8]) -> String {
    format!("data:image/png;base64,{}", BASE64.encode(png))
}

fn create_id(prefix: &str) -> String {
    let sequence = ID_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}-{}-{sequence:x}", now_millis())
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(i64::MAX as u128) as i64
}

fn apply_feature_access(config: &mut MacroDispatchConfig, macro_unlocked: bool) -> bool {
    if macro_unlocked || !config.settings.enabled {
        return false;
    }

    config.settings.enabled = false;
    true
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    fn test_directory() -> PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock")
            .as_nanos();
        std::env::temp_dir().join(format!("macro-dispatch-mask-{nonce}"))
    }

    fn runtime_data() -> RuntimeData {
        RuntimeData {
            config: MacroDispatchConfig::default(),
            activity: MacroActivity::Disabled,
            storage_directory: test_directory(),
            preview: None,
            coordinate_capture_branch_id: None,
            registered_coordinate_accelerator: None,
            last_match: None,
            last_error: None,
            hotkey_errors: Vec::new(),
            logs: Vec::new(),
            run_token: 0,
            run_cursor_origin: None,
        }
    }

    #[test]
    fn stopping_an_idle_macro_does_not_request_synthetic_input_release() {
        assert!(!is_busy(MacroActivity::Disabled));
        assert!(!is_busy(MacroActivity::Ready));
        assert!(!is_busy(MacroActivity::Error));

        assert!(is_busy(MacroActivity::Capturing));
        assert!(is_busy(MacroActivity::Matching));
        assert!(is_busy(MacroActivity::Executing));
    }

    #[test]
    fn locking_and_unlocking_preserves_macro_configuration() {
        let mut config = MacroDispatchConfig::default();
        config.settings.enabled = true;
        config.search_region = Some(NormalizedRect {
            x: 0.1,
            y: 0.2,
            width: 0.3,
            height: 0.4,
        });
        config.states.push(MacroDispatchState {
            id: "state-1".into(),
            name: "状态一".into(),
            enabled: true,
            match_mode: BuffMatchMode::Pixel,
            threshold: 0.9,
            template: None,
            branches: vec![MacroDispatchBranch {
                id: "branch-1".into(),
                name: "分支一".into(),
                enabled: true,
                template: None,
                restore_cursor: true,
                actions: Vec::new(),
            }],
        });
        let search_region = config.search_region;
        let states = config.states.clone();

        assert!(apply_feature_access(&mut config, false));
        assert!(!config.settings.enabled);
        assert_eq!(config.search_region, search_region);
        assert_eq!(config.states, states);

        assert!(!apply_feature_access(&mut config, true));
        assert!(!config.settings.enabled);
        assert_eq!(config.search_region, search_region);
        assert_eq!(config.states, states);
    }

    #[test]
    fn clearing_coordinate_capture_drops_the_arm_and_registered_accelerator() {
        let mut inner = runtime_data();
        inner.coordinate_capture_branch_id = Some("branch-1".into());
        inner.registered_coordinate_accelerator = Some("ctrl+alt+q".into());

        let accelerator = clear_coordinate_capture_state_locked(&mut inner);

        assert_eq!(accelerator.as_deref(), Some("ctrl+alt+q"));
        assert!(inner.coordinate_capture_branch_id.is_none());
        assert!(inner.registered_coordinate_accelerator.is_none());
    }

    #[test]
    fn coordinate_unregister_failures_are_visible_in_status_and_logs() {
        let mut inner = runtime_data();
        record_coordinate_unregister_error_locked(
            &mut inner,
            "ctrl+alt+q",
            "shortcut is not registered",
        );

        assert_eq!(
            inner.hotkey_errors,
            vec!["注销坐标采集快捷键 ctrl+alt+q 失败：shortcut is not registered"]
        );
        assert_eq!(inner.logs, inner.hotkey_errors);
    }

    #[test]
    fn stale_run_tokens_are_denied_finalization_side_effects() {
        assert_eq!(finalization_decision(8, 7), RunFinalization::DeniedStale);
        assert_eq!(finalization_decision(8, 8), RunFinalization::Allowed);
    }

    #[test]
    fn candidate_selection_rejects_low_scores_and_close_ambiguity() {
        let result = choose_candidate(
            vec![
                ScoredBranch {
                    id: "a".into(),
                    name: "A".into(),
                    confidence: 0.8,
                    threshold: 0.9,
                },
                ScoredBranch {
                    id: "b".into(),
                    name: "B".into(),
                    confidence: 0.7,
                    threshold: 0.9,
                },
            ],
            0.05,
        );
        assert_eq!(result.unwrap_err(), MatchOutcome::StateMiss);

        let result = choose_candidate(
            vec![
                ScoredBranch {
                    id: "a".into(),
                    name: "A".into(),
                    confidence: 0.96,
                    threshold: 0.9,
                },
                ScoredBranch {
                    id: "b".into(),
                    name: "B".into(),
                    confidence: 0.94,
                    threshold: 0.9,
                },
            ],
            0.05,
        );
        assert_eq!(result.unwrap_err(), MatchOutcome::AmbiguousState);
    }

    #[test]
    fn default_coordinate_accelerator_matches_tauri_global_shortcut_parser() {
        let settings = MacroDispatchSettings::default();
        let accelerator = coordinate_accelerator(&settings).expect("keyboard coordinate gesture");
        let configured = accelerator
            .parse::<Shortcut>()
            .expect("parse normalized coordinate accelerator");
        let expected = "Ctrl+Alt+Q"
            .parse::<Shortcut>()
            .expect("parse displayed coordinate accelerator");

        assert_eq!(configured.id(), expected.id());
    }

    #[test]
    fn existing_template_mask_update_preserves_template_identity_and_assets() {
        let directory = test_directory();
        let image =
            DynamicImage::ImageRgba8(RgbaImage::from_pixel(8, 8, image::Rgba([48, 96, 144, 255])));
        let original_mask = GrayImage::from_pixel(8, 8, Luma([255]));
        let template = buff_storage::save_template(
            &directory,
            "branch-template",
            &image,
            &original_mask,
            None,
        )
        .expect("save original template");

        let mut updated_mask = GrayImage::new(8, 8);
        for (x, _, pixel) in updated_mask.enumerate_pixels_mut() {
            pixel[0] = if x < 4 { 0 } else { 255 };
        }
        let mut encoded = Cursor::new(Vec::new());
        updated_mask
            .write_to(&mut encoded, image::ImageFormat::Png)
            .expect("encode updated mask");
        let data_url = png_bytes_data_url(encoded.get_ref());

        save_existing_template_mask(&directory, &template, &data_url)
            .expect("update persisted mask");

        let loaded =
            buff_storage::load_template(&directory, &template).expect("reload template and mask");
        assert_eq!(template.id, "branch-template");
        assert_eq!(loaded.image.dimensions(), (8, 8));
        assert!(loaded.mask.pixels().any(|pixel| pixel[0] == 0));
        assert!(loaded.mask.pixels().any(|pixel| pixel[0] == 255));

        std::fs::remove_dir_all(directory).expect("remove test directory");
    }
}
