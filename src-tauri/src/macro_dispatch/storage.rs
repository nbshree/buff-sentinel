use std::{
    fs,
    path::{Path, PathBuf},
};

use tauri::{AppHandle, Manager};

use super::model::{CONFIG_SCHEMA_VERSION, MacroDispatchConfig};

const CONFIG_FILE: &str = "config-v1.json";
const TEMPLATES_DIRECTORY: &str = "templates";

pub fn storage_directory(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|directory| directory.join("macro-dispatch"))
        .map_err(|error| format!("无法确定智能宏配置目录：{error}"))
}

pub fn load_config(directory: &Path) -> (MacroDispatchConfig, Vec<String>) {
    let path = directory.join(CONFIG_FILE);
    let mut notices = Vec::new();
    let mut config = if path.exists() {
        fs::read_to_string(&path)
            .map_err(|error| error.to_string())
            .and_then(|contents| {
                serde_json::from_str::<MacroDispatchConfig>(&contents)
                    .map_err(|error| error.to_string())
            })
            .unwrap_or_else(|error| {
                notices.push(format!("智能宏配置读取失败，已使用默认配置：{error}"));
                MacroDispatchConfig::default()
            })
    } else {
        MacroDispatchConfig::default()
    };
    let loaded_schema_version = config.schema_version;
    config.migrate();
    if let Err(error) = config.sanitize() {
        notices.push(format!("智能宏配置无效，已使用默认配置：{error}"));
        config = MacroDispatchConfig::default();
    }
    cleanup_missing_templates(directory, &mut config, &mut notices);
    let needs_migration = loaded_schema_version != CONFIG_SCHEMA_VERSION || !path.exists();
    if needs_migration && let Err(error) = save_config(directory, &config) {
        notices.push(error);
    }
    (config, notices)
}

pub fn save_config(directory: &Path, config: &MacroDispatchConfig) -> Result<(), String> {
    fs::create_dir_all(directory).map_err(|error| format!("创建智能宏目录失败：{error}"))?;
    let mut json = serde_json::to_string_pretty(config)
        .map_err(|error| format!("序列化智能宏配置失败：{error}"))?;
    json.push('\n');
    fs::write(directory.join(CONFIG_FILE), json)
        .map_err(|error| format!("保存智能宏配置失败：{error}"))
}

pub fn reset_data(directory: &Path) -> Result<(), String> {
    save_config(directory, &MacroDispatchConfig::default())?;
    let templates = directory.join(TEMPLATES_DIRECTORY);
    if templates.exists() {
        fs::remove_dir_all(&templates).map_err(|error| format!("删除智能宏模板失败：{error}"))?;
    }
    Ok(())
}

fn cleanup_missing_templates(
    directory: &Path,
    config: &mut MacroDispatchConfig,
    notices: &mut Vec<String>,
) {
    for state in &mut config.states {
        if state
            .template
            .as_ref()
            .is_some_and(|template| !template_directory(directory, &template.id).exists())
        {
            notices.push(format!("状态“{}”的模板不存在，请重新采集", state.name));
            state.template = None;
            state.enabled = false;
        }
        for branch in &mut state.branches {
            if branch
                .template
                .as_ref()
                .is_some_and(|template| !template_directory(directory, &template.id).exists())
            {
                notices.push(format!(
                    "状态“{}”下分支“{}”的模板不存在，请重新采集",
                    state.name, branch.name
                ));
                branch.template = None;
                branch.enabled = false;
            }
        }
    }
    if !config.states.iter().any(|state| {
        state.enabled
            && state.template.is_some()
            && state
                .branches
                .iter()
                .any(|branch| branch.enabled && branch.template.is_some())
    }) {
        config.settings.enabled = false;
    }
}

fn template_directory(directory: &Path, id: &str) -> PathBuf {
    let safe_id = id
        .chars()
        .filter(|character| character.is_ascii_alphanumeric() || *character == '-')
        .collect::<String>();
    directory.join(TEMPLATES_DIRECTORY).join(safe_id)
}

#[cfg(test)]
mod tests {
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::*;

    fn test_directory() -> PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock")
            .as_nanos();
        std::env::temp_dir().join(format!("macro-dispatch-storage-{nonce}"))
    }

    #[test]
    fn config_round_trips_and_defaults_enabled_to_false() {
        let directory = test_directory();
        let config = MacroDispatchConfig::default();
        save_config(&directory, &config).expect("save config");
        let (loaded, notices) = load_config(&directory);
        assert!(notices.is_empty());
        assert_eq!(loaded, config);
        assert!(!loaded.settings.enabled);
        fs::remove_dir_all(directory).expect("remove test directory");
    }

    #[test]
    fn legacy_middle_trigger_migrates_to_right_and_gains_middle_pre_action() {
        use serde_json::json;

        let directory = test_directory();
        fs::create_dir_all(&directory).expect("create test directory");
        let mut legacy =
            serde_json::to_value(MacroDispatchConfig::default()).expect("serialize default config");
        legacy["schemaVersion"] = json!(1);
        legacy["settings"]["triggerGesture"] =
            json!({ "type": "mouse", "button": "middle", "modifiers": [] });
        legacy["settings"]
            .as_object_mut()
            .expect("settings object")
            .remove("preActionGesture");
        fs::write(
            directory.join(CONFIG_FILE),
            serde_json::to_string_pretty(&legacy).expect("serialize legacy config"),
        )
        .expect("write legacy config");

        let (loaded, notices) = load_config(&directory);

        assert!(notices.is_empty());
        assert_eq!(loaded.schema_version, CONFIG_SCHEMA_VERSION);
        assert_eq!(
            loaded.settings.trigger_gesture,
            Some(super::super::model::InputGesture::default())
        );
        assert_eq!(
            loaded.settings.pre_action_gesture,
            Some(super::super::model::InputGesture::pre_action_default())
        );
        fs::remove_dir_all(directory).expect("remove test directory");
    }
}
