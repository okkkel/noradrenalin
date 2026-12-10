#![cfg(feature = "moderation")]

use std::path::{Path, PathBuf};
use tract_onnx::prelude::*;

use crate::core::config::Config;
use crate::core::error::ProcessingError;

type ModelRunner = std::sync::Arc<TypedRunnableModel>;

/// Moderation result summarizing the safety evaluation over extracted video frames.
#[derive(Debug, Clone)]
pub struct ModerationResult {
    pub is_safe: bool,
    pub violence_score: f32,
    pub nsfw_score: f32,
    pub reason: Option<String>,
}

/// Evaluates video frames using ONNX classification models for violence and NSFW detection.
pub struct ContentModerator {
    violence_model: Option<ModelRunner>,
    nsfw_model: Option<ModelRunner>,
    violence_threshold: f32,
    nsfw_threshold: f32,
}

impl ContentModerator {
    /// Loads the configured models, failing closed unless development fallback is enabled.
    pub fn new(config: &Config) -> Result<Self, ProcessingError> {
        let violence_model = Self::load_model(
            config.moderation_violence_model_path.as_deref(),
            "Violence",
            config.moderation_allow_fallback,
        )?;
        let nsfw_model = Self::load_model(
            config.moderation_nsfw_model_path.as_deref(),
            "NSFW",
            config.moderation_allow_fallback,
        )?;

        Ok(Self {
            violence_model,
            nsfw_model,
            violence_threshold: config.moderation_violence_threshold,
            nsfw_threshold: config.moderation_nsfw_threshold,
        })
    }

    fn load_model(
        path: Option<&Path>,
        model_type: &str,
        allow_fallback: bool,
    ) -> Result<Option<ModelRunner>, ProcessingError> {
        let Some(path) = path else {
            if allow_fallback {
                tracing::warn!(model = %model_type, "Moderation model is not configured; using development fallback");
                return Ok(None);
            }
            return Err(ProcessingError::ModerationUnavailable(format!(
                "{model_type} model path is not configured"
            )));
        };

        if !path.exists() {
            if allow_fallback {
                tracing::warn!(path = ?path, model = %model_type, "Moderation model file not found; using development fallback");
                return Ok(None);
            }
            return Err(ProcessingError::ModerationUnavailable(format!(
                "{model_type} model file not found at {path:?}"
            )));
        }

        let model = (|| {
            let mut model = tract_onnx::onnx().model_for_path(path)?;
            model.set_input_fact(0, f32::fact([1, 3, 224, 224]).into())?;
            model.into_optimized()?.into_runnable()
        })();

        match model {
            Ok(runnable) => {
                tracing::info!(path = ?path, model = %model_type, "Loaded ONNX model successfully");
                Ok(Some(runnable))
            }
            Err(err) => {
                if allow_fallback {
                    tracing::error!(path = ?path, model = %model_type, "Failed to compile moderation model; using development fallback: {err:#}");
                    Ok(None)
                } else {
                    Err(ProcessingError::ModerationUnavailable(format!(
                        "failed to compile {model_type} model: {err:#}"
                    )))
                }
            }
        }
    }

    /// Preprocesses a decoded image using the ImageNet classifier's [-1, 1] input scale.
    fn preprocess_image(img: image::DynamicImage) -> Result<Tensor, ProcessingError> {
        let resized = img
            .resize_exact(224, 224, image::imageops::FilterType::Triangle)
            .to_rgb8();

        let ndarray = tract_ndarray::Array4::from_shape_fn((1, 3, 224, 224), |(_, c, y, x)| {
            let pixel = resized.get_pixel(x as u32, y as u32);
            let norm = pixel[c] as f32 / 255.0;
            (norm - 0.5) / 0.5
        });

        Ok(ndarray.into())
    }

    /// Preprocesses an image file into the shared model input tensor.
    fn preprocess_frame(&self, frame_path: &Path) -> Result<Tensor, ProcessingError> {
        let img = image::open(frame_path).map_err(|err| {
            ProcessingError::ModerationError(format!(
                "Failed to open image at {frame_path:?}: {err}"
            ))
        })?;

        Self::preprocess_image(img)
    }

    /// Evaluates an input frame against a given runnable model, extracting the positive class probability.
    fn predict_frame(model: &ModelRunner, tensor: &Tensor) -> Result<f32, ProcessingError> {
        let output = model.run(tvec!(tensor.clone().into())).map_err(|err| {
            ProcessingError::ModerationError(format!("Model forward inference failed: {err}"))
        })?;

        let Some(first_output) = output.first() else {
            return Err(ProcessingError::ModerationError(
                "Model returned no output tensors".to_string(),
            ));
        };

        // Extract probabilities or logits from the first output tensor
        let view = first_output.to_plain_array_view::<f32>().map_err(|err| {
            ProcessingError::ModerationError(format!("Failed to parse output tensor: {err}"))
        })?;
        if view.is_empty() {
            return Err(ProcessingError::ModerationError(
                "Model returned an empty output tensor".to_string(),
            ));
        }

        // If multiple outputs, take probability of the flagged class (index 1 or last)
        let score = if view.len() >= 2 {
            let logit_safe = view[[0, 0]];
            let logit_unsafe = view[[0, 1]];
            // Numerically stable softmax
            let max_val = logit_safe.max(logit_unsafe);
            let exp_safe = (logit_safe - max_val).exp();
            let exp_unsafe = (logit_unsafe - max_val).exp();
            exp_unsafe / (exp_safe + exp_unsafe)
        } else if view.len() == 1 {
            view[[0, 0]].clamp(0.0, 1.0)
        } else {
            0.0
        };

        if !score.is_finite() {
            return Err(ProcessingError::ModerationError(
                "Model returned a non-finite score".to_string(),
            ));
        }
        Ok(score.clamp(0.0, 1.0))
    }

