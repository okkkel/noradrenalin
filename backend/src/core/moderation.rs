#![cfg(feature = "moderation")]

//! Shared image moderation for user-uploaded pictures.
//!
//! The NSFW and violence ONNX models and their load/session handling live in
//! `features::processing::moderation::ContentModerator` (the same pipeline
//! used for video frames). This module owns the request-path contract around
//! it:
//!
//! * the [`ImageInspector`] trait, so `AppState.moderator` can hold either the
//!   real moderator or a deterministic fake in tests,
//! * the [`Verdict`] decision type returned by [`check_image`],
//! * the skip / fail-closed policy shared by every local upload route
//!   (avatar, banner, comment image).
//!
//! Policy (frozen decision):
//!
//! * no moderator and `MODERATION_ALLOW_FALLBACK=true` → **skip** (accept),
//! * no moderator and the fallback flag disabled → **reject** (fail closed),
//! * moderator without a loaded image model → **skip**,
//! * inspection error → **reject** (fail closed); clients receive
//!   `422 {"error":"image_rejected"}` from the feature error types.
//!
//! Remote (R2) presigned uploads never pass through the backend, so their
//! bytes cannot be inspected. Those paths (the comment image and
//! avatar/banner presigns) document the skip and rely on URL validation only.

use std::sync::atomic::{AtomicBool, Ordering};

use crate::core::config::AppState;

/// Isolation scores of one image (0.0 = safe, 1.0 = flagged).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ImageScores {
    pub nsfw: f32,
    pub violence: f32,
}

impl ImageScores {
    /// Neutral scores used when no inference ran.
    pub const ZERO: ImageScores = ImageScores {
        nsfw: 0.0,
        violence: 0.0,
    };
}

/// One inspector decision for a single image.
#[derive(Debug, Clone, PartialEq)]
pub struct ImageDecision {
    /// `false` = the image must not be stored.
    pub accepted: bool,
    pub scores: ImageScores,
    /// Human-readable reason of a rejection (models fill this in).
    pub reason: Option<String>,
}

/// Why an image check was skipped without a verdict.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SkipReason {
    /// No moderator was initialized at startup.
    NoModerator,
    /// A moderator exists but no image-capable model is loaded.
    NoModel,
}

impl SkipReason {
    pub fn as_str(self) -> &'static str {
        match self {
            SkipReason::NoModerator => "moderator unavailable",
            SkipReason::NoModel => "no image model loaded",
        }
    }
}

/// Outcome of [`check_image`].
#[derive(Debug, Clone, PartialEq)]
pub enum Verdict {
    /// The image may be stored.
    Safe { scores: ImageScores },
    /// No model decision was possible; the caller accepts the image
    /// (documented skip, warning is throttled to once per process).
    Skipped { reason: SkipReason },
    /// The image must be discarded; callers answer `422 image_rejected`.
    Rejected { scores: ImageScores, reason: String },
}

impl Verdict {
    /// Machine-readable rejection code of the frozen 422 body.
    pub const REJECTION_CODE: &'static str = "image_rejected";

    /// `true` when the image must not be stored.
    pub fn is_rejected(&self) -> bool {
        matches!(self, Verdict::Rejected { .. })
    }
}

/// Narrow interface to the moderation models.
///
/// Implemented by `ContentModerator`; tests inject deterministic fakes through
/// `AppState.moderator` instead of loading ONNX models.
pub trait ImageInspector: Send + Sync {
    /// Whether at least one image-capable model is loaded.
    fn has_image_model(&self) -> bool;

    /// Runs NSFW + violence inference on raw image bytes.
    ///
    /// `Ok(None)` = no image model available (skip); `Err` = inference failed
    /// (callers fail closed).
    fn inspect_image(&self, bytes: &[u8]) -> Result<Option<ImageDecision>, String>;
}

