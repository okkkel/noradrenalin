use aws_config::BehaviorVersion;
use aws_sdk_s3::{
    Client,
    config::{Credentials, Region},
    primitives::ByteStream,
    types::{CompletedMultipartUpload, CompletedPart},
};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::fs::File;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;

use crate::core::config::Config;
use crate::core::error::ProcessingError;

const LOCAL_MULTIPART_PREFIX: &str = ".multipart";
const PRESIGN_EXPIRES_SECS: u64 = 3600;

/// Client abstraction for interacting with Cloudflare R2 (via AWS S3 API)
/// with graceful local-filesystem fallback for offline or local testing.
#[derive(Clone)]
pub struct R2Client {
    client: Option<Client>,
    bucket: String,
    endpoint_url: Option<String>,
    public_url_prefix: String,
    local_media_base_url: String,
    local_storage_root: PathBuf,
}

#[derive(Debug, Clone)]
pub struct CompletedUploadPart {
    pub part_number: i32,
    pub etag: String,
}

impl R2Client {
    /// Initializes an R2Client instance from the application configuration.
    pub async fn new(config: &Config) -> Self {
        let is_configured = config.r2_endpoint_url.is_some()
            && config.r2_access_key_id.is_some()
            && config.r2_secret_access_key.is_some();

        let client = if is_configured {
            let endpoint_url = config.r2_endpoint_url.as_ref().unwrap();
            let access_key = config.r2_access_key_id.as_ref().unwrap();
            let secret_key = config.r2_secret_access_key.as_ref().unwrap();

            let credentials = Credentials::new(
                access_key.clone(),
                secret_key.clone(),
                None,
                None,
                "r2_credentials",
            );

            let base_config = aws_config::defaults(BehaviorVersion::latest())
                .endpoint_url(endpoint_url)
                .region(Region::new("auto"))
                .credentials_provider(credentials)
                .load()
                .await;

            // Derive the S3-specific config and force path-style addressing
            // so the bucket ends up in the path (Moto/MinIO compatible).
            let s3_config = aws_sdk_s3::config::Builder::from(&base_config)
                .force_path_style(true)
                .build();

            tracing::info!(
                bucket = %config.r2_bucket_name,
                endpoint = %endpoint_url,
                "Initialized Cloudflare R2 client via S3 SDK"
            );

            Some(Client::from_conf(s3_config))
        } else {
            // Distinguish "intentionally unset" (all three None) from a
            // misconfigured partial setup so operators notice typos.
            let set_count = [
                config.r2_endpoint_url.is_some(),
                config.r2_access_key_id.is_some(),
                config.r2_secret_access_key.is_some(),
            ]
            .iter()
            .filter(|b| **b)
            .count();
            if set_count > 0 && set_count < 3 {
                tracing::warn!(
                    set = set_count,
                    "R2 storage configuration is partial ({} of 3 required fields set); \
                     falling back to local storage. Set all of R2_ENDPOINT_URL, \
                     R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY to enable remote storage.",
                    set_count
                );
            } else {
                tracing::info!("R2 credentials not set; running in local storage fallback mode");
            }
            None
        };

        Self {
            client,
            bucket: config.r2_bucket_name.clone(),
            endpoint_url: config.r2_endpoint_url.clone(),
            public_url_prefix: config
                .r2_public_url_prefix
                .trim_end_matches('/')
                .to_string(),
            // `LOCAL_MEDIA_BASE_URL` normally arrives pre-filled from
            // `Config::from_env`; the port-based fallback keeps direct
            // `Config` constructions (tests, embedders) working.
            local_media_base_url: if config.local_media_base_url.trim().is_empty() {
                format!("http://localhost:{}/media", config.port)
            } else {
                config
                    .local_media_base_url
                    .trim_end_matches('/')
                    .to_string()
            },
            local_storage_root: config.storage_dir.clone(),
        }
    }

    pub fn is_remote(&self) -> bool {
        self.client.is_some()
    }