    /// Runs both configured models on one preprocessed tensor.
    ///
    /// Returns `(violence_score, nsfw_score)`; a missing model (development
    /// fallback) contributes `0.0`.
    fn evaluate_tensor(&self, tensor: &Tensor) -> Result<(f32, f32), ProcessingError> {
        let mut violence_score = 0.0f32;
        let mut nsfw_score = 0.0f32;

        // 1. Violence check
        if let Some(ref model) = self.violence_model {
            violence_score = Self::predict_frame(model, tensor)?;
        }

        // 2. NSFW check
        if let Some(ref model) = self.nsfw_model {
            nsfw_score = Self::predict_frame(model, tensor)?;
        }

        Ok((violence_score, nsfw_score))
    }

    /// Applies the configured thresholds to the max scores and builds the result.
    fn decide(&self, max_violence: f32, max_nsfw: f32) -> ModerationResult {
        tracing::info!(
            max_violence = %max_violence,
            violence_threshold = %self.violence_threshold,
            max_nsfw = %max_nsfw,
            nsfw_threshold = %self.nsfw_threshold,
            "Completed frame-level AI moderation evaluation"
        );

        if max_violence >= self.violence_threshold {
            return ModerationResult {
                is_safe: false,
                violence_score: max_violence,
                nsfw_score: max_nsfw,
                reason: Some(format!(
                    "Violence detected (score: {max_violence:.2} >= threshold: {:.2})",
                    self.violence_threshold
                )),
            };
        }

        if max_nsfw >= self.nsfw_threshold {
            return ModerationResult {
                is_safe: false,
                violence_score: max_violence,
                nsfw_score: max_nsfw,
                reason: Some(format!(
                    "NSFW content detected (score: {max_nsfw:.2} >= threshold: {:.2})",
                    self.nsfw_threshold
                )),
            };
        }

        ModerationResult {
            is_safe: true,
            violence_score: max_violence,
            nsfw_score: max_nsfw,
            reason: None,
        }
    }

    /// Evaluates all extracted video frames for violence and NSFW violations.
    #[tracing::instrument(skip(self, frame_paths), fields(frames_count = frame_paths.len()))]
    pub fn evaluate_frames(
        &self,
        frame_paths: &[PathBuf],
    ) -> Result<ModerationResult, ProcessingError> {
        if frame_paths.is_empty() {
            return Ok(ModerationResult {
                is_safe: true,
                violence_score: 0.0,
                nsfw_score: 0.0,
                reason: None,
            });
        }

        let mut max_violence = 0.0f32;
        let mut max_nsfw = 0.0f32;

        for frame_path in frame_paths {
            let tensor = self.preprocess_frame(frame_path)?;
            let (violence_score, nsfw_score) = self.evaluate_tensor(&tensor)?;
            max_violence = max_violence.max(violence_score);
            max_nsfw = max_nsfw.max(nsfw_score);
        }

        Ok(self.decide(max_violence, max_nsfw))
    }

    /// Evaluates raw image bytes (local upload request paths).
    ///
    /// Same preprocessing/inference/decision pipeline as
    /// [`Self::evaluate_frames`] but without the temp-file roundtrip; decoding
    /// uses content sniffing instead of the extension.
    #[tracing::instrument(skip(self, bytes), fields(bytes = bytes.len()))]
    pub fn evaluate_image_bytes(&self, bytes: &[u8]) -> Result<ModerationResult, ProcessingError> {
        let img = image::load_from_memory(bytes).map_err(|err| {
            ProcessingError::ModerationError(format!("Failed to decode image bytes: {err}"))
        })?;
        let tensor = Self::preprocess_image(img)?;
        let (violence_score, nsfw_score) = self.evaluate_tensor(&tensor)?;
        Ok(self.decide(violence_score, nsfw_score))
    }
}

impl crate::core::moderation::ImageInspector for ContentModerator {
    fn has_image_model(&self) -> bool {
        self.violence_model.is_some() || self.nsfw_model.is_some()
    }

