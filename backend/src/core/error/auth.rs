use thiserror::Error;

#[derive(Error, Debug)]
pub enum AuthError {
    #[error("Invalid ID token: {0}")]
    InvalidToken(String),

    #[error("Token has expired")]
    TokenExpired,

    #[error("Access forbidden")]
    Forbidden,

    #[error("Invalid or revoked refresh token")]
    InvalidRefreshToken,

    #[error("Invalid email or password")]
    InvalidCredentials,

    #[error("System clock error: {0}")]
    SystemTime(String),
}

// Convert JWT errors into AuthError::InvalidToken(String).
impl From<jsonwebtoken::errors::Error> for AuthError {
    fn from(err: jsonwebtoken::errors::Error) -> Self {
        AuthError::InvalidToken(err.to_string())
    }
}
