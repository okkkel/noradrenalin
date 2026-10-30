//! Shared validation helpers used by more than one feature.

/// Escapes the special characters of a SQL `LIKE` pattern (`%`, `_`, `\`)
/// so that user input is matched literally when wrapped in `%...%`.
pub fn escape_like(input: &str) -> String {
    input
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

/// Maximum accepted length of a user-supplied media URL (`avatarUrl`,
/// `bannerUrl`, comment `imageUrl`).
///
/// The value is checked as byte length: media URLs are ASCII in practice, so
/// this matches the "≤ 512 characters" wording of the frozen contracts.
pub const MAX_MEDIA_URL_CHARS: usize = 512;

/// Normalizes a user-supplied media URL.
///
/// Accepted: absolute `http(s)://` URLs or relative `/…` paths, at most
/// [`MAX_MEDIA_URL_CHARS`] bytes. An empty (or whitespace-only) string clears
/// the value (`Ok(None)`); anything else is a validation error carrying a
/// client-facing message. `label` names the field in the error
/// ("Avatar"/"Banner"/"Image").
///
/// Extracted from the users feature (wave 2 avatar/banner validation) so the
/// comment image URL follows exactly the same rules.
pub fn normalize_media_url(raw: &str, label: &str) -> Result<Option<String>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.len() > MAX_MEDIA_URL_CHARS
        || !(trimmed.starts_with("https://")
            || trimmed.starts_with("http://")
            || trimmed.starts_with('/'))
    {
        return Err(format!(
            "{label} URL must be an absolute http(s) URL or a relative path"
        ));
    }
    Ok(Some(trimmed.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn media_urls_accept_absolute_and_relative_paths() {
        assert_eq!(
            normalize_media_url("  https://cdn.example.com/a.png ", "Avatar").unwrap(),
            Some("https://cdn.example.com/a.png".to_string())
        );
        assert_eq!(
            normalize_media_url("http://localhost:8000/media/comments/u/x.jpg", "Image").unwrap(),
            Some("http://localhost:8000/media/comments/u/x.jpg".to_string())
        );
        assert_eq!(
            normalize_media_url("/media/comments/u/x.jpg", "Image").unwrap(),
            Some("/media/comments/u/x.jpg".to_string())
        );
        assert_eq!(normalize_media_url("", "Image").unwrap(), None);
        assert_eq!(normalize_media_url("   ", "Image").unwrap(), None);
    }

    #[test]
    fn media_urls_reject_other_schemes_and_oversized_values() {
        for invalid in [
            "javascript:alert(1)",
            "ftp://example.com/a.png",
            "data:image/png;base64,AAAA",
            "relative-without-slash.png",
        ] {
            assert!(
                normalize_media_url(invalid, "Image").is_err(),
                "'{invalid}' must be rejected"
            );
        }

        let too_long = format!("/{}", "a".repeat(MAX_MEDIA_URL_CHARS));
        assert!(normalize_media_url(&too_long, "Image").is_err());
        let at_limit = format!("/{}", "a".repeat(MAX_MEDIA_URL_CHARS - 1));
        assert!(normalize_media_url(&at_limit, "Image").is_ok());
    }
}