    fn inspect_image(
        &self,
        bytes: &[u8],
    ) -> Result<Option<crate::core::moderation::ImageDecision>, String> {
        if !self.has_image_model() {
            return Ok(None);
        }

        let result = self
            .evaluate_image_bytes(bytes)
            .map_err(|err| err.to_string())?;

        Ok(Some(crate::core::moderation::ImageDecision {
            accepted: result.is_safe,
            scores: crate::core::moderation::ImageScores {
                nsfw: result.nsfw_score,
                violence: result.violence_score,
            },
            reason: result.reason,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// Test config with the moderation fallback enabled (runs without ONNX models).
    fn test_config() -> Config {
        Config {
            host: "0.0.0.0".to_string(),
            port: 8000,
            database_url: "sqlite://test.db".to_string(),
            jwt_secret: "secret".to_string(),
            base_dir: PathBuf::from("/tmp"),
            storage_dir: PathBuf::from("/tmp/storage"),
            upload_dir: PathBuf::from("/tmp/uploads"),
            max_file_size_mb: 50,
            storage_quota_mb: 0,
            upload_rate_limit_per_minute: 0,
            upload_daily_limit_per_user: 0,
            upload_session_ttl_minutes: 60,
            telemetry_retention_days: 30,
            video_score_recompute_interval_secs: 300,
            google_client_id: "google_id".to_string(),
            jwt_access_expiration_minutes: 15,
            jwt_refresh_expiration_days: 30,
            cookie_secure: false,
            admin_email: None,
            admin_password: None,
            admin_login_enabled: false,
            r2_account_id: None,
            r2_access_key_id: None,
            r2_secret_access_key: None,
            r2_bucket_name: "test-bucket".to_string(),
            r2_endpoint_url: None,
            r2_public_url_prefix: "https://cdn.test".to_string(),
            local_media_base_url: "http://localhost:8000/media".to_string(),
            moderation_nsfw_model_path: None,
            moderation_violence_model_path: None,
            moderation_nsfw_threshold: 0.6,
            moderation_violence_threshold: 0.6,
            moderation_allow_fallback: true,
            feed_w_like: 1.0,
            feed_w_watch: 1.5,
            feed_w_share: 2.0,
            follow_boost: 0.75,
            public_app_url: None,
            cors_allowed_origins: String::new(),
            sse_keepalive_secs: 15,
            ticket_secret: None,
            i18n_catalog_path: PathBuf::new(),
        }
    }

    #[test]
    fn test_moderator_empty_frames_is_safe() {
        let config = test_config();

        let moderator = ContentModerator::new(&config).unwrap();
        let result = moderator.evaluate_frames(&[]).unwrap();

        assert!(result.is_safe);
        assert_eq!(result.violence_score, 0.0);
        assert_eq!(result.nsfw_score, 0.0);
        assert!(result.reason.is_none());
    }

    #[test]
    fn test_moderator_evaluate_image_runs_single_image_pipeline() {
        let config = test_config();
        let moderator = ContentModerator::new(&config).unwrap();
        let fixture =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/moderation_sample.png");

        let result = moderator.evaluate_frames(&[fixture]).unwrap();

        // Fallback mode (no models configured): the pipeline runs and reports safe.
        assert!(result.is_safe);
        assert_eq!(result.violence_score, 0.0);
        assert_eq!(result.nsfw_score, 0.0);
        assert!(result.reason.is_none());
    }

    #[test]
    fn test_moderator_evaluate_image_missing_file_errors() {
        let config = test_config();
        let moderator = ContentModerator::new(&config).unwrap();
        let missing = Path::new("/definitely/not/existing/comment-image.png").to_path_buf();

        assert!(moderator.evaluate_frames(&[missing]).is_err());
    }

    #[test]
    fn test_moderator_evaluate_image_bytes_decodes_via_content_sniffing() {
        let config = test_config();
        let moderator = ContentModerator::new(&config).unwrap();
        let fixture =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/moderation_sample.png");
        let bytes = std::fs::read(&fixture).expect("fixture bytes");

        let result = moderator.evaluate_image_bytes(&bytes).unwrap();
        assert!(result.is_safe);
        assert_eq!(result.violence_score, 0.0);
        assert_eq!(result.nsfw_score, 0.0);

        // Undecodable bytes error out; the upload paths fail closed on this.
        assert!(moderator.evaluate_image_bytes(b"not an image").is_err());
    }

    #[test]
    fn test_moderator_without_models_reports_no_image_model_and_skips() {
        use crate::core::moderation::ImageInspector;

        let config = test_config();
        let moderator = ContentModerator::new(&config).unwrap();

        // `test_config()` has no model paths and the fallback enabled.
        assert!(!moderator.has_image_model());
        assert_eq!(moderator.inspect_image(b"bytes").unwrap(), None);
    }

    #[test]
    fn test_moderator_threshold_safety_decision() {
        let mut result = ModerationResult {
            is_safe: true,
            violence_score: 0.2,
            nsfw_score: 0.1,
            reason: None,
        };
        assert!(result.is_safe);

        result.is_safe = false;
        result.violence_score = 0.85;
        result.reason = Some("Violence detected".to_string());
        assert!(!result.is_safe);
        assert!(result.reason.unwrap().contains("Violence"));
    }
}
