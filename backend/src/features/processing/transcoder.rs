use std::path::{Path, PathBuf};
use std::process::Command;
use tokio::fs;

use crate::core::error::ProcessingError;

/// Probe information extracted from the video container.
#[derive(Debug, Clone)]
pub struct VideoProbeInfo {
    pub duration_seconds: f64,
    pub width: u32,
    pub height: u32,
}

/// Paths of all artifacts generated during HLS fMP4 transcoding.
#[derive(Debug, Clone)]
pub struct HlsArtifacts {
    pub playlist_path: PathBuf,
    pub init_segment_path: PathBuf,
    pub media_segments: Vec<PathBuf>,
    pub thumbnail_path: PathBuf,
    pub duration_seconds: i64,
}

impl HlsArtifacts {
    /// Total size in bytes of every generated file that is uploaded to storage.
    ///
    /// Used to replace the tracked raw-upload size with the real artifact size
    /// in the storage-quota accounting. Missing files count as zero; the quota
    /// guard only turns more conservative if a file cannot be stat'ed.
    pub fn total_bytes(&self) -> u64 {
        std::iter::once(&self.init_segment_path)
            .chain(self.media_segments.iter())
            .chain(std::iter::once(&self.playlist_path))
            .chain(std::iter::once(&self.thumbnail_path))
            .filter_map(|path| std::fs::metadata(path).ok())
            .map(|metadata| metadata.len())
            .sum()
    }
}

pub struct VideoTranscoder;

impl VideoTranscoder {
    /// Inspects the video metadata using ffprobe.
    ///
    /// `ffprobe` is spawned synchronously via [`std::process::Command`], which
    /// blocks the calling thread until the child exits; the work therefore runs
    /// on the blocking pool instead of the async executor.
    #[tracing::instrument(fields(video = ?video_path))]
    pub async fn probe_video(video_path: &Path) -> Result<VideoProbeInfo, ProcessingError> {
        let path = video_path.to_path_buf();
        tokio::task::spawn_blocking(move || Self::probe_video_blocking(&path))
            .await
            .map_err(|err| ProcessingError::FfmpegError(format!("ffprobe task failed: {err}")))?
    }

    /// Blocking ffprobe implementation; only call from [`tokio::task::spawn_blocking`].
    fn probe_video_blocking(video_path: &Path) -> Result<VideoProbeInfo, ProcessingError> {
        let output = Command::new("ffprobe")
            .arg("-v")
            .arg("error")
            .arg("-show_entries")
            .arg("stream=width,height,duration:format=duration")
            .arg("-of")
            .arg("json")
            .arg(video_path)
            .output()
            .map_err(|err| {
                ProcessingError::FfmpegError(format!("Failed to execute ffprobe: {err}"))
            })?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            tracing::warn!(
                exit_status = %output.status,
                stderr = %stderr.trim(),
                "ffprobe failed"
            );
            return Err(ProcessingError::FfmpegError(format!(
                "ffprobe returned non-zero exit code: {stderr}"
            )));
        }

        tracing::debug!(exit_status = %output.status, "ffprobe finished successfully");

        let json_text = String::from_utf8_lossy(&output.stdout);
        let parsed: serde_json::Value = serde_json::from_str(&json_text).map_err(|err| {
            ProcessingError::FfmpegError(format!("Failed to parse ffprobe json output: {err}"))
        })?;

        // Extract duration from streams[0] or format
        let duration_seconds = parsed["streams"][0]["duration"]
            .as_str()
            .and_then(|s| s.parse::<f64>().ok())
            .or_else(|| {
                parsed["format"]["duration"]
                    .as_str()
                    .and_then(|s| s.parse::<f64>().ok())
            })
            .unwrap_or(5.0);

        let width = parsed["streams"][0]["width"].as_u64().unwrap_or(720) as u32;
        let height = parsed["streams"][0]["height"].as_u64().unwrap_or(1280) as u32;

