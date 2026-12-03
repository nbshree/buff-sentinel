use std::{
    fs,
    path::{Path, PathBuf},
};

use image::{DynamicImage, GrayImage};
use serde::Deserialize;
use tauri::{AppHandle, Manager};

use super::{
    audio,
    detector::TemplateData,
    model::{
        BuffAssistantConfig, BuffCustomSoundAsset, BuffSoundCue, BuffSoundSource,
        BuffSoundTemplateSummary, BuffTemplateSummary, CONFIG_SCHEMA_VERSION,
        LegacyBuffAssistantConfig,
    },
};

const CONFIG_FILE: &str = "config-v1.json";
const TEMPLATES_DIRECTORY: &str = "templates";
const SOUND_ASSETS_DIRECTORY: &str = "sound-assets";
const LEGACY_MASK_CREDENTIALS_FILE: &str = "ai-mask-credentials.json";
const MAX_SOUND_FILE_BYTES: u64 = 10 * 1024 * 1024;
const MULTI_LISTENER_SCHEMA_VERSION: u32 = 10;
const SUPPORTED_AUDIO_EXTENSIONS: [&str; 2] = ["wav", "mp3"];

#[derive(Clone)]
pub struct SoundTemplate {
    pub summary: BuffSoundTemplateSummary,
    directory: PathBuf,
    files: SoundTemplateFiles,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SoundTemplateFiles {
    triggered: String,
    prewarn_three: String,
    prewarn_two: String,
    prewarn_one: String,
    #[serde(default)]
    prompt_appeared: Option<String>,
    #[serde(default)]
    prompt_finished: Option<String>,
}

#[derive(Deserialize)]
struct SoundTemplateManifest {
    id: String,
    name: String,
    files: SoundTemplateFiles,
}

pub fn storage_directory(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|directory| directory.join("buff-assistant"))
        .map_err(|error| format!("无法确定 Buff 助手配置目录：{error}"))
}

pub fn sound_templates_directory(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .resource_dir()
        .map(|directory| directory.join("buff-sounds"))
        .map_err(|error| format!("无法确定提示音模板目录：{error}"))
}

pub fn load_config(directory: &Path) -> (BuffAssistantConfig, Vec<String>) {
    let mut notices = Vec::new();
    let path = directory.join(CONFIG_FILE);
    let mut config = if path.exists() {
        fs::read_to_string(&path)
            .map_err(|error| error.to_string())
            .and_then(|contents| {
                let value = serde_json::from_str::<serde_json::Value>(&contents)
                    .map_err(|error| error.to_string())?;
                let version = value
                    .get("schemaVersion")
                    .and_then(serde_json::Value::as_u64)
                    .unwrap_or(1) as u32;
                if version < MULTI_LISTENER_SCHEMA_VERSION {
                    serde_json::from_value::<LegacyBuffAssistantConfig>(value)
                        .map(LegacyBuffAssistantConfig::migrate)
                        .map_err(|error| error.to_string())
                } else {
                    serde_json::from_value::<BuffAssistantConfig>(value)
                        .map_err(|error| error.to_string())
                }
            })
            .unwrap_or_else(|error| {
                notices.push(format!("Buff 助手配置读取失败，已使用默认配置：{error}"));
                BuffAssistantConfig::default()
            })
    } else {
        BuffAssistantConfig::default()
    };
    config.sanitize();
    for listener in &mut config.listeners {
        if listener
            .template
            .as_ref()
            .is_some_and(|template| !template_directory(directory, &template.id).exists())
        {
            notices.push(format!(
                "监听项“{}”的图标模板不存在，请重新配置",
                listener.name
            ));
            listener.template = None;
        }
    }
    let needs_migration = fs::read_to_string(&path)
        .ok()
        .and_then(|contents| serde_json::from_str::<serde_json::Value>(&contents).ok())
        .and_then(|value| {
            value
                .get("schemaVersion")
                .and_then(serde_json::Value::as_u64)
        })
        .is_some_and(|version| version < u64::from(CONFIG_SCHEMA_VERSION));
    if needs_migration {
        match save_config(directory, &config) {
            Ok(()) => notices.push("旧版 Buff 助手配置已迁移到当前版本".into()),
            Err(error) => notices.push(error),
        }
    }
    cleanup_unused_sound_assets(directory, &config);
    (config, notices)
}

