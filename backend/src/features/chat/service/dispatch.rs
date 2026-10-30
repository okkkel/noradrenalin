use uuid::Uuid;

use super::messages::send_message;
use super::receipts::{mark_delivered, mark_read};
use super::super::error::ChatError;
use super::super::types::{ClientFrame, ServerFrame};
use crate::core::config::AppState;

/// Handles one decoded client frame from the WebSocket loop.
///
/// Errors are reported back to the sending user as `error` frames; receipts and
/// messages are pushed through the hub like live traffic.
pub async fn handle_client_frame(state: &AppState, user: Uuid, frame: ClientFrame) {
    let outcome = match frame {
        ClientFrame::Ping => {
            state.chat_hub.send_to_user(user, ServerFrame::Pong);
            return;
        }
        ClientFrame::Send {
            conversation_id,
            kind,
            body,
            video_id,
        } => send_message(state, user, &conversation_id, &kind, body, video_id)
            .await
            .map(|_| ()),
        ClientFrame::Delivered { message_id } => mark_delivered(state, user, &message_id).await,
        ClientFrame::Read { message_id } => mark_read(state, user, &message_id).await,
    };

    if let Err(err) = outcome {
        tracing::debug!(
            user_id = %user,
            code = err.ws_code(),
            reason = %err,
            "Chat frame rejected"
        );
        state.chat_hub.send_to_user(user, err.into_server_frame());
    }
}