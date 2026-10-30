/// Capacity of the in-process video processing queue (see `main.rs`).
///
/// Absorbs short upload bursts without unbounded memory growth; producers
/// surface `UploadError::QueueFull` once the channel is saturated.
pub const PROCESSING_QUEUE_CAPACITY: usize = 100;

#[cfg(feature = "moderation")]
pub mod moderation;
pub mod service;
pub mod transcoder;
pub mod worker;

#[allow(unused_imports)]
pub use service::process_video_pipeline;
#[allow(unused_imports)]
pub use worker::start_processing_worker;