pub fn save_config(directory: &Path, config: &BuffAssistantConfig) -> Result<(), String> {
    fs::create_dir_all(directory).map_err(|error| format!("创建 Buff 助手目录失败：{error}"))?;
    let mut json = serde_json::to_string_pretty(config)
        .map_err(|error| format!("序列化 Buff 助手配置失败：{error}"))?;
    json.push('\n');
    fs::write(directory.join(CONFIG_FILE), json)
        .map_err(|error| format!("保存 Buff 助手配置失败：{error}"))
}

pub fn reset_user_data(
    directory: &Path,
    default_config: &BuffAssistantConfig,
) -> Result<Vec<String>, String> {
    save_config(directory, default_config)?;
    let mut warnings = Vec::new();
    for (label, path) in [
        ("图标模板", directory.join(TEMPLATES_DIRECTORY)),
        ("自定义声音", directory.join(SOUND_ASSETS_DIRECTORY)),
        ("旧版 AI 凭据", directory.join(LEGACY_MASK_CREDENTIALS_FILE)),
    ] {
        if !path.exists() {
            continue;
        }
        let result = if path.is_dir() {
            fs::remove_dir_all(&path)
        } else {
            fs::remove_file(&path)
        };
        if let Err(error) = result {
            warnings.push(format!("清理{label}失败：{error}"));
        }
    }
    Ok(warnings)
}

pub fn load_sound_templates(directory: &Path) -> (Vec<SoundTemplate>, Vec<String>) {
    let mut templates = Vec::new();
    let mut notices = Vec::new();
    let Ok(entries) = fs::read_dir(directory) else {
        notices.push("没有找到内置提示音模板资源".into());
        return (templates, notices);
    };
    for entry in entries.flatten().filter(|entry| entry.path().is_dir()) {
        let template_directory = entry.path();
        let result = fs::read_to_string(template_directory.join("manifest.json"))
            .map_err(|error| error.to_string())
            .and_then(|contents| {
                serde_json::from_str::<SoundTemplateManifest>(&contents)
                    .map_err(|error| error.to_string())
            })
            .and_then(|manifest| validate_sound_template(template_directory, manifest));
        match result {
            Ok(template) => templates.push(template),
            Err(error) => notices.push(format!("忽略损坏的提示音模板：{error}")),
        }
    }
    templates.sort_by(|left, right| left.summary.name.cmp(&right.summary.name));
    (templates, notices)
}

pub fn template_sound_path(
    templates: &[SoundTemplate],
    template_id: &str,
    cue: BuffSoundCue,
) -> Option<PathBuf> {
    let template = templates
        .iter()
        .find(|template| template.summary.id == template_id)?;
    let file_name = match cue {
        BuffSoundCue::Triggered => &template.files.triggered,
        BuffSoundCue::PrewarnThree => &template.files.prewarn_three,
        BuffSoundCue::PrewarnTwo => &template.files.prewarn_two,
        BuffSoundCue::PrewarnOne => &template.files.prewarn_one,
        BuffSoundCue::PromptAppeared => template
            .files
            .prompt_appeared
            .as_deref()
            .unwrap_or(&template.files.triggered),
        BuffSoundCue::PromptFinished => template
            .files
            .prompt_finished
            .as_deref()
            .unwrap_or(&template.files.prewarn_one),
    };
    Some(template.directory.join(file_name))
}

pub fn import_sound_asset(
    directory: &Path,
    source: &Path,
    asset_id: &str,
) -> Result<BuffCustomSoundAsset, String> {
    validate_sound_asset_candidate(source)?;
    let extension =
        audio_file_extension(source).ok_or_else(|| "仅支持 WAV 或 MP3 文件".to_string())?;
    let file_name = source
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| "无法读取音频文件名".to_string())?
        .to_string();
    let target_directory = directory.join(SOUND_ASSETS_DIRECTORY);
    fs::create_dir_all(&target_directory)
        .map_err(|error| format!("创建自定义声音目录失败：{error}"))?;
    let target = target_directory.join(format!("{}.{extension}", safe_asset_id(asset_id)?));
    fs::copy(source, target).map_err(|error| format!("保存自定义音频失败：{error}"))?;
    Ok(BuffCustomSoundAsset {
        asset_id: asset_id.to_string(),
        file_name,
    })
}

