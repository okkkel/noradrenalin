mod account;
mod lists;
mod media;
mod profile;
mod settings;

pub use account::*;
pub use lists::*;
pub use media::*;
pub use profile::*;
pub use settings::*;

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    use crate::features::users::types::MAX_PUBLIC_KEY_CHARS;

    #[test]
    fn test_username_validation() {
        for valid in ["abc", "a.b_c", "user123", "a23456789012345678901234567890"] {
            assert!(is_valid_username(valid), "'{valid}' must be valid");
        }
        for invalid in [
            "",
            "ab",
            "a234567890123456789012345678901",
            "Upper",
            "with space",
            "with-dash",
            "ümlaut",
        ] {
            assert!(!is_valid_username(invalid), "'{invalid}' must be invalid");
        }
    }

    #[test]
    fn test_public_key_validation() {
        assert!(is_valid_public_key("AQID"));
        assert!(is_valid_public_key("abc-_DEF012"));
        assert!(is_valid_public_key(&"a".repeat(MAX_PUBLIC_KEY_CHARS)));

        assert!(!is_valid_public_key(""));
        assert!(!is_valid_public_key(&"a".repeat(MAX_PUBLIC_KEY_CHARS + 1)));
        for invalid in ["with space", "plus+", "slash/", "equals=", "ümlaut", "dot."] {
            assert!(!is_valid_public_key(invalid), "'{invalid}' must be invalid");
        }
    }

    #[test]
    fn test_avatar_key_validation() {
        let user = Uuid::parse_str("00000000-0000-0000-0000-000000000001").unwrap();
        assert!(valid_user_media_key(
            "avatars/00000000-0000-0000-0000-000000000001/abc-123.jpg",
            user,
            "avatars"
        ));
        assert!(!valid_user_media_key(
            "avatars/00000000-0000-0000-0000-000000000002/abc.jpg",
            user,
            "avatars"
        ));
        assert!(!valid_user_media_key(
            "avatars/00000000-0000-0000-0000-000000000001/../evil.jpg",
            user,
            "avatars"
        ));
        assert!(!valid_user_media_key(
            "avatars/00000000-0000-0000-0000-000000000001/",
            user,
            "avatars"
        ));
    }

    #[test]
    fn test_list_cursor_roundtrip() {
        let encoded = encode_list_cursor(1_760_000_000, "video-1");
        let (created_at, video_id) = parse_list_cursor(&encoded).expect("cursor parses");
        assert_eq!(created_at, 1_760_000_000);
        assert_eq!(video_id, "video-1");
        assert!(parse_list_cursor("not-a-cursor").is_none());
        assert!(parse_list_cursor("123:").is_none());
    }
}
