use serde::{Deserialize, Serialize};

use crate::buff_assistant::model::{
    BuffMatchMode, BuffTarget, BuffTemplateSummary, NormalizedRect,
};

pub const CONFIG_SCHEMA_VERSION: u32 = 5;
pub const MAX_STATES: usize = 12;
pub const MAX_BRANCHES_PER_STATE: usize = 16;
pub const MAX_ACTIONS_PER_BRANCH: usize = 64;
pub const DEFAULT_TRIGGER_DELAY_MS: u64 = 500;
pub const DEFAULT_THRESHOLD: f32 = 0.84;
pub const DEFAULT_AMBIGUITY_MARGIN: f32 = 0.05;
pub const DEFAULT_ACTION_DELAY_MS: u64 = 200;

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum InputModifier {
    Control,
    Alt,
    Shift,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MouseButton {
    Left,
    Right,
    Middle,
    X1,
    X2,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum InputGesture {
    Mouse {
        button: MouseButton,
        #[serde(default)]
        modifiers: Vec<InputModifier>,
    },
    Key {
        key: String,
        #[serde(default)]
        modifiers: Vec<InputModifier>,
    },
}

impl Default for InputGesture {
    fn default() -> Self {
        Self::Mouse {
            button: MouseButton::Right,
            modifiers: Vec::new(),
        }
    }
}

impl InputGesture {
    pub fn pre_action_default() -> Self {
        Self::Mouse {
            button: MouseButton::Middle,
            modifiers: Vec::new(),
        }
    }

    pub fn coordinate_default() -> Self {
        Self::Key {
            key: "Q".into(),
            modifiers: vec![InputModifier::Control, InputModifier::Alt],
        }
    }

    pub fn sanitize(&mut self) -> Result<(), String> {
        self.sanitize_with_bare_key_policy(false)
    }

    fn sanitize_with_bare_key_policy(
        &mut self,
        allow_bare_letter_or_digit: bool,
    ) -> Result<(), String> {
        match self {
            Self::Mouse { button, modifiers } => {
                *modifiers = sanitize_modifiers(modifiers);
                if *button == MouseButton::Left && modifiers.is_empty() {
                    return Err("鼠标左键必须搭配 Ctrl、Alt 或 Shift".into());
                }
            }
            Self::Key { key, modifiers } => {
                *key = normalize_key(key);
                *modifiers = sanitize_modifiers(modifiers);
                if virtual_key_code(key).is_none() {
                    return Err(format!("不支持的触发按键：{key}"));
                }
                if !allow_bare_letter_or_digit && is_letter_or_digit(key) && modifiers.is_empty() {
                    return Err("字母或数字热键至少需要一个修饰键".into());
                }
            }
        }
        Ok(())
    }

    pub fn conflict_key(&self) -> String {
        let mut modifiers = gesture_modifiers(self);
        modifiers.sort_by_key(|modifier| modifier_label(*modifier));
        let primary = match self {
            Self::Mouse { button, .. } => format!("Mouse:{button:?}"),
            Self::Key { key, .. } => format!("Key:{key}"),
        };
        modifiers
            .into_iter()
            .map(|modifier| modifier_label(modifier).to_string())
            .chain(std::iter::once(primary))
            .collect::<Vec<_>>()
            .join("+")
            .to_ascii_lowercase()
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MacroActivity {
    Disabled,
    Ready,
    Capturing,
    Matching,
    Executing,
    Error,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MatchOutcome {
    Matched,
    StateMiss,
    BranchMiss,
    AmbiguousState,
    AmbiguousBranch,
    TargetUnavailable,
    Error,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacroDispatchSettings {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_trigger_gesture")]
    pub trigger_gesture: Option<InputGesture>,
    #[serde(default = "default_pre_action_gesture")]
    pub pre_action_gesture: Option<InputGesture>,
    #[serde(default = "default_trigger_delay_ms")]
    pub trigger_delay_ms: u64,
    #[serde(default = "default_threshold")]
    pub threshold: f32,
    #[serde(default = "default_ambiguity_margin")]
    pub ambiguity_margin: f32,
    #[serde(default = "default_coordinate_gesture")]
    pub coordinate_gesture: Option<InputGesture>,
    #[serde(default)]
    pub toggle_gesture: Option<InputGesture>,
    #[serde(default = "enabled_by_default")]
    pub restore_cursor_default: bool,
}

impl Default for MacroDispatchSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            trigger_gesture: Some(InputGesture::default()),
            pre_action_gesture: Some(InputGesture::pre_action_default()),
            trigger_delay_ms: DEFAULT_TRIGGER_DELAY_MS,
            threshold: DEFAULT_THRESHOLD,
            ambiguity_margin: DEFAULT_AMBIGUITY_MARGIN,
            coordinate_gesture: Some(InputGesture::coordinate_default()),
            toggle_gesture: None,
            restore_cursor_default: true,
        }
    }
}

impl MacroDispatchSettings {
    pub fn sanitize(&mut self) -> Result<(), String> {
        for gesture in [&mut self.trigger_gesture, &mut self.pre_action_gesture]
            .into_iter()
            .flatten()
        {
            gesture.sanitize_with_bare_key_policy(true)?;
        }
        for gesture in [&mut self.coordinate_gesture, &mut self.toggle_gesture]
            .into_iter()
            .flatten()
        {
            gesture.sanitize()?;
        }
        self.trigger_delay_ms = self.trigger_delay_ms.clamp(0, 5_000);
        self.threshold = if self.threshold.is_finite() {
            self.threshold.clamp(0.50, 0.99)
        } else {
            DEFAULT_THRESHOLD
        };
        self.ambiguity_margin = if self.ambiguity_margin.is_finite() {
            self.ambiguity_margin.clamp(0.0, 0.25)
        } else {
            DEFAULT_AMBIGUITY_MARGIN
        };
        let gestures = [
            ("触发手势", self.trigger_gesture.as_ref()),
            ("坐标采集手势", self.coordinate_gesture.as_ref()),
            ("启停热键", self.toggle_gesture.as_ref()),
        ]
        .into_iter()
        .filter_map(|(name, gesture)| gesture.map(|gesture| (name, gesture)))
        .collect::<Vec<_>>();
        for (index, (left_name, left)) in gestures.iter().enumerate() {
            for (right_name, right) in gestures.iter().skip(index + 1) {
                if left.conflict_key() == right.conflict_key() {
                    return Err(format!("{left_name}与{right_name}不能相同"));
                }
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacroAction {
    pub id: String,
    #[serde(default = "enabled_by_default")]
    pub enabled: bool,
    #[serde(default = "default_action_delay_ms")]
    pub delay_after_ms: u64,
    pub action: MacroActionKind,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum MacroActionKind {
    Move {
        x: f64,
        y: f64,
    },
    Click {
        x: f64,
        y: f64,
        #[serde(default = "default_mouse_button")]
        button: MouseButton,
        #[serde(default = "default_click_count")]
        click_count: u8,
    },
    MouseButton {
        #[serde(default = "default_mouse_button")]
        button: MouseButton,
    },
    Key {
        key: String,
        #[serde(default)]
        modifiers: Vec<InputModifier>,
    },
    Wait {
        duration_ms: u64,
    },
}

impl MacroAction {
    pub fn sanitize(&mut self) -> Result<(), String> {
        self.id = sanitize_id(&self.id);
        if self.id.is_empty() {
            return Err("动作标识无效".into());
        }
        self.delay_after_ms = self.delay_after_ms.clamp(0, 10_000);
        match &mut self.action {
            MacroActionKind::Move { x, y } => {
                *x = sanitize_screen_coordinate(*x);
                *y = sanitize_screen_coordinate(*y);
            }
            MacroActionKind::Click {
                x, y, click_count, ..
            } => {
                *x = sanitize_screen_coordinate(*x);
                *y = sanitize_screen_coordinate(*y);
                *click_count = (*click_count).clamp(1, 2);
            }
            MacroActionKind::MouseButton { .. } => {}
            MacroActionKind::Key { key, modifiers } => {
                *key = normalize_key(key);
                *modifiers = sanitize_modifiers(modifiers);
                if virtual_key_code(key).is_none() {
                    return Err(format!("宏动作包含不支持的按键：{key}"));
                }
            }
            MacroActionKind::Wait { duration_ms } => {
                *duration_ms = (*duration_ms).clamp(1, 60_000);
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacroDispatchBranch {
    pub id: String,
    pub name: String,
    #[serde(default = "enabled_by_default")]
    pub enabled: bool,
    pub template: Option<BuffTemplateSummary>,
    #[serde(default = "enabled_by_default")]
    pub restore_cursor: bool,
    #[serde(default)]
    pub actions: Vec<MacroAction>,
}

impl MacroDispatchBranch {
    pub fn sanitize(&mut self) -> Result<(), String> {
        self.id = sanitize_id(&self.id);
        self.name = self.name.trim().chars().take(30).collect();
        if self.id.is_empty() || self.name.is_empty() {
            return Err("分支名称不能为空".into());
        }
        self.actions.truncate(MAX_ACTIONS_PER_BRANCH);
        for action in &mut self.actions {
            action.sanitize()?;
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacroDispatchState {
    pub id: String,
    pub name: String,
    #[serde(default = "enabled_by_default")]
    pub enabled: bool,
    #[serde(default)]
    pub match_mode: BuffMatchMode,
    #[serde(default = "default_threshold")]
    pub threshold: f32,
    pub template: Option<BuffTemplateSummary>,
    #[serde(default)]
    pub branches: Vec<MacroDispatchBranch>,
}

impl MacroDispatchState {
    pub fn sanitize(&mut self) -> Result<(), String> {
        self.id = sanitize_id(&self.id);
        self.name = self.name.trim().chars().take(30).collect();
        if self.id.is_empty() || self.name.is_empty() {
            return Err("状态名称不能为空".into());
        }
        self.threshold = if self.threshold.is_finite() {
            self.threshold.clamp(0.50, 0.99)
        } else {
            DEFAULT_THRESHOLD
        };
        self.branches.truncate(MAX_BRANCHES_PER_STATE);
        for branch in &mut self.branches {
            branch.sanitize()?;
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacroTargetFingerprint {
    pub process_name: String,
    pub class_name: String,
}

impl From<&BuffTarget> for MacroTargetFingerprint {
    fn from(target: &BuffTarget) -> Self {
        Self {
            process_name: target.process_name.clone(),
            class_name: target.class_name.clone(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacroDispatchConfig {
    pub schema_version: u32,
    pub settings: MacroDispatchSettings,
    pub search_region: Option<NormalizedRect>,
    pub target_fingerprint: Option<MacroTargetFingerprint>,
    #[serde(default)]
    pub states: Vec<MacroDispatchState>,
}

impl Default for MacroDispatchConfig {
    fn default() -> Self {
        Self {
            schema_version: CONFIG_SCHEMA_VERSION,
            settings: MacroDispatchSettings::default(),
            search_region: None,
            target_fingerprint: None,
            states: Vec::new(),
        }
    }
}

impl MacroDispatchConfig {
    pub fn migrate(&mut self) {
        if self.schema_version < 2
            && self.settings.trigger_gesture.as_ref() == Some(&InputGesture::pre_action_default())
        {
            self.settings.trigger_gesture = Some(InputGesture::default());
        }
        if self.schema_version < 3 {
            self.settings.enabled = false;
            for state in &mut self.states {
                for branch in &mut state.branches {
                    branch.actions.retain(|action| {
                        !matches!(
                            action.action,
                            MacroActionKind::Move { .. } | MacroActionKind::Click { .. }
                        )
                    });
                }
            }
        }
        if self.schema_version < 4 {
            self.settings.toggle_gesture = None;
        }
        self.schema_version = CONFIG_SCHEMA_VERSION;
    }

    pub fn sanitize(&mut self) -> Result<(), String> {
        self.schema_version = CONFIG_SCHEMA_VERSION;
        self.settings.sanitize()?;
        self.search_region = self.search_region.map(NormalizedRect::sanitized);
        self.states.truncate(MAX_STATES);
        for state in &mut self.states {
            state.sanitize()?;
        }
        self.validate_names()?;
        if self.states.is_empty() {
            self.settings.enabled = false;
        }
        Ok(())
    }

    pub fn validate_names(&self) -> Result<(), String> {
        for (index, state) in self.states.iter().enumerate() {
            if self.states[..index]
                .iter()
                .any(|other| other.name.eq_ignore_ascii_case(&state.name))
            {
                return Err(format!("状态名称不能重复：{}", state.name));
            }
            for (branch_index, branch) in state.branches.iter().enumerate() {
                if state.branches[..branch_index]
                    .iter()
                    .any(|other| other.name.eq_ignore_ascii_case(&branch.name))
                {
                    return Err(format!(
                        "状态“{}”下的分支名称不能重复：{}",
                        state.name, branch.name
                    ));
                }
            }
        }
        Ok(())
    }

    pub fn is_ready(&self, target: Option<&BuffTarget>) -> bool {
        let Some(target) = target else {
            return false;
        };
        if self.search_region.is_none() {
            return false;
        }
        self.target_fingerprint.as_ref() == Some(&MacroTargetFingerprint::from(target))
            && self.states.iter().any(|state| {
                state.enabled
                    && state.template.is_some()
                    && state.branches.iter().any(|branch| {
                        branch.enabled
                            && branch.template.is_some()
                            && branch.actions.iter().any(|action| action.enabled)
                    })
            })
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacroMatchResult {
    pub outcome: MatchOutcome,
    pub state_id: Option<String>,
    pub state_name: Option<String>,
    pub state_confidence: Option<f32>,
    pub branch_id: Option<String>,
    pub branch_name: Option<String>,
    pub branch_confidence: Option<f32>,
    pub matched_at_unix_ms: i64,
}

impl MacroMatchResult {
    pub fn outcome(outcome: MatchOutcome) -> Self {
        Self {
            outcome,
            state_id: None,
            state_name: None,
            state_confidence: None,
            branch_id: None,
            branch_name: None,
            branch_confidence: None,
            matched_at_unix_ms: crate::macro_dispatch::now_millis(),
        }
    }
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MacroDispatchStateSnapshot {
    pub config: MacroDispatchConfig,
    pub activity: MacroActivity,
    pub target: Option<BuffTarget>,
    pub target_ready: bool,
    pub coordinate_capture_branch_id: Option<String>,
    pub last_match: Option<MacroMatchResult>,
    pub last_error: Option<String>,
    pub hotkey_errors: Vec<String>,
    pub logs: Vec<String>,
}

pub fn default_trigger_delay_ms() -> u64 {
    DEFAULT_TRIGGER_DELAY_MS
}

pub fn default_trigger_gesture() -> Option<InputGesture> {
    Some(InputGesture::default())
}

pub fn default_pre_action_gesture() -> Option<InputGesture> {
    Some(InputGesture::pre_action_default())
}

pub fn default_threshold() -> f32 {
    DEFAULT_THRESHOLD
}

pub fn default_ambiguity_margin() -> f32 {
    DEFAULT_AMBIGUITY_MARGIN
}

pub fn default_action_delay_ms() -> u64 {
    DEFAULT_ACTION_DELAY_MS
}

pub fn default_coordinate_gesture() -> Option<InputGesture> {
    Some(InputGesture::coordinate_default())
}

pub fn default_mouse_button() -> MouseButton {
    MouseButton::Left
}

const fn default_click_count() -> u8 {
    1
}

const fn enabled_by_default() -> bool {
    true
}

pub fn sanitize_modifiers(modifiers: &[InputModifier]) -> Vec<InputModifier> {
    [
        InputModifier::Control,
        InputModifier::Alt,
        InputModifier::Shift,
    ]
    .into_iter()
    .filter(|modifier| modifiers.contains(modifier))
    .collect()
}

pub fn modifier_label(modifier: InputModifier) -> &'static str {
    match modifier {
        InputModifier::Control => "Ctrl",
        InputModifier::Alt => "Alt",
        InputModifier::Shift => "Shift",
    }
}

fn gesture_modifiers(gesture: &InputGesture) -> Vec<InputModifier> {
    match gesture {
        InputGesture::Mouse { modifiers, .. } | InputGesture::Key { modifiers, .. } => {
            modifiers.clone()
        }
    }
}

pub fn normalize_key(value: &str) -> String {
    let value = value.trim();
    if value.eq_ignore_ascii_case("escape") {
        return "Esc".into();
    }
    if value == " " || value.eq_ignore_ascii_case("space") {
        return "Space".into();
    }
    if value.len() == 1 {
        return value.to_uppercase();
    }
    value.to_string()
}

pub fn virtual_key_code(key: &str) -> Option<u16> {
    let bytes = key.as_bytes();
    if bytes.len() == 1 && (bytes[0].is_ascii_uppercase() || bytes[0].is_ascii_digit()) {
        return Some(u16::from(bytes[0]));
    }
    match key {
        "Backspace" => Some(0x08),
        "Tab" => Some(0x09),
        "Enter" => Some(0x0d),
        "Esc" => Some(0x1b),
        "Space" => Some(0x20),
        "PageUp" => Some(0x21),
        "PageDown" => Some(0x22),
        "End" => Some(0x23),
        "Home" => Some(0x24),
        "ArrowLeft" => Some(0x25),
        "ArrowUp" => Some(0x26),
        "ArrowRight" => Some(0x27),
        "ArrowDown" => Some(0x28),
        "Insert" => Some(0x2d),
        "Delete" => Some(0x2e),
        _ => key
            .strip_prefix('F')
            .and_then(|value| value.parse::<u16>().ok())
            .filter(|value| (1..=24).contains(value))
            .map(|value| 0x70 + value - 1),
    }
}

fn is_letter_or_digit(key: &str) -> bool {
    key.len() == 1
        && key
            .chars()
            .next()
            .is_some_and(|character| character.is_ascii_alphanumeric())
}

fn sanitize_id(value: &str) -> String {
    value
        .chars()
        .filter(|character| character.is_ascii_alphanumeric() || *character == '-')
        .collect()
}

fn sanitize_screen_coordinate(value: f64) -> f64 {
    if value.is_finite() {
        value.round().clamp(-100_000.0, 100_000.0)
    } else {
        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_split_trigger_and_pre_action_gestures() {
        let config = MacroDispatchConfig::default();
        assert_eq!(config.schema_version, CONFIG_SCHEMA_VERSION);
        assert_eq!(
            config.settings.trigger_gesture,
            Some(InputGesture::Mouse {
                button: MouseButton::Right,
                modifiers: Vec::new(),
            })
        );
        assert_eq!(
            config.settings.pre_action_gesture,
            Some(InputGesture::Mouse {
                button: MouseButton::Middle,
                modifiers: Vec::new(),
            })
        );
        assert!((config.settings.threshold - 0.84).abs() < f32::EPSILON);
        assert!(config.settings.toggle_gesture.is_none());
    }

    #[test]
    fn schema_one_migrates_plain_middle_trigger_to_right_with_middle_pre_action() {
        let mut config = MacroDispatchConfig {
            schema_version: 1,
            ..MacroDispatchConfig::default()
        };
        config.settings.trigger_gesture = Some(InputGesture::pre_action_default());

        config.migrate();

        assert_eq!(config.schema_version, CONFIG_SCHEMA_VERSION);
        assert_eq!(
            config.settings.trigger_gesture,
            Some(InputGesture::Mouse {
                button: MouseButton::Right,
                modifiers: Vec::new(),
            })
        );
        assert_eq!(
            config.settings.pre_action_gesture,
            Some(InputGesture::pre_action_default())
        );
    }

    #[test]
    fn schema_two_migration_drops_old_percentage_coordinate_actions() {
        let mut config = MacroDispatchConfig {
            schema_version: 2,
            ..MacroDispatchConfig::default()
        };
        config.states.push(MacroDispatchState {
            id: "state-1".into(),
            name: "状态一".into(),
            enabled: false,
            match_mode: BuffMatchMode::Pixel,
            threshold: DEFAULT_THRESHOLD,
            template: None,
            branches: vec![MacroDispatchBranch {
                id: "branch-1".into(),
                name: "分支一".into(),
                enabled: false,
                template: None,
                restore_cursor: true,
                actions: vec![
                    MacroAction {
                        id: "old-click".into(),
                        enabled: true,
                        delay_after_ms: 0,
                        action: MacroActionKind::Click {
                            x: 0.5,
                            y: 0.5,
                            button: MouseButton::Left,
                            click_count: 1,
                        },
                    },
                    MacroAction {
                        id: "old-move".into(),
                        enabled: true,
                        delay_after_ms: 0,
                        action: MacroActionKind::Move { x: 0.5, y: 0.5 },
                    },
                    MacroAction {
                        id: "keep-key".into(),
                        enabled: true,
                        delay_after_ms: 0,
                        action: MacroActionKind::Key {
                            key: "Esc".into(),
                            modifiers: Vec::new(),
                        },
                    },
                ],
            }],
        });

        config.migrate();

        assert_eq!(config.schema_version, CONFIG_SCHEMA_VERSION);
        assert_eq!(
            config.states[0].branches[0]
                .actions
                .iter()
                .map(|action| action.id.as_str())
                .collect::<Vec<_>>(),
            vec!["keep-key"]
        );
    }

    #[test]
    fn rejects_unsafe_or_duplicate_gestures() {
        let mut settings = MacroDispatchSettings {
            trigger_gesture: Some(InputGesture::Mouse {
                button: MouseButton::Left,
                modifiers: Vec::new(),
            }),
            ..MacroDispatchSettings::default()
        };
        assert!(settings.sanitize().is_err());

        settings.trigger_gesture = Some(InputGesture::coordinate_default());
        assert!(settings.sanitize().is_err());

        settings.coordinate_gesture = Some(InputGesture::Key {
            key: "Q".into(),
            modifiers: vec![InputModifier::Shift],
        });
        assert!(settings.sanitize().is_ok());

        settings.toggle_gesture = settings.trigger_gesture.clone();
        assert!(settings.sanitize().is_err());

        settings.trigger_gesture = None;
        settings.pre_action_gesture = None;
        settings.coordinate_gesture = None;
        settings.toggle_gesture = None;
        assert!(settings.sanitize().is_ok());
    }

    #[test]
    fn trigger_and_pre_action_accept_bare_letter_or_digit_keys() {
        let mut settings = MacroDispatchSettings {
            trigger_gesture: Some(InputGesture::Key {
                key: "y".into(),
                modifiers: Vec::new(),
            }),
            pre_action_gesture: Some(InputGesture::Key {
                key: "4".into(),
                modifiers: Vec::new(),
            }),
            ..MacroDispatchSettings::default()
        };

        settings
            .sanitize()
            .expect("bare trigger and pre-action keys");

        assert_eq!(
            settings.trigger_gesture,
            Some(InputGesture::Key {
                key: "Y".into(),
                modifiers: Vec::new(),
            })
        );
        assert_eq!(
            settings.pre_action_gesture,
            Some(InputGesture::Key {
                key: "4".into(),
                modifiers: Vec::new(),
            })
        );
    }

    #[test]
    fn safety_hotkeys_still_reject_bare_letter_or_digit_keys() {
        let mut settings = MacroDispatchSettings {
            coordinate_gesture: Some(InputGesture::Key {
                key: "Y".into(),
                modifiers: Vec::new(),
            }),
            ..MacroDispatchSettings::default()
        };
        assert!(settings.sanitize().is_err());

        settings.coordinate_gesture = None;
        settings.toggle_gesture = Some(InputGesture::Key {
            key: "4".into(),
            modifiers: Vec::new(),
        });
        assert!(settings.sanitize().is_err());
    }

    #[test]
    fn screen_coordinates_are_rounded_without_window_percentage_clamping() {
        let mut action = MacroAction {
            id: "screen-click".into(),
            enabled: true,
            delay_after_ms: 0,
            action: MacroActionKind::Click {
                x: 1580.4,
                y: -24.6,
                button: MouseButton::Left,
                click_count: 1,
            },
        };

        action.sanitize().expect("sanitize screen click");

        match action.action {
            MacroActionKind::Click { x, y, .. } => {
                assert_eq!(x, 1580.0);
                assert_eq!(y, -25.0);
            }
            _ => panic!("expected click action"),
        }
    }

    #[test]
    fn config_requires_a_complete_state_and_branch() {
        let target = BuffTarget {
            process_name: "game.exe".into(),
            window_title: "Game".into(),
            class_name: "GameWindow".into(),
            reference_width: 1920,
            reference_height: 1080,
        };
        let mut config = MacroDispatchConfig {
            search_region: Some(NormalizedRect {
                x: 0.1,
                y: 0.1,
                width: 0.8,
                height: 0.8,
            }),
            target_fingerprint: Some((&target).into()),
            ..MacroDispatchConfig::default()
        };
        assert!(!config.is_ready(Some(&target)));
        config.states.push(MacroDispatchState {
            id: "state-1".into(),
            name: "状态一".into(),
            enabled: true,
            match_mode: BuffMatchMode::Pixel,
            threshold: DEFAULT_THRESHOLD,
            template: Some(BuffTemplateSummary {
                id: "state-template".into(),
                width: 32,
                height: 32,
                crop: None,
            }),
            branches: vec![MacroDispatchBranch {
                id: "branch-1".into(),
                name: "分支一".into(),
                enabled: true,
                template: Some(BuffTemplateSummary {
                    id: "branch-template".into(),
                    width: 32,
                    height: 32,
                    crop: None,
                }),
                restore_cursor: true,
                actions: vec![MacroAction {
                    id: "action-1".into(),
                    enabled: true,
                    delay_after_ms: DEFAULT_ACTION_DELAY_MS,
                    action: MacroActionKind::Wait { duration_ms: 100 },
                }],
            }],
        });
        assert!(config.is_ready(Some(&target)));
    }

    #[test]
    fn state_recognition_settings_are_sanitized() {
        let mut state = MacroDispatchState {
            id: "state-1".into(),
            name: "文字状态".into(),
            enabled: true,
            match_mode: BuffMatchMode::BrightText,
            threshold: 1.5,
            template: None,
            branches: Vec::new(),
        };
        state.sanitize().expect("state should sanitize");
        assert_eq!(state.match_mode, BuffMatchMode::BrightText);
        assert!((state.threshold - 0.99).abs() < f32::EPSILON);
    }
}