pub fn validate_sound_asset_candidate(source: &Path) -> Result<(), String> {
    let metadata = fs::metadata(source).map_err(|error| format!("读取音频文件失败：{error}"))?;
    if !metadata.is_file() {
        return Err("请选择 WAV 或 MP3 文件".into());
    }
    if metadata.len() > MAX_SOUND_FILE_BYTES {
        return Err("音频文件不能超过 10 MiB".into());
    }
    if audio_file_extension(source).is_none() {
        return Err("仅支持 WAV 或 MP3 文件".into());
    }
    Ok(())
}

pub fn custom_sound_path(directory: &Path, asset_id: &str) -> Result<PathBuf, String> {
    let safe_id = safe_asset_id(asset_id)?;
    let assets_directory = directory.join(SOUND_ASSETS_DIRECTORY);
    for extension in SUPPORTED_AUDIO_EXTENSIONS {
        let candidate = assets_directory.join(format!("{safe_id}.{extension}"));
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    Ok(assets_directory.join(format!("{safe_id}.wav")))
}

pub fn validate_sound_sources(
    directory: &Path,
    templates: &[SoundTemplate],
    config: &BuffAssistantConfig,
) -> Result<(), String> {
    for source in sound_sources(config) {
        match source {
            BuffSoundSource::Sine => {}
            BuffSoundSource::Template { template_id } => {
                if !templates
                    .iter()
                    .any(|template| template.summary.id == *template_id)
                {
                    return Err(format!("提示音模板不存在：{template_id}"));
                }
            }
            BuffSoundSource::Custom { asset_id, .. } => {
                if !custom_sound_path(directory, asset_id)?.is_file() {
                    return Err("自定义提示音文件不存在，请重新上传".into());
                }
            }
        }
    }
    Ok(())
}

fn validate_sound_template(
    directory: PathBuf,
    manifest: SoundTemplateManifest,
) -> Result<SoundTemplate, String> {
    if manifest.id.is_empty()
        || !manifest
            .id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
        return Err("模板 ID 无效".into());
    }
    if manifest.name.trim().is_empty() {
        return Err(format!("模板 {} 没有显示名称", manifest.id));
    }
    let mut audio_files = vec![
        &manifest.files.triggered,
        &manifest.files.prewarn_three,
        &manifest.files.prewarn_two,
        &manifest.files.prewarn_one,
    ];
    audio_files.extend(manifest.files.prompt_appeared.as_ref());
    audio_files.extend(manifest.files.prompt_finished.as_ref());
    for file_name in audio_files {
        let path = Path::new(file_name);
        if path.file_name() != Some(path.as_os_str())
            || audio_file_extension(path).is_none()
            || !directory.join(path).is_file()
        {
            return Err(format!("模板 {} 的音频文件不完整", manifest.id));
        }
        audio::validate_audio_file(&directory.join(path))
            .map_err(|error| format!("模板 {} 的音频无效：{error}", manifest.id))?;
    }
    Ok(SoundTemplate {
        summary: BuffSoundTemplateSummary {
            id: manifest.id,
            name: manifest.name,
        },
        directory,
        files: manifest.files,
    })
}