        Ok(VideoProbeInfo {
            duration_seconds,
            width,
            height,
        })
    }

    /// Extracts sample frames evenly spaced across the video duration for AI moderation.
    // Only the moderation path uses frame extraction today.
    #[cfg_attr(not(feature = "moderation"), allow(dead_code))]
    #[tracing::instrument(skip(output_dir), fields(video = ?video_path, count = %count))]
    pub async fn extract_sample_frames(
        video_path: &Path,
        output_dir: &Path,
        count: usize,
    ) -> Result<Vec<PathBuf>, ProcessingError> {
        fs::create_dir_all(output_dir).await?;
        let probe = Self::probe_video(video_path).await?;
        let duration = probe.duration_seconds.max(1.0);

        let mut frame_paths = Vec::new();
        let step = duration / (count as f64 + 1.0);

        for i in 1..=count {
            let timestamp = format!("{:.2}", (i as f64) * step);
            let frame_path = output_dir.join(format!("frame_{i:02}.jpg"));

            let status = tokio::process::Command::new("ffmpeg")
                .arg("-y")
                .arg("-ss")
                .arg(&timestamp)
                .arg("-i")
                .arg(video_path)
                .arg("-vframes")
                .arg("1")
                .arg("-q:v")
                .arg("2")
                .arg(&frame_path)
                .output()
                .await
                .map_err(|err| {
                    ProcessingError::FfmpegError(format!(
                        "Failed to run ffmpeg frame extraction: {err}"
                    ))
                })?;

            if status.status.success() && frame_path.exists() {
                tracing::debug!(
                    frame = %frame_path.display(),
                    exit_status = %status.status,
                    "Extracted sample frame"
                );
                frame_paths.push(frame_path);
            } else {
                tracing::warn!(
                    frame = %frame_path.display(),
                    exit_status = %status.status,
                    stderr = %String::from_utf8_lossy(&status.stderr).trim(),
                    "Frame extraction failed"
                );
            }
        }

        // If no frames could be extracted at timestamps (e.g. very short clip), extract frame at 0.0s
        if frame_paths.is_empty() {
            let fallback_frame = output_dir.join("frame_fallback.jpg");
            match tokio::process::Command::new("ffmpeg")
                .arg("-y")
                .arg("-i")
                .arg(video_path)
                .arg("-vframes")
                .arg("1")
                .arg("-q:v")
                .arg("2")
                .arg(&fallback_frame)
                .status()
                .await
            {
                Ok(status) if status.success() => {
                    tracing::debug!(exit_status = %status, "Extracted fallback frame at 0.0s");
                }
                Ok(status) => {
                    tracing::warn!(
                        exit_status = %status,
                        stderr = "see ffmpeg output",
                        "Fallback frame extraction returned non-zero exit status"
                    );
                }
                Err(err) => {
                    tracing::warn!(error = %err, "Fallback frame extraction failed to execute ffmpeg");
                }
            }
            if fallback_frame.exists() {
                frame_paths.push(fallback_frame);
            }
        }

        tracing::debug!(
            extracted_count = frame_paths.len(),
            "Extracted sample frames"
        );
        Ok(frame_paths)
    }

    /// Compresses the video to 720p and segments it into modern fMP4 HLS (.m4s) chunks and playlist.
    #[tracing::instrument(skip(output_dir), fields(video = ?video_path))]
    pub async fn transcode_to_hls_fmp4(
        video_path: &Path,
        output_dir: &Path,
    ) -> Result<HlsArtifacts, ProcessingError> {
        fs::create_dir_all(output_dir).await?;
        let probe = Self::probe_video(video_path).await?;

        let playlist_path = output_dir.join("playlist.m3u8");
        let init_segment_path = output_dir.join("init.mp4");
        let segment_pattern = output_dir.join("segment_%03d.m4s");
        let thumbnail_path = output_dir.join("thumbnail.jpg");

        // Scale the long edge to 720 px, same orientation rule as the HLS
        // encode below. A full-resolution 4K frame as JPEG q=2 would waste
        // hundreds of KB of storage/quota for a card-sized poster.
        let scale_filter = "scale='if(gt(ih,iw),720,-2)':'if(gt(ih,iw),-2,720)'";

        // 1. Generate poster thumbnail at the middle of the video
        let thumb_time = format!("{:.2}", (probe.duration_seconds / 2.0).max(0.0));
        let thumb_status = tokio::process::Command::new("ffmpeg")
            .arg("-y")
            .arg("-ss")
            .arg(&thumb_time)
            .arg("-i")
            .arg(video_path)
            .arg("-vframes")
            .arg("1")
            .arg("-vf")
            .arg(scale_filter)
            .arg("-q:v")
            .arg("4")
            .arg(&thumbnail_path)
            .output()
            .await
            .map_err(|err| {
                ProcessingError::FfmpegError(format!("Failed to generate thumbnail: {err}"))
            })?;

        if !thumb_status.status.success() {
            tracing::warn!(
                exit_status = %thumb_status.status,
                stderr = %String::from_utf8_lossy(&thumb_status.stderr).trim(),
                "Thumbnail generation returned non-zero code, checking fallback"
            );
        } else {
            tracing::debug!(exit_status = %thumb_status.status, "Thumbnail generated");
        }

        // 2. Transcode to 720p fMP4 HLS segments
        // Scale proportionally: if height > width (portrait 9:16), width is 720, height is proportional.
        // If landscape (16:9), height is 720, width is proportional.
        let output = tokio::process::Command::new("ffmpeg")
            .arg("-y")
            .arg("-i")
            .arg(video_path)
            .arg("-vf")
            .arg(scale_filter)
            .arg("-c:v")
            .arg("libx264")
            .arg("-preset")
            .arg("fast")
            .arg("-crf")
            .arg("23")
            .arg("-profile:v")
            .arg("main")
            .arg("-c:a")
            .arg("aac")
            .arg("-b:a")
            .arg("128k")
            .arg("-ar")
            .arg("44100")
            .arg("-hls_time")
            .arg("4")
            .arg("-hls_playlist_type")
            .arg("vod")
            .arg("-hls_segment_type")
            .arg("fmp4")
            .arg("-hls_fmp4_init_filename")
            .arg("init.mp4")
            .arg("-hls_segment_filename")
            .arg(&segment_pattern)
            .arg(&playlist_path)
            .output()
            .await
            .map_err(|err| {
                ProcessingError::FfmpegError(format!("Failed to run ffmpeg transcoding: {err}"))
            })?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            tracing::error!(
                exit_status = %output.status,
                stderr = %stderr.trim(),
                "FFmpeg transcoding failed"
            );
            return Err(ProcessingError::FfmpegError(format!(
                "FFmpeg transcoding failed: {stderr}"
            )));
        }

        tracing::debug!(exit_status = %output.status, "FFmpeg transcoding finished successfully");

        // Scan directory for all generated .m4s segments
        let mut media_segments = Vec::new();
        let mut entries = fs::read_dir(output_dir).await?;
        while let Some(entry) = entries.next_entry().await? {
            let path = entry.path();
            if let Some(ext) = path.extension() {
                if ext == "m4s" {
                    media_segments.push(path);
                }
            }
        }
        media_segments.sort();

        tracing::info!(
            segments_count = media_segments.len(),
            playlist = ?playlist_path,
            init_segment = ?init_segment_path,
            "Completed 720p fMP4 HLS transcoding"
        );

        Ok(HlsArtifacts {
            playlist_path,
            init_segment_path,
            media_segments,
            thumbnail_path,
            duration_seconds: probe.duration_seconds.round() as i64,
        })
    }
}