    pub fn local_storage_root(&self) -> &Path {
        &self.local_storage_root
    }

    /// Base URL for public media links in local-fallback mode
    /// (no trailing slash, e.g. `http://localhost:8000/media`).
    pub fn local_media_base_url(&self) -> &str {
        &self.local_media_base_url
    }

    /// Fetches an object from R2/S3 and streams it to a local destination file.
    #[tracing::instrument(skip(self), fields(bucket = %self.bucket, key = %key, destination = ?destination))]
    pub async fn download_file(
        &self,
        key: &str,
        destination: &Path,
    ) -> Result<(), ProcessingError> {
        if let Some(parent) = destination.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }

        if let Some(client) = &self.client {
            tracing::debug!("Downloading object from R2 bucket");
            let mut response = client
                .get_object()
                .bucket(&self.bucket)
                .key(key)
                .send()
                .await
                .map_err(|err| {
                    ProcessingError::DownloadFailed(format!(
                        "Failed to download key '{key}' from bucket '{}': {err}",
                        self.bucket
                    ))
                })?;

            let mut out_file = File::create(destination).await?;
            while let Some(chunk) = response.body.next().await {
                let data = chunk.map_err(|err| {
                    ProcessingError::DownloadFailed(format!("Error reading stream chunks: {err}"))
                })?;
                out_file.write_all(&data).await?;
            }
            out_file.flush().await?;
            tracing::debug!("Successfully downloaded object from R2");
        } else {
            let local_candidate = self.local_storage_root.join(key);
            if local_candidate.exists() {
                tokio::fs::copy(&local_candidate, destination).await?;
                tracing::debug!(candidate = ?local_candidate, "Copied local mock file to destination");
            } else {
                return Err(ProcessingError::DownloadFailed(format!(
                    "Local mock file not found for key: '{key}' (checked: {local_candidate:?})"
                )));
            }
        }

