use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::macro_dispatch;

const FEATURE_ACCESS_FILE: &str = "feature-access.json";
const MACRO_UNLOCK_PHRASE: &str = "大米米牛逼";
const MACRO_LOCK_PHRASE: &str = "大米米弱爆";

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeatureAccessStatus {
    pub macro_unlocked: bool,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", default)]
struct PersistedFeatureAccess {
    macro_unlocked: bool,
}

pub struct FeatureAccess {
    inner: Mutex<PersistedFeatureAccess>,
    path: PathBuf,
}

impl FeatureAccess {
    pub fn load(app: &AppHandle) -> Result<Self, String> {
        let path = app
            .path()
            .app_data_dir()
            .map(|directory| directory.join(FEATURE_ACCESS_FILE))
            .map_err(|error| format!("无法确定功能访问配置目录：{error}"))?;
        Ok(Self {
            inner: Mutex::new(load_store(&path)),
            path,
        })
    }

    pub fn status(&self) -> FeatureAccessStatus {
        FeatureAccessStatus {
            macro_unlocked: self.lock().macro_unlocked,
        }
    }

    fn set_macro_unlocked(&self, macro_unlocked: bool) -> Result<(), String> {
        let mut inner = self.lock();
        if inner.macro_unlocked == macro_unlocked {
            return Ok(());
        }

        let next = PersistedFeatureAccess { macro_unlocked };
        save_store(&self.path, next)?;
        *inner = next;
        Ok(())
    }

    fn lock(&self) -> MutexGuard<'_, PersistedFeatureAccess> {
        self.inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

#[tauri::command]
pub fn get_feature_access_status(state: State<'_, FeatureAccess>) -> FeatureAccessStatus {
    state.status()
}

#[tauri::command]
pub fn submit_feedback(
    app: AppHandle,
    state: State<'_, FeatureAccess>,
    content: String,
) -> Result<FeatureAccessStatus, String> {
    if feedback_locks(&content) {
        macro_dispatch::set_enabled_internal(&app, false)?;
        state.set_macro_unlocked(false)?;
    } else if feedback_unlocks(&content) {
        state.set_macro_unlocked(true)?;
    }

    Ok(state.status())
}

pub(crate) fn ensure_macro_unlocked(app: &AppHandle) -> Result<(), String> {
    if app.state::<FeatureAccess>().status().macro_unlocked {
        Ok(())
    } else {
        Err("请先在“意见反馈”中输入解锁口令".into())
    }
}

fn feedback_unlocks(content: &str) -> bool {
    content.trim() == MACRO_UNLOCK_PHRASE
}

fn feedback_locks(content: &str) -> bool {
    content.trim() == MACRO_LOCK_PHRASE
}

fn load_store(path: &Path) -> PersistedFeatureAccess {
    if !path.exists() {
        return PersistedFeatureAccess::default();
    }

    fs::read_to_string(path)
        .ok()
        .and_then(|contents| serde_json::from_str(&contents).ok())
        .unwrap_or_default()
}

fn save_store(path: &Path, store: PersistedFeatureAccess) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("创建功能访问目录失败：{error}"))?;
    }
    let mut json = serde_json::to_string_pretty(&store)
        .map_err(|error| format!("序列化功能访问配置失败：{error}"))?;
    json.push('\n');
    fs::write(path, json).map_err(|error| format!("保存功能访问配置失败：{error}"))
}

#[cfg(test)]
mod tests {
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::*;

    fn test_file() -> PathBuf {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock")
            .as_nanos();
        std::env::temp_dir().join(format!("buff-feature-access-{nonce}.json"))
    }

    #[test]
    fn feedback_phrases_match_only_after_trimming_surrounding_whitespace() {
        assert!(feedback_unlocks(" 大米米牛逼\r\n"));
        assert!(feedback_locks("\t大米米弱爆  "));
        assert!(!feedback_unlocks("大米米牛"));
        assert!(!feedback_unlocks("大米米弱爆"));
        assert!(!feedback_locks("大米米牛逼"));
        assert!(!feedback_locks("普通反馈"));
    }

    #[test]
    fn access_defaults_to_locked_and_round_trips() {
        let path = test_file();
        assert!(!load_store(&path).macro_unlocked);

        save_store(
            &path,
            PersistedFeatureAccess {
                macro_unlocked: true,
            },
        )
        .expect("save access");

        assert!(load_store(&path).macro_unlocked);
        fs::remove_file(path).expect("remove access file");
    }

    #[test]
    fn invalid_access_file_falls_back_to_locked() {
        let path = test_file();
        fs::write(&path, "{ invalid json").expect("write invalid access file");

        assert!(!load_store(&path).macro_unlocked);
        fs::remove_file(path).expect("remove access file");
    }
}