/// Throttles the skip warnings: skips happen on every upload, so log each
/// reason once per process instead of flooding the logs.
static NO_MODERATOR_WARNING_SENT: AtomicBool = AtomicBool::new(false);
static NO_MODEL_WARNING_SENT: AtomicBool = AtomicBool::new(false);

fn warn_skip_once(reason: SkipReason) {
    let flag = match reason {
        SkipReason::NoModerator => &NO_MODERATOR_WARNING_SENT,
        SkipReason::NoModel => &NO_MODEL_WARNING_SENT,
    };
    if !flag.swap(true, Ordering::Relaxed) {
        tracing::warn!(
            reason = reason.as_str(),
            "image moderation skipped; this warning is logged once per process"
        );
    }
}

/// Decides whether an uploaded image may be stored.
///
/// Synchronous on purpose: the ONNX session is CPU-bound, so async request
/// paths must call [`check_image_blocking`] (which moves the work to the
/// blocking pool) rather than blocking the async executor. Model errors never
/// panic; they fail closed as [`Verdict::Rejected`].
pub fn check_image(state: &AppState, bytes: &[u8]) -> Verdict {
    let Some(inspector) = state.moderator.as_deref() else {
        if state.config.moderation_allow_fallback {
            warn_skip_once(SkipReason::NoModerator);
            return Verdict::Skipped {
                reason: SkipReason::NoModerator,
            };
        }
        return Verdict::Rejected {
            scores: ImageScores::ZERO,
            reason: "moderator unavailable and moderation_allow_fallback is disabled".to_string(),
        };
    };

    if !inspector.has_image_model() {
        // A ContentModerator without models only exists when the fallback flag
        // allowed construction; that is the documented skip.
        warn_skip_once(SkipReason::NoModel);
        return Verdict::Skipped {
            reason: SkipReason::NoModel,
        };
    }

    match inspector.inspect_image(bytes) {
        Ok(Some(decision)) => {
            if decision.accepted {
                Verdict::Safe {
                    scores: decision.scores,
                }
            } else {
                Verdict::Rejected {
                    scores: decision.scores,
                    reason: decision
                        .reason
                        .unwrap_or_else(|| "image flagged by moderation models".to_string()),
                }
            }
        }
        // The inspector reported a model while returning "no decision":
        // treat like a model-less moderator.
        Ok(None) => {
            warn_skip_once(SkipReason::NoModel);
            Verdict::Skipped {
                reason: SkipReason::NoModel,
            }
        }
        Err(error) => Verdict::Rejected {
            scores: ImageScores::ZERO,
            reason: format!("image inspection failed: {error}"),
        },
    }
}

/// Async wrapper around [`check_image`] for request paths.
///
/// ONNX inference is CPU-bound and would otherwise block the async executor,
/// so the call is moved to the blocking pool. A panicking task fails closed
/// exactly like an inspection error (the caller answers `422 image_rejected`).
pub async fn check_image_blocking(state: &AppState, bytes: &[u8]) -> Verdict {
    let state = state.clone();
    let bytes = bytes.to_vec();
    match tokio::task::spawn_blocking(move || check_image(&state, &bytes)).await {
        Ok(verdict) => verdict,
        Err(err) => {
            tracing::error!(error = %err, "image moderation task failed");
            Verdict::Rejected {
                scores: ImageScores::ZERO,
                reason: format!("image inspection task failed: {err}"),
            }
        }
    }
}

