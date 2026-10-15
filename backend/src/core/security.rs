use jsonwebtoken::{DecodingKey, EncodingKey, Header, Validation, decode, encode};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

use crate::core::config::Config;
use crate::core::error::AuthError;

#[derive(Debug, Serialize, Deserialize)]
pub struct Claims {
    pub sub: String,   // User ID
    pub email: String, // E-Mail
    pub exp: usize,    // Expiration timestamp (Unix)
    pub iat: usize,    // Issued At timestamp (Unix)
}

/// Generates an Access Token (JWT) based on ApplicationConfig
pub fn create_access_token(
    user_id: &str,
    email: &str,
    config: &Config,
) -> Result<String, AuthError> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|err| AuthError::SystemTime(err.to_string()))?
        .as_secs() as usize;

    let expires_at = now + (config.jwt_access_expiration_minutes * 60) as usize;

    let claims = Claims {
        sub: user_id.to_string(),
        email: email.to_string(),
        exp: expires_at,
        iat: now,
    };

    let token = encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(config.jwt_secret.as_bytes()),
    )?;

    Ok(token)
}

pub fn validate_access_token(token: &str, config: &Config) -> Result<Claims, AuthError> {
    let token_data = decode::<Claims>(
        token,
        &DecodingKey::from_secret(config.jwt_secret.as_bytes()),
        &Validation::default(),
    )?;

    Ok(token_data.claims)
}

/// Generates a unique Refresh Token (UUIDv4)
pub fn create_refresh_token() -> String {
    Uuid::new_v4().to_string()
}

/// Hashes a raw refresh token using SHA-256 before DB lookup/storage
pub fn hash_token(token: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(token.as_bytes());
    format!("{:x}", hasher.finalize())
}