        Ok(())
    }

    /// Uploads a local file to Cloudflare R2/S3 with appropriate MIME type.
    #[tracing::instrument(skip(self), fields(bucket = %self.bucket, key = %key, source = ?source, content_type = %content_type))]
    pub async fn upload_file(
        &self,
        key: &str,
        source: &Path,
        content_type: &str,
    ) -> Result<(), ProcessingError> {
        if let Some(client) = &self.client {
            let body = ByteStream::from_path(source).await.map_err(|err| {
                ProcessingError::UploadFailed(format!(
                    "Failed to read file from '{source:?}': {err}"
                ))
            })?;

            client
                .put_object()
                .bucket(&self.bucket)
                .key(key)
                .content_type(content_type)
                // HLS artifacts are immutable (path contains the video UUID),
                // so Cloudflare can cache them for a year. Without this header
                // every playlist/segment request would hit R2 and burn Class B
                // reads of the free tier.
                .cache_control("public, max-age=31536000, immutable")
                .body(body)
                .send()
                .await
                .map_err(|err| {
                    ProcessingError::UploadFailed(format!(
                        "Failed to put object '{key}' into bucket '{}': {err}",
                        self.bucket
                    ))
                })?;

            tracing::debug!("Successfully uploaded file to R2");
        } else {
            let target_path = self.local_storage_root.join(key);
            if let Some(parent) = target_path.parent() {
                tokio::fs::create_dir_all(parent).await?;
            }
            tokio::fs::copy(source, &target_path).await?;
            tracing::debug!(target = ?target_path, "Stored file to local storage path");
        }

        Ok(())
    }

    /// Deletes an object from Cloudflare R2/S3 (e.g. after processing the original raw video).
    #[tracing::instrument(skip(self), fields(bucket = %self.bucket, key = %key))]
    pub async fn delete_file(&self, key: &str) -> Result<(), ProcessingError> {
        if let Some(client) = &self.client {
            client
                .delete_object()
                .bucket(&self.bucket)
                .key(key)
                .send()
                .await
                .map_err(|err| {
                    ProcessingError::UploadFailed(format!(
                        "Failed to delete object '{key}' from bucket '{}': {err}",
                        self.bucket
                    ))
                })?;

            tracing::debug!("Deleted raw object from R2");
        } else {
            let local_candidate = self.local_storage_root.join(key);
            if local_candidate.exists() {
                match tokio::fs::remove_file(&local_candidate).await {
                    Ok(()) => {
                        tracing::debug!(candidate = ?local_candidate, "Removed local mock raw file")
                    }
                    Err(err) => tracing::warn!(
                        candidate = ?local_candidate,
                        error = %err,
                        "Failed to remove local mock raw file"
                    ),
                }
            }
        }

        Ok(())
    }

    /// Deletes every stored object under `prefix` (recursively for local dirs).
    ///
    /// Used by the upload-failure cleanup: a terminally failed/rejected video
    /// leaves partially uploaded HLS artifacts under `videos/{id}/` which must
    /// disappear together with the database row. Returns the number of deleted
    /// objects (local mode: `1` when a directory existed and was removed).
    ///
    /// A missing prefix is not an error (`Ok(0)` semantics); real storage
    /// failures are reported so callers can log them.
    #[tracing::instrument(skip(self), fields(bucket = %self.bucket, prefix = %prefix))]
    pub async fn delete_prefix(&self, prefix: &str) -> Result<u64, ProcessingError> {
        if let Some(client) = &self.client {
            let mut deleted = 0u64;
            let mut continuation_token: Option<String> = None;

            loop {
                let mut request = client.list_objects_v2().bucket(&self.bucket).prefix(prefix);
                if let Some(token) = &continuation_token {
                    request = request.continuation_token(token.clone());
                }

                let response = request.send().await.map_err(|err| {
                    ProcessingError::UploadFailed(format!(
                        "Failed to list objects under '{prefix}' in bucket '{}': {err}",
                        self.bucket
                    ))
                })?;

                for object in response.contents() {
                    if let Some(key) = object.key() {
                        client
                            .delete_object()
                            .bucket(&self.bucket)
                            .key(key)
                            .send()
                            .await
                            .map_err(|err| {
                                ProcessingError::UploadFailed(format!(
                                    "Failed to delete object '{key}' from bucket '{}': {err}",
                                    self.bucket
                                ))
                            })?;
                        deleted += 1;
                    }
                }

                let is_truncated = response.is_truncated().unwrap_or(false);
                if !is_truncated {
                    break;
                }
                continuation_token = response.next_continuation_token().map(str::to_string);
            }

            if deleted > 0 {
                tracing::debug!(deleted = %deleted, "Deleted objects under prefix from R2");
            }
            Ok(deleted)
        } else {
            let local_dir = self.local_storage_root.join(prefix);
            match tokio::fs::remove_dir_all(&local_dir).await {
                Ok(()) => {
                    tracing::debug!(dir = ?local_dir, "Removed local prefix directory");
                    Ok(1)
                }
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(0),
                Err(err) => Err(ProcessingError::UploadFailed(format!(
                    "Failed to remove local prefix directory '{}': {err}",
                    local_dir.display()
                ))),
            }
        }
    }

    /// Starts a multipart upload. In local mode returns a synthetic upload id.
    #[tracing::instrument(
        skip(self),
        fields(
            bucket = %self.bucket,
            endpoint = ?self.endpoint_url,
            key = %key,
            content_type = %content_type
        )
    )]
    pub async fn create_multipart_upload(
        &self,
        key: &str,
        content_type: &str,
    ) -> Result<String, ProcessingError> {
        if let Some(client) = &self.client {
            tracing::debug!(
                bucket = %self.bucket,
                endpoint = ?self.endpoint_url,
                key = %key,
                content_type = %content_type,
                "Sending CreateMultipartUpload request"
            );
            let response = client
                .create_multipart_upload()
                .bucket(&self.bucket)
                .key(key)
                .content_type(content_type)
                .send()
                .await
                .map_err(|err| {
                    tracing::error!(
                        bucket = %self.bucket,
                        endpoint = ?self.endpoint_url,
                        key = %key,
                        content_type = %content_type,
                        error_display = %err,
                        error_debug = ?err,
                        "CreateMultipartUpload request failed"
                    );
                    ProcessingError::UploadFailed(format!(
                        "CreateMultipartUpload failed for '{key}': {err}"
                    ))
                })?;

            response.upload_id.ok_or_else(|| {
                tracing::error!(
                    bucket = %self.bucket,
                    endpoint = ?self.endpoint_url,
                    key = %key,
                    "CreateMultipartUpload succeeded without an upload ID"
                );
                ProcessingError::UploadFailed("CreateMultipartUpload returned no upload_id".into())
            })
        } else {
            let upload_id = Uuid::new_v4().to_string();
            let parts_dir = self.local_multipart_dir(&upload_id);
            tokio::fs::create_dir_all(&parts_dir).await?;
            Ok(upload_id)
        }
    }

    /// Presigns an UploadPart URL (R2) or returns a local backend PUT path marker.
    /// Local URLs are relative paths consumed by the frontend against the API host.
    pub async fn presign_upload_part(
        &self,
        key: &str,
        upload_id: &str,
        part_number: i32,
        session_id: &str,
    ) -> Result<String, ProcessingError> {
        if let Some(client) = &self.client {
            let presigned = client
                .upload_part()
                .bucket(&self.bucket)
                .key(key)
                .upload_id(upload_id)
                .part_number(part_number)
                .presigned(
                    aws_sdk_s3::presigning::PresigningConfig::expires_in(Duration::from_secs(
                        PRESIGN_EXPIRES_SECS,
                    ))
                    .map_err(|err| {
                        ProcessingError::UploadFailed(format!("Invalid presign config: {err}"))
                    })?,
                )
                .await
                .map_err(|err| {
                    ProcessingError::UploadFailed(format!(
                        "Failed to presign UploadPart {part_number} for '{key}': {err}"
                    ))
                })?;

            Ok(presigned.uri().to_string())
        } else {
            Ok(format!(
                "/api/videos/upload/local/{session_id}/{part_number}"
            ))
        }
    }

    /// Presigns a single-object `PutObject` URL (used for comment images).
    ///
    /// Returns `Ok(Some(url))` when R2/S3 is configured. In local fallback mode
    /// there is no remote URL to presign: returns `Ok(None)` and callers route
    /// the upload through a local endpoint instead.
    #[tracing::instrument(skip(self), fields(bucket = %self.bucket, key = %key, content_type = %content_type))]
    pub async fn presign_put_object(
        &self,
        key: &str,
        content_type: &str,
    ) -> Result<Option<String>, ProcessingError> {
        let Some(client) = &self.client else {
            tracing::debug!("R2 not configured; local upload endpoint must be used instead");
            return Ok(None);
        };

        let presigned = client
            .put_object()
            .bucket(&self.bucket)
            .key(key)
            .content_type(content_type)
            .presigned(
                aws_sdk_s3::presigning::PresigningConfig::expires_in(Duration::from_secs(
                    PRESIGN_EXPIRES_SECS,
                ))
                .map_err(|err| {
                    ProcessingError::UploadFailed(format!("Invalid presign config: {err}"))
                })?,
            )
            .await
            .map_err(|err| {
                ProcessingError::UploadFailed(format!(
                    "Failed to presign PutObject for '{key}': {err}"
                ))
            })?;

        Ok(Some(presigned.uri().to_string()))
    }

    /// Stores one part for a local multipart upload and returns a synthetic ETag.
    pub async fn store_local_part(
        &self,
        upload_id: &str,
        part_number: i32,
        bytes: &[u8],
    ) -> Result<String, ProcessingError> {
        let parts_dir = self.local_multipart_dir(upload_id);
        tokio::fs::create_dir_all(&parts_dir).await?;
        let part_path = parts_dir.join(format!("part_{part_number:05}"));
        tokio::fs::write(&part_path, bytes).await?;
        let etag = format!("\"local-part-{part_number}-{}\"", bytes.len());
        Ok(etag)
    }

    /// Completes a multipart upload (R2 CompleteMultipartUpload or local concatenate).
    pub async fn complete_multipart_upload(
        &self,
        key: &str,
        upload_id: &str,
        parts: &[CompletedUploadPart],
    ) -> Result<(), ProcessingError> {
        if let Some(client) = &self.client {
            let mut completed_parts = Vec::with_capacity(parts.len());
            for part in parts {
                let completed = CompletedPart::builder()
                    .part_number(part.part_number)
                    .e_tag(part.etag.clone())
                    .build();
                completed_parts.push(completed);
            }

            let multipart = CompletedMultipartUpload::builder()
                .set_parts(Some(completed_parts))
                .build();

            client
                .complete_multipart_upload()
                .bucket(&self.bucket)
                .key(key)
                .upload_id(upload_id)
                .multipart_upload(multipart)
                .send()
                .await
                .map_err(|err| {
                    ProcessingError::UploadFailed(format!(
                        "CompleteMultipartUpload failed for '{key}': {err}"
                    ))
                })?;
            Ok(())
        } else {
            let parts_dir = self.local_multipart_dir(upload_id);
            let target_path = self.local_storage_root.join(key);
            if let Some(parent) = target_path.parent() {
                tokio::fs::create_dir_all(parent).await?;
            }

            let mut sorted = parts.to_vec();
            sorted.sort_by_key(|p| p.part_number);

            let mut out = File::create(&target_path).await?;
            for part in sorted {
                let part_path = parts_dir.join(format!("part_{:05}", part.part_number));
                if !part_path.exists() {
                    return Err(ProcessingError::UploadFailed(format!(
                        "Missing local part file for part {}",
                        part.part_number
                    )));
                }
                let mut file = File::open(&part_path).await?;
                let mut buf = Vec::new();
                file.read_to_end(&mut buf).await?;
                out.write_all(&buf).await?;
            }
            out.flush().await?;

            if let Err(err) = tokio::fs::remove_dir_all(&parts_dir).await {
                tracing::warn!(
                    dir = ?parts_dir,
                    error = %err,
                    "Failed to clean up local multipart parts directory"
                );
            }
            Ok(())
        }
    }

    pub async fn abort_multipart_upload(
        &self,
        key: &str,
        upload_id: &str,
    ) -> Result<(), ProcessingError> {
        if let Some(client) = &self.client {
            client
                .abort_multipart_upload()
                .bucket(&self.bucket)
                .key(key)
                .upload_id(upload_id)
                .send()
                .await
                .map_err(|err| {
                    ProcessingError::UploadFailed(format!(
                        "AbortMultipartUpload failed for '{key}': {err}"
                    ))
                })?;
        } else {
            let parts_dir = self.local_multipart_dir(upload_id);
            if let Err(err) = tokio::fs::remove_dir_all(&parts_dir).await {
                tracing::warn!(
                    dir = ?parts_dir,
                    error = %err,
                    "Failed to remove local multipart parts directory"
                );
            }
        }
        Ok(())
    }

    /// Builds the public URL for a stored object key in the active storage mode.
    ///
    /// - **remote** (`is_remote()`): `{R2_PUBLIC_URL_PREFIX}/{key}`.
    /// - **local fallback**: `{LOCAL_MEDIA_BASE_URL}/{key}`, served through the
    ///   `/media/videos` static mount. The R2 prefix is deliberately ignored in
    ///   local mode (the legacy value points at the Compose/Moto stack at
    ///   `:9200`, which never serves the `storage/videos` artifacts).
    pub fn public_url(&self, key: &str) -> String {
        let base = if self.is_remote() {
            &self.public_url_prefix
        } else {
            &self.local_media_base_url
        };
        format!("{}/{}", base, key.trim_start_matches('/'))
    }

    fn local_multipart_dir(&self, upload_id: &str) -> PathBuf {
        self.local_storage_root
            .join(LOCAL_MULTIPART_PREFIX)
            .join(upload_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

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
            r2_public_url_prefix: "https://pub.swipe.dev".to_string(),
            local_media_base_url: "http://localhost:8000/media".to_string(),
            moderation_nsfw_model_path: None,
            moderation_violence_model_path: None,
            moderation_nsfw_threshold: 0.6,
            moderation_violence_threshold: 0.6,
            moderation_allow_fallback: false,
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

    /// Local fallback mode: URLs must resolve through the `/media` mount and
    /// must ignore the (legacy, Moto-pointing) `R2_PUBLIC_URL_PREFIX`.
    #[tokio::test]
    async fn test_r2_client_public_url_local_mode() {
        let client = R2Client::new(&test_config()).await;
        assert!(!client.is_remote());

        assert_eq!(
            client.public_url("videos/123/playlist.m3u8"),
            "http://localhost:8000/media/videos/123/playlist.m3u8"
        );
        assert_eq!(
            client.public_url("/videos/123/thumbnail.jpg"),
            "http://localhost:8000/media/videos/123/thumbnail.jpg"
        );
    }

    /// Remote mode keeps using the R2 public prefix.
    #[tokio::test]
    async fn test_r2_client_public_url_remote_mode() {
        let mut config = test_config();
        config.r2_endpoint_url = Some("https://account.r2.cloudflarestorage.com".to_string());
        config.r2_access_key_id = Some("key".to_string());
        config.r2_secret_access_key = Some("secret".to_string());

        let client = R2Client::new(&config).await;
        assert!(client.is_remote());

        assert_eq!(
            client.public_url("videos/123/playlist.m3u8"),
            "https://pub.swipe.dev/videos/123/playlist.m3u8"
        );
        assert_eq!(
            client.public_url("/videos/123/thumbnail.jpg"),
            "https://pub.swipe.dev/videos/123/thumbnail.jpg"
        );
    }

    /// `delete_prefix` removes a whole local directory tree and reports a
    /// missing prefix as zero (idempotent cleanup building block).
    #[tokio::test]
    async fn test_r2_client_delete_prefix_local_mode() {
        let mut config = test_config();
        let root = std::env::temp_dir().join(format!("swipe-r2-delete-{}", Uuid::new_v4()));
        config.storage_dir = root.clone();
        let client = R2Client::new(&config).await;

        let video_dir = root.join("videos").join("abc");
        tokio::fs::create_dir_all(&video_dir).await.unwrap();
        tokio::fs::write(video_dir.join("playlist.m3u8"), b"#EXTM3U")
            .await
            .unwrap();

        assert_eq!(client.delete_prefix("videos/abc").await.unwrap(), 1);
        assert!(!video_dir.exists());
        assert_eq!(
            client.delete_prefix("videos/abc").await.unwrap(),
            0,
            "a second call is a no-op"
        );

        tokio::fs::remove_dir_all(&root).await.unwrap();
    }

    /// An empty `LOCAL_MEDIA_BASE_URL` falls back to the configured port; a
    /// trailing slash must never produce double slashes.
    #[tokio::test]
    async fn test_r2_client_local_media_base_trailing_slash_and_fallback() {
        let mut config = test_config();
        config.port = 9000;
        config.local_media_base_url = "http://localhost:9000/media/".to_string();
        let client = R2Client::new(&config).await;
        assert_eq!(client.local_media_base_url(), "http://localhost:9000/media");
        assert_eq!(
            client.public_url("videos/1/playlist.m3u8"),
            "http://localhost:9000/media/videos/1/playlist.m3u8"
        );

        let mut config = test_config();
        config.port = 9100;
        config.local_media_base_url = String::new();
        let client = R2Client::new(&config).await;
        assert_eq!(
            client.public_url("videos/1/playlist.m3u8"),
            "http://localhost:9100/media/videos/1/playlist.m3u8"
        );
    }
}