/// Defensively deletes a rejected local object.
///
/// Moderation runs *before* the file is written, so this only matters when a
/// key is reused (e.g. a client retry after an accepted upload). Remote mode
/// is never reached by the local upload routes; still guarded here.
pub async fn discard_rejected_object(state: &AppState, object_key: &str) {
    if state.r2_client.is_remote() {
        return;
    }
    let path = state.r2_client.local_storage_root().join(object_key);
    match tokio::fs::remove_file(&path).await {
        Ok(()) => tracing::info!(object_key = %object_key, "removed object of a rejected upload"),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
        Err(err) => tracing::warn!(
            object_key = %object_key,
            error = %err,
            "failed to remove the object of a rejected upload"
        ),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::features::interactions::tests::{test_config, test_pool, test_state_with};

    /// Configurable fake inspector (a real moderator cannot be built without
    /// ONNX model files).
    struct FakeInspector {
        has_model: bool,
        outcome: Result<Option<ImageDecision>, String>,
    }

    impl ImageInspector for FakeInspector {
        fn has_image_model(&self) -> bool {
            self.has_model
        }

        fn inspect_image(&self, _bytes: &[u8]) -> Result<Option<ImageDecision>, String> {
            self.outcome.clone()
        }
    }

    fn decision(accepted: bool) -> ImageDecision {
        ImageDecision {
            accepted,
            scores: ImageScores {
                nsfw: if accepted { 0.1 } else { 0.94 },
                violence: 0.05,
            },
            reason: (!accepted).then(|| "NSFW content detected (score: 0.94)".to_string()),
        }
    }

    #[tokio::test]
    async fn skips_without_moderator_when_fallback_is_allowed() {
        // `test_config()` has `moderation_allow_fallback = true` and the state
        // has no moderator: the documented development skip.
        let (state, _pool) = crate::features::interactions::tests::test_env().await;
        assert!(state.moderator.is_none());

        assert_eq!(
            check_image(&state, b"image-bytes"),
            Verdict::Skipped {
                reason: SkipReason::NoModerator
            }
        );
    }

    #[tokio::test]
    async fn rejects_without_moderator_when_fallback_is_disabled() {
        let mut config = test_config();
        config.moderation_allow_fallback = false;
        let pool = test_pool().await;
        let state = test_state_with(config, pool).await;

        let verdict = check_image(&state, b"image-bytes");
        assert!(matches!(verdict, Verdict::Rejected { .. }));
        assert!(verdict.is_rejected());
    }

    #[tokio::test]
    async fn skips_when_the_inspector_has_no_image_model() {
        let (mut state, _pool) = crate::features::interactions::tests::test_env().await;
        state.moderator = Some(Arc::new(FakeInspector {
            has_model: false,
            outcome: Ok(None),
        }));

        assert_eq!(
            check_image(&state, b"image-bytes"),
            Verdict::Skipped {
                reason: SkipReason::NoModel
            }
        );
    }

    #[tokio::test]
    async fn maps_inspector_decisions_to_verdicts() {
        let (mut state, _pool) = crate::features::interactions::tests::test_env().await;

        state.moderator = Some(Arc::new(FakeInspector {
            has_model: true,
            outcome: Ok(Some(decision(true))),
        }));
        assert!(matches!(
            check_image(&state, b"image-bytes"),
            Verdict::Safe { .. }
        ));

        state.moderator = Some(Arc::new(FakeInspector {
            has_model: true,
            outcome: Ok(Some(decision(false))),
        }));
        match check_image(&state, b"image-bytes") {
            Verdict::Rejected { scores, reason } => {
                assert_eq!(scores.nsfw, 0.94);
                assert!(reason.contains("NSFW"));
            }
            other => panic!("expected rejection, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn inspection_errors_fail_closed() {
        let (mut state, _pool) = crate::features::interactions::tests::test_env().await;
        state.moderator = Some(Arc::new(FakeInspector {
            has_model: true,
            outcome: Err("onnx session crashed".to_string()),
        }));

        match check_image(&state, b"image-bytes") {
            Verdict::Rejected { reason, scores } => {
                assert!(reason.contains("inspection failed"));
                assert_eq!(scores, ImageScores::ZERO);
            }
            other => panic!("expected fail-closed rejection, got {other:?}"),
        }
    }

    #[test]
    fn rejection_code_is_frozen() {
        assert_eq!(Verdict::REJECTION_CODE, "image_rejected");
    }
}
