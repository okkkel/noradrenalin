//! Short-lived, single-use WebSocket tickets.
//!
//! **Single-instance limitation (B13):** consumed-ticket state
//! (`CONSUMED_TICKETS`) is process-local. Deployments with more than one
//! backend instance must move this set to a shared store (DB/Redis) or
//! accept replay across instances.
//!
//! Contract (agent C, wave 1):
//! - `POST /api/chat/ws-ticket` → `{ ticket, expiresAt }`
//! - JWT HS256 signed with `config.ticket_secret()` (falls back to the JWT
//!   secret), same format as the upload SSE tickets plus a `jti`.
//! - Claims `{ sub: <user_id>, scope: "chat", target_id: <user_id>, jti, iat, exp }`;
//!   the connection is user-scoped, so `target_id` mirrors `sub`.
//! - TTL 60 s and **single-use**: the `jti` is consumed (invalidated) in memory
//!   on first verification, replaying the same ticket is rejected.
//! - Tickets are never logged.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation, decode, encode};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::error::ChatError;
use super::types::WsTicketResponse;
use crate::core::config::Config;

/// Frozen ticket TTL for the chat WebSocket connection.
pub const WS_TICKET_TTL_SECS: i64 = 60;

/// Frozen ticket scope for chat WebSocket connections.
pub const SCOPE_CHAT: &str = "chat";

/// Claims of a chat WebSocket ticket (superset of the upload SSE ticket format).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatTicketClaims {
    /// User id the ticket was issued for.
    pub sub: String,
    /// Always `"chat"` for WebSocket tickets.
    pub scope: String,
    /// User-scoped connection: mirrors `sub`.
    pub target_id: String,
    /// Unique ticket id, consumed on first verification (single-use).
    pub jti: String,
    /// Issued-at (Unix seconds).
    pub iat: usize,
    /// Expiration (Unix seconds).
    pub exp: usize,
}

/// `jti → exp` of already-consumed tickets; expired entries are pruned lazily.
static CONSUMED_TICKETS: LazyLock<Mutex<HashMap<String, i64>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// Signs a chat WebSocket ticket for the given user.
pub fn create_ws_ticket(config: &Config, user_id: Uuid) -> Result<WsTicketResponse, ChatError> {
    let now = chrono::Utc::now().timestamp();
    let expires_at = now + WS_TICKET_TTL_SECS;

    let claims = ChatTicketClaims {
        sub: user_id.to_string(),
        scope: SCOPE_CHAT.to_string(),
        target_id: user_id.to_string(),
        jti: Uuid::new_v4().to_string(),
        iat: now as usize,
        exp: expires_at as usize,
    };

    let ticket = encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(config.ticket_secret().as_bytes()),
    )
    .map_err(|err| {
        tracing::error!(error = %err, "Failed to sign chat WebSocket ticket");
        ChatError::Unauthorized("Could not issue WebSocket ticket".to_string())
    })?;

    Ok(WsTicketResponse { ticket, expires_at })
}

/// Verifies signature, expiry and scope of a chat WebSocket ticket.
///
/// Does **not** consume the ticket — [`consume_ws_ticket`] adds the single-use
/// check and is used by the WebSocket endpoint.
pub fn verify_ws_ticket(config: &Config, ticket: &str) -> Result<ChatTicketClaims, ChatError> {
    let mut validation = Validation::new(Algorithm::HS256);
    // The TTL is short, enforce it exactly instead of the 60 s default leeway.
    validation.leeway = 0;
    let claims = decode::<ChatTicketClaims>(
        ticket,
        &DecodingKey::from_secret(config.ticket_secret().as_bytes()),
        &validation,
    )
    .map_err(|err| {
        // Never log the token itself.
        tracing::warn!(kind = ?err.kind(), "Chat WebSocket ticket rejected");
        ChatError::Unauthorized("Invalid or expired WebSocket ticket".to_string())
    })?
    .claims;

    if claims.scope != SCOPE_CHAT {
        tracing::warn!(scope = %claims.scope, "Chat WebSocket ticket has wrong scope");
        return Err(ChatError::Unauthorized(
            "Invalid or expired WebSocket ticket".to_string(),
        ));
    }

    Ok(claims)
}

/// Verifies a ticket and atomically consumes its `jti` (single-use).
pub fn consume_ws_ticket(config: &Config, ticket: &str) -> Result<ChatTicketClaims, ChatError> {
    let claims = verify_ws_ticket(config, ticket)?;

    let now = chrono::Utc::now().timestamp();
    let mut consumed = CONSUMED_TICKETS
        .lock()
        .expect("chat ticket registry mutex poisoned");

    // Lazy cleanup keeps the registry bounded without a background task.
    consumed.retain(|_, exp| *exp > now);

    if consumed.contains_key(&claims.jti) {
        tracing::warn!(user_id = %claims.sub, "Chat WebSocket ticket replay rejected");
        return Err(ChatError::Unauthorized(
            "WebSocket ticket was already used".to_string(),
        ));
    }

    consumed.insert(claims.jti.clone(), claims.exp as i64);
    Ok(claims)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::upload::test_support::test_config;
    use uuid::Uuid;

    #[test]
    fn test_ticket_roundtrip_and_single_use() {
        let config = test_config();
        let user_id = Uuid::new_v4();

        let response = create_ws_ticket(&config, user_id).unwrap();
        assert!(response.expires_at > chrono::Utc::now().timestamp());

        let claims = consume_ws_ticket(&config, &response.ticket).unwrap();
        assert_eq!(claims.sub, user_id.to_string());
        assert_eq!(claims.scope, SCOPE_CHAT);
        assert_eq!(claims.target_id, claims.sub);

        // Replay of a consumed ticket must fail.
        assert!(consume_ws_ticket(&config, &response.ticket).is_err());
    }

    #[test]
    fn test_ticket_rejects_wrong_scope_and_garbage() {
        let config = test_config();
        let now = chrono::Utc::now().timestamp();

        let foreign = ChatTicketClaims {
            sub: Uuid::new_v4().to_string(),
            scope: "upload_events".to_string(),
            target_id: "video".to_string(),
            jti: Uuid::new_v4().to_string(),
            iat: now as usize,
            exp: (now + 60) as usize,
        };
        let ticket = encode(
            &Header::default(),
            &foreign,
            &EncodingKey::from_secret(config.ticket_secret().as_bytes()),
        )
        .unwrap();
        assert!(verify_ws_ticket(&config, &ticket).is_err());

        assert!(verify_ws_ticket(&config, "not-a-jwt").is_err());
    }

    #[test]
    fn test_expired_ticket_is_rejected() {
        let config = test_config();
        let now = chrono::Utc::now().timestamp();

        let expired = ChatTicketClaims {
            sub: Uuid::new_v4().to_string(),
            scope: SCOPE_CHAT.to_string(),
            target_id: "user".to_string(),
            jti: Uuid::new_v4().to_string(),
            iat: (now - 120) as usize,
            exp: (now - 60) as usize,
        };
        let ticket = encode(
            &Header::default(),
            &expired,
            &EncodingKey::from_secret(config.ticket_secret().as_bytes()),
        )
        .unwrap();

        assert!(verify_ws_ticket(&config, &ticket).is_err());
    }
}