pub fn cleanup_unused_sound_assets(directory: &Path, config: &BuffAssistantConfig) {
    let assets_directory = directory.join(SOUND_ASSETS_DIRECTORY);
    let Ok(entries) = fs::read_dir(&assets_directory) else {
        return;
    };
    let used = sound_sources(config)
        .filter_map(|source| match source {
            BuffSoundSource::Custom { asset_id, .. } => Some(asset_id.clone()),
            _ => None,
        })
        .collect::<std::collections::HashSet<_>>();
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(file_stem) = path.file_stem().and_then(|value| value.to_str()) else {
            continue;
        };
        if audio_file_extension(&path).is_some() && !used.contains(file_stem) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

fn sound_sources(config: &BuffAssistantConfig) -> impl Iterator<Item = &BuffSoundSource> {
    config.listeners.iter().flat_map(|listener| {
        let sound = &listener.settings.sound;
        let prompt_sound = &listener.settings.prompt_sound;
        let sources = match listener.kind {
            super::model::BuffListenerKind::Cycle => vec![
                &sound.trigger_source,
                &sound.prewarn_three_source,
                &sound.prewarn_two_source,
                &sound.prewarn_one_source,
            ],
            super::model::BuffListenerKind::Prompt => {
                vec![&prompt_sound.appeared_source, &prompt_sound.finished_source]
            }
        };
        sources.into_iter()
    })
}

fn safe_asset_id(asset_id: &str) -> Result<&str, String> {
    if !asset_id.is_empty()
        && asset_id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
    {
        Ok(asset_id)
    } else {
        Err("自定义提示音标识无效".into())
    }
}

fn audio_file_extension(path: &Path) -> Option<String> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    SUPPORTED_AUDIO_EXTENSIONS
        .contains(&extension.as_str())
        .then_some(extension)
}

pub fn save_template(
    directory: &Path,
    id: &str,
    image: &DynamicImage,
    mask: &GrayImage,
    source: Option<&DynamicImage>,
) -> Result<BuffTemplateSummary, String> {
    let target = template_directory(directory, id);
    fs::create_dir_all(&target).map_err(|error| format!("创建模板目录失败：{error}"))?;
    image
        .save(target.join("template.png"))
        .map_err(|error| format!("保存模板图片失败：{error}"))?;
    mask.save(target.join("mask.png"))
        .map_err(|error| format!("保存模板遮罩失败：{error}"))?;
    if let Some(source) = source {
        source
            .save(target.join("source.png"))
            .map_err(|error| format!("保存模板来源图失败：{error}"))?;
    }
    Ok(BuffTemplateSummary {
        id: id.to_string(),
        width: image.width(),
        height: image.height(),
        crop: None,
    })
}

type TemplateEditorAssets = (Vec<u8>, Vec<u8>, Option<Vec<u8>>);

pub fn load_template_editor_assets(
    directory: &Path,
    summary: &BuffTemplateSummary,
) -> Result<TemplateEditorAssets, String> {
    let (image, mask) = load_template_assets(directory, summary)?;
    let source_path = template_directory(directory, &summary.id).join("source.png");
    let source = if source_path.exists() {
        Some(fs::read(source_path).map_err(|error| format!("读取模板来源图失败：{error}"))?)
    } else {
        None
    };
    Ok((image, mask, source))
}

pub fn load_template(
    directory: &Path,
    summary: &BuffTemplateSummary,
) -> Result<TemplateData, String> {
    let target = template_directory(directory, &summary.id);
    let image = image::open(target.join("template.png"))
        .map_err(|error| format!("读取模板图片失败：{error}"))?
        .into_luma8();
    let mask = image::open(target.join("mask.png"))
        .map_err(|error| format!("读取模板遮罩失败：{error}"))?
        .into_luma8();
    TemplateData::new(image, mask)
}

pub fn load_template_assets(
    directory: &Path,
    summary: &BuffTemplateSummary,
) -> Result<(Vec<u8>, Vec<u8>), String> {
    let target = template_directory(directory, &summary.id);
    let image = fs::read(target.join("template.png"))
        .map_err(|error| format!("读取模板图片失败：{error}"))?;
    let mask =
        fs::read(target.join("mask.png")).map_err(|error| format!("读取模板遮罩失败：{error}"))?;
    Ok((image, mask))
}

pub fn save_template_mask(
    directory: &Path,
    summary: &BuffTemplateSummary,
    mask: &GrayImage,
) -> Result<(), String> {
    let target = template_directory(directory, &summary.id);
    fs::create_dir_all(&target).map_err(|error| format!("创建模板目录失败：{error}"))?;
    mask.save(target.join("mask.png"))
        .map_err(|error| format!("保存模板遮罩失败：{error}"))
}

