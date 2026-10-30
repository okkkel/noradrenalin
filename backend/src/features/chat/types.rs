//! Chat wire types: WebSocket frames, REST DTOs and the message model.
//!
//! Frozen contract (agent C, wave 1) — kept in sync with `CONTRACTS.md`:
//!
//! Client → server frames:
//! `{ "type": "send", "conversationId", "kind": "text"|"video", "body?", "videoId?" }`,
//! `{ "type": "delivered", "messageId" }`, `{ "type": "read", "messageId" }`,
//! `{ "type": "ping" }`.
//!
//! Server → client frames:
//! `{ "type": "message", "message": {…} }`,
//! `{ "type": "receipt", "messageId", "userId", "status": "delivered"|"read" }`,
//! `{ "type": "pong" }`, `{ "type": "error", "code", "message" }`.
//!
//! Wave 2 (agent C1) adds one **additive** server frame:
//! `{ "type": "conversations-changed" }` — a lightweight hint that the user's
//! conversation list changed (new 1:1 conversation or new message in one of
//! their conversations); clients re-fetch `GET /api/chat/conversations`.
//! Existing frames are unchanged.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::features::content::types::VideoAuthor;

/// Maximum length of a text message body in characters (wave 3).
///
/// The wave-2 contract reserved 4000 characters for the E2E wave; the limit is
/// raised to 8192 so E2E envelopes (`enc:v1:…`, the body the server stores)
/// still fit comfortably. The server validates the limit only — bodies are
/// opaque and never parsed or logged.
pub const MAX_MESSAGE_CHARS: usize = 8192;

/// A frame sent by the chat client over the WebSocket.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientFrame {
    /// Sends a text or video message into a conversation.
    Send {
        #[serde(rename = "conversationId")]
        conversation_id: String,
        kind: String,
        body: Option<String>,
        #[serde(rename = "videoId")]
        video_id: Option<String>,
    },
    /// Acknowledges the delivery of a received message.
    Delivered {
        #[serde(rename = "messageId")]
        message_id: String,
    },
    /// Marks a received message as read (implies delivered).
    Read {
        #[serde(rename = "messageId")]
        message_id: String,
    },
    /// Application-level keep-alive.
    Ping,
}

/// Delivery state carried by receipt frames.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReceiptStatus {
    Delivered,
    Read,
}

impl ReceiptStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Delivered => "delivered",
            Self::Read => "read",
        }
    }
}

/// A frame pushed by the server to all sockets of one user.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerFrame {
    /// A new (or previously missed) message.
    Message { message: MessageDto },
    /// A receipt transition of one of the user's own messages.
    Receipt {
        #[serde(rename = "messageId")]
        message_id: String,
        #[serde(rename = "userId")]
        user_id: String,
        status: ReceiptStatus,
    },
    /// Wave-2 additive hint: the conversation list of the user changed (new
    /// conversation or new message). Clients re-fetch `GET /api/chat/conversations`;
    /// the frame carries no payload.
    #[serde(rename = "conversations-changed")]
    ConversationsChanged,
    /// Reply to a client `ping`.
    Pong,
    /// Protocol-level error (bad frame, failed command, …).
    Error { code: String, message: String },
}

impl ServerFrame {
    /// Builds an `error` frame with a stable machine-readable `code`.
    pub fn error(code: &str, message: impl Into<String>) -> Self {
        ServerFrame::Error {
            code: code.to_string(),
            message: message.into(),
        }
    }
}

/// Server-side info about a shared video inside a chat message.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoInfo {
    pub id: String,
    pub title: String,
    pub thumbnail_url: Option<String>,
}

/// Receipt state of one message for the *other* conversation member.
///
/// For messages sent by the viewer this is the recipient's receipt (drives the
/// sent → delivered → read check marks); for received messages it is the
/// viewer's own receipt.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptInfo {
    pub delivered_at: Option<i64>,
    pub read_at: Option<i64>,
}

/// Message DTO returned by `GET /api/chat/conversations/{id}/messages` and
/// embedded in `message` WebSocket frames.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageDto {
    pub id: String,
    pub conversation_id: String,
    pub sender_id: String,
    /// `text` or `video`.
    pub kind: String,
    pub body: Option<String>,
    pub video: Option<VideoInfo>,
    pub created_at: i64,
    pub receipt: ReceiptInfo,
}

/// One entry of `GET /api/chat/conversations`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationDto {
    pub id: String,
    /// The other member of the 1:1 conversation.
    pub peer: VideoAuthor,
    pub last_message: Option<MessageDto>,
    pub unread_count: i64,
}

/// Body of `GET /api/chat/conversations/{id}/messages`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessagesPage {
    /// Oldest first (chronological order for rendering).
    pub messages: Vec<MessageDto>,
    /// Opaque cursor for loading older messages, `null` when exhausted.
    pub next_cursor: Option<String>,
}

/// Body of `POST /api/chat/conversations`.
#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreateConversationRequest {
    /// Id of the other (1:1) conversation member.
    pub user_id: String,
}

/// Body of `POST /api/chat/conversations/{id}/messages` (offline fallback).
#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PostMessageRequest {
    pub kind: String,
    pub body: Option<String>,
    pub video_id: Option<String>,
}

/// Body of `GET /api/chat/conversations/{id}/messages`.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct MessagesQuery {
    pub cursor: Option<String>,
}

/// Query string of `GET /api/chat/ws`.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct WsQuery {
    pub ticket: Option<String>,
}

/// Response of `POST /api/chat/ws-ticket`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WsTicketResponse {
    pub ticket: String,
    pub expires_at: i64,
}

/// Body of `GET /api/chat/unread` (wave 2).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnreadCountResponse {
    /// Total unread messages across all conversations of the viewer.
    pub total: i64,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The wave-2 additive frame must serialize exactly as documented.
    #[test]
    fn test_conversations_changed_frame_wire_tag() {
        let value = serde_json::to_value(ServerFrame::ConversationsChanged).unwrap();
        assert_eq!(
            value,
            serde_json::json!({ "type": "conversations-changed" })
        );
    }

    /// Existing frames keep their frozen wire tags (regression guard).
    #[test]
    fn test_existing_frames_wire_tags() {
        assert_eq!(
            serde_json::to_value(ServerFrame::Pong).unwrap(),
            serde_json::json!({ "type": "pong" })
        );
        assert_eq!(
            serde_json::to_value(ServerFrame::error("bad_request", "nope")).unwrap(),
            serde_json::json!({ "type": "error", "code": "bad_request", "message": "nope" })
        );
    }
}
