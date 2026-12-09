use uuid::Uuid;

use super::super::error::ChatError;
use super::super::repository;
use super::super::types::{MessageDto, ReceiptStatus, ServerFrame};
use crate::core::config::AppState;

/// Sends a `receipt` frame for `message` to all members except `by`.
///
/// (Fan-out of receipt notifications to conversation members.)
pub(crate) async fn notify_receipt(
    state: &AppState,
    message: &MessageDto,
    by: Uuid,
    status: ReceiptStatus,
) -> Result<(), ChatError> {
    let members = repository::conversation_member_ids(&state.db, &message.conversation_id).await?;
    for member in members {
        if member == by {
            continue;
        }
        state.chat_hub.send_to_user(
            member,
            ServerFrame::Receipt {
                message_id: message.id.clone(),
                user_id: by.to_string(),
                status,
            },
        );
    }
    Ok(())
}
