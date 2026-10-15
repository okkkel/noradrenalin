use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum TelemetryEventType {
    View,
    Like,
    Unlike,
    Skip,
    WatchTime,
}

impl TelemetryEventType {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::View => "view",
            Self::Like => "like",
            Self::Unlike => "unlike",
            Self::Skip => "skip",
            Self::WatchTime => "watch_time",
        }
    }
}

impl std::fmt::Display for TelemetryEventType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.as_str())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryEvent {
    /// Optional until auth is wired into the content client.
    #[serde(default)]
    pub user_id: Option<String>,
    pub video_id: String,
    pub event_type: TelemetryEventType,
    #[serde(default)]
    pub watch_time_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryBatchRequest {
    pub events: Vec<TelemetryEvent>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryBatchResponse {
    pub accepted: usize,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_telemetry_event_type_serialization() {
        assert_eq!(
            serde_json::to_string(&TelemetryEventType::View).unwrap(),
            "\"view\""
        );
        assert_eq!(
            serde_json::to_string(&TelemetryEventType::Like).unwrap(),
            "\"like\""
        );
        assert_eq!(
            serde_json::to_string(&TelemetryEventType::Skip).unwrap(),
            "\"skip\""
        );
        assert_eq!(
            serde_json::to_string(&TelemetryEventType::WatchTime).unwrap(),
            "\"watch_time\""
        );

        let de: TelemetryEventType = serde_json::from_str("\"watch_time\"").unwrap();
        assert_eq!(de, TelemetryEventType::WatchTime);
    }

    #[test]
    fn test_telemetry_event_camel_case_deserialize() {
        let json = r#"{
            "videoId": "video-berlin-kickflip",
            "eventType": "like",
            "watchTimeMs": 1200
        }"#;
        let event: TelemetryEvent = serde_json::from_str(json).unwrap();
        assert_eq!(event.video_id, "video-berlin-kickflip");
        assert_eq!(event.event_type, TelemetryEventType::Like);
        assert_eq!(event.watch_time_ms, Some(1200));
        assert!(event.user_id.is_none());
    }
}