pub fn delete_template(directory: &Path, summary: &BuffTemplateSummary) -> Result<(), String> {
    let target = template_directory(directory, &summary.id);
    if target.exists() {
        fs::remove_dir_all(&target).map_err(|error| format!("删除模板失败：{error}"))?;
    }
    Ok(())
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
    use super::*;

    #[test]
    fn bundled_sound_template_is_complete_and_decodable() {
        let directory = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("buff-sounds");
        let (templates, notices) = load_sound_templates(&directory);
        assert!(notices.is_empty(), "{notices:?}");
        assert_eq!(templates.len(), 1);
        assert_eq!(templates[0].summary.id, "template-1");
        assert_eq!(templates[0].summary.name, "模板一");
        for cue in [
            BuffSoundCue::Triggered,
            BuffSoundCue::PrewarnThree,
            BuffSoundCue::PrewarnTwo,
            BuffSoundCue::PrewarnOne,
            BuffSoundCue::PromptAppeared,
            BuffSoundCue::PromptFinished,
        ] {
            let path = template_sound_path(&templates, "template-1", cue).unwrap();
            audio::validate_audio_file(&path).unwrap();
        }
        assert!(
            template_sound_path(&templates, "template-1", BuffSoundCue::PromptAppeared)
                .unwrap()
                .ends_with("prompt-appeared.mp3")
        );
        assert!(
            template_sound_path(&templates, "template-1", BuffSoundCue::PromptFinished)
                .unwrap()
                .ends_with("prompt-finished.mp3")
        );
    }

    #[test]
    fn unsafe_custom_asset_ids_are_rejected() {
        let directory = std::env::temp_dir().join("buff-sentinel-sound-path-test");
        assert!(custom_sound_path(&directory, "../outside").is_err());
        assert!(custom_sound_path(&directory, "safe-id-123").is_ok());
    }

    #[test]
    fn template_assets_and_updated_mask_can_be_reloaded() {
        let directory = std::env::temp_dir().join(format!(
            "buff-sentinel-template-storage-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&directory);
        let image = DynamicImage::new_rgba8(8, 8);
        let original_mask = GrayImage::from_pixel(8, 8, image::Luma([255]));
        let summary =
            save_template(&directory, "listener-test", &image, &original_mask, None).unwrap();

        let (image_bytes, mask_bytes) = load_template_assets(&directory, &summary).unwrap();
        assert!(!image_bytes.is_empty());
        assert!(!mask_bytes.is_empty());

        let mut updated_mask = original_mask;
        updated_mask.put_pixel(2, 3, image::Luma([0]));
        save_template_mask(&directory, &summary, &updated_mask).unwrap();
        let loaded = load_template(&directory, &summary).unwrap();
        assert_eq!(loaded.mask.get_pixel(2, 3), &image::Luma([0]));
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn oversized_custom_sound_is_rejected_before_decoding() {
        let path = std::env::temp_dir().join(format!(
            "buff-sentinel-oversized-sound-{}.wav",
            std::process::id()
        ));
        let file = fs::File::create(&path).unwrap();
        file.set_len(MAX_SOUND_FILE_BYTES + 1).unwrap();
        drop(file);
        let error = validate_sound_asset_candidate(&path).unwrap_err();
        assert!(error.contains("10 MiB"));
        let _ = fs::remove_file(path);
    }

    #[test]
    fn custom_mp3_sound_preserves_the_mp3_extension() {
        let directory = std::env::temp_dir().join(format!(
            "buff-sentinel-mp3-sound-storage-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&directory);
        let source = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("buff-sounds")
            .join("template-1")
            .join("prompt-appeared.mp3");

        let asset = import_sound_asset(&directory, &source, "prompt-mp3-test").unwrap();
        let path = custom_sound_path(&directory, &asset.asset_id).unwrap();

        assert_eq!(
            path.extension().and_then(|value| value.to_str()),
            Some("mp3")
        );
        assert!(path.is_file());
        assert_eq!(asset.file_name, "prompt-appeared.mp3");
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn custom_sound_is_copied_and_removed_when_unreferenced() {
        let directory = std::env::temp_dir().join(format!(
            "buff-sentinel-sound-storage-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&directory);
        let source = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("buff-sounds")
            .join("template-1")
            .join("triggered.wav");
        let asset = import_sound_asset(&directory, &source, "triggered-test").unwrap();
        let path = custom_sound_path(&directory, &asset.asset_id).unwrap();
        assert!(path.is_file());

        let mut config = BuffAssistantConfig::default();
        config
            .listeners
            .push(crate::buff_assistant::model::BuffListenerConfig {
                id: "listener-1".into(),
                name: "测试".into(),
                kind: crate::buff_assistant::model::BuffListenerKind::Cycle,
                enabled: true,
                hide_in_overlay: false,
                template: None,
                settings: crate::buff_assistant::model::BuffListenerSettings::default(),
            });
        config.listeners[0].settings.sound.trigger_source = BuffSoundSource::Custom {
            asset_id: asset.asset_id.clone(),
            file_name: asset.file_name,
        };
        cleanup_unused_sound_assets(&directory, &config);
        assert!(path.is_file());

        config.listeners[0].settings.sound.trigger_source = BuffSoundSource::Sine;
        cleanup_unused_sound_assets(&directory, &config);
        assert!(!path.exists());
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn prompt_custom_sound_is_kept_until_both_prompt_sources_no_longer_use_it() {
        let directory = std::env::temp_dir().join(format!(
            "buff-sentinel-prompt-sound-storage-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&directory);
        let source = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("buff-sounds")
            .join("template-1")
            .join("triggered.wav");
        let asset = import_sound_asset(&directory, &source, "prompt-finished-test").unwrap();
        let path = custom_sound_path(&directory, &asset.asset_id).unwrap();
        let mut config = BuffAssistantConfig::default();
        config
            .listeners
            .push(crate::buff_assistant::model::BuffListenerConfig {
                id: "prompt-1".into(),
                name: "提示".into(),
                kind: crate::buff_assistant::model::BuffListenerKind::Prompt,
                enabled: true,
                hide_in_overlay: false,
                template: None,
                settings: crate::buff_assistant::model::BuffListenerSettings::default(),
            });
        config.listeners[0].settings.prompt_sound.finished_source = BuffSoundSource::Custom {
            asset_id: asset.asset_id,
            file_name: asset.file_name,
        };

        cleanup_unused_sound_assets(&directory, &config);
        assert!(path.is_file());

        config.listeners[0].settings.prompt_sound.finished_source = BuffSoundSource::Sine;
        cleanup_unused_sound_assets(&directory, &config);
        assert!(!path.exists());
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn reset_user_data_clears_config_resources_and_legacy_credentials() {
        let directory = std::env::temp_dir().join(format!(
            "buff-sentinel-reset-storage-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("system clock")
                .as_nanos()
        ));
        let _ = fs::remove_dir_all(&directory);
        let image = DynamicImage::new_rgba8(8, 8);
        let mask = GrayImage::from_pixel(8, 8, image::Luma([255]));
        save_template(&directory, "listener-reset", &image, &mask, None).unwrap();
        fs::create_dir_all(directory.join(SOUND_ASSETS_DIRECTORY)).unwrap();
        fs::write(
            directory.join(SOUND_ASSETS_DIRECTORY).join("custom.wav"),
            b"test",
        )
        .unwrap();
        fs::write(
            directory.join(LEGACY_MASK_CREDENTIALS_FILE),
            b"old credentials",
        )
        .unwrap();
        let mut custom_config = BuffAssistantConfig::default();
        custom_config.search_region = Some(crate::buff_assistant::model::NormalizedRect {
            x: 0.5,
            y: 0.0,
            width: 0.4,
            height: 0.2,
        });
        save_config(&directory, &custom_config).unwrap();

        let default_config = BuffAssistantConfig::default();
        let warnings = reset_user_data(&directory, &default_config).unwrap();
        let (loaded, notices) = load_config(&directory);

        assert!(warnings.is_empty());
        assert!(notices.is_empty());
        assert_eq!(loaded, default_config);
        assert!(!directory.join(TEMPLATES_DIRECTORY).exists());
        assert!(!directory.join(SOUND_ASSETS_DIRECTORY).exists());
        assert!(!directory.join(LEGACY_MASK_CREDENTIALS_FILE).exists());
        assert!(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("resources")
                .join("buff-sounds")
                .join("template-1")
                .join("manifest.json")
                .is_file()
        );
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn legacy_single_listener_config_is_migrated_and_persisted() {
        let directory = std::env::temp_dir().join(format!(
            "buff-sentinel-config-migration-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&directory);
        fs::create_dir_all(directory.join("templates").join("legacy-template")).unwrap();
        fs::write(
            directory.join(CONFIG_FILE),
            r#"{
                "schemaVersion": 9,
                "target": null,
                "searchRegion": { "x": 0.5, "y": 0.0, "width": 0.4, "height": 0.2 },
                "template": { "id": "legacy-template", "width": 32, "height": 32 },
                "settings": {
                    "cycleMs": 20000,
                    "deadlineGraceMs": 1500,
                    "threshold": 0.95,
                    "confirmFrames": 3,
                    "missingFrames": 5,
                    "sound": {
                        "triggerEnabled": true,
                        "prewarnThreeEnabled": true,
                        "prewarnTwoEnabled": true,
                        "prewarnOneEnabled": true,
                        "volume": 0.45
                    },
                    "overlay": { "x": 40, "y": 100, "showWaitingDot": false },
                    "capture": { "showSystemBorder": true }
                }
            }"#,
        )
        .unwrap();

        let (config, notices) = load_config(&directory);

        assert_eq!(config.schema_version, CONFIG_SCHEMA_VERSION);
        assert_eq!(config.listeners.len(), 1);
        assert_eq!(config.listeners[0].name, "金周天");
        assert!(notices.iter().any(|notice| notice.contains("已迁移")));
        let persisted = fs::read_to_string(directory.join(CONFIG_FILE)).unwrap();
        assert!(persisted.contains("\"listeners\""));
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn version_eleven_config_defaults_listener_kind_and_prompt_sound() {
        let directory = std::env::temp_dir().join(format!(
            "buff-sentinel-v11-config-migration-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&directory);
        fs::create_dir_all(&directory).unwrap();
        let mut config = BuffAssistantConfig::default();
        config.schema_version = 11;
        config
            .listeners
            .push(crate::buff_assistant::model::BuffListenerConfig {
                id: "existing-listener".into(),
                name: "已有监听项".into(),
                kind: crate::buff_assistant::model::BuffListenerKind::Cycle,
                enabled: true,
                hide_in_overlay: false,
                template: None,
                settings: crate::buff_assistant::model::BuffListenerSettings::default(),
            });
        let mut value = serde_json::to_value(config).unwrap();
        value["listeners"][0]
            .as_object_mut()
            .unwrap()
            .remove("kind");
        value["listeners"][0]["settings"]
            .as_object_mut()
            .unwrap()
            .remove("promptSound");
        value["settings"]
            .as_object_mut()
            .unwrap()
            .remove("audioOutputDeviceId");
        fs::write(
            directory.join(CONFIG_FILE),
            serde_json::to_string_pretty(&value).unwrap(),
        )
        .unwrap();

        let (config, notices) = load_config(&directory);

        assert_eq!(config.schema_version, CONFIG_SCHEMA_VERSION);
        assert_eq!(config.listeners.len(), 1);
        assert_eq!(config.listeners[0].id, "existing-listener");
        assert_eq!(
            config.listeners[0].kind,
            crate::buff_assistant::model::BuffListenerKind::Cycle
        );
        assert!(config.listeners[0].settings.prompt_sound.appeared_enabled);
        assert!(config.listeners[0].settings.prompt_sound.finished_enabled);
        assert_eq!(config.settings.audio_output_device_id, None);
        assert!(notices.iter().any(|notice| notice.contains("已迁移")));
        let _ = fs::remove_dir_all(directory);
    }
}
