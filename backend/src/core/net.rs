//! Client-IP extraction for deployments behind Cloudflare + Caddy.
//!
//! The backend only listens on localhost, so every request arrives through
//! Caddy. Cloudflare sets `CF-Connecting-IP` to the real client address and
//! Caddy appends the proxy hop to `X-Forwarded-For`. Direct-origin requests
//! (if the OCI firewall ever allows them) can spoof these headers, so callers
//! that need a hard guarantee must additionally restrict the origin to
//! Cloudflare's ranges.
//!
//! The same order is used by the auth rate limiter and the visitor analytics
//! so a user cannot get different buckets in the two systems.

use axum::http::HeaderMap;
use std::net::IpAddr;

/// Returns the best-effort public client IP.
pub fn client_ip(headers: &HeaderMap) -> Option<IpAddr> {
    header_ip(headers, "cf-connecting-ip")
        .or_else(|| forwarded_for_ip(headers))
        .or_else(|| header_ip(headers, "x-real-ip"))
}

fn header_ip(headers: &HeaderMap, name: &'static str) -> Option<IpAddr> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.trim().parse::<IpAddr>().ok())
}

/// `X-Forwarded-For` is a comma-separated chain; the left-most entry is the
/// original client (Cloudflare puts the real client there).
fn forwarded_for_ip(headers: &HeaderMap) -> Option<IpAddr> {
    headers
        .get("x-forwarded-for")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(',').find_map(|part| part.trim().parse().ok()))
}

/// Per-client-IP key for `tower_governor`.
///
/// Unlike `GlobalKeyExtractor` this keeps one abusive client from exhausting
/// the login/refresh budget for everybody. Unknown/header-less requests fall
/// back to a single shared bucket instead of failing the extraction.
#[derive(Clone, Copy, Debug)]
pub struct ClientIpKeyExtractor;

impl tower_governor::key_extractor::KeyExtractor for ClientIpKeyExtractor {
    type Key = IpAddr;

    fn extract<T>(
        &self,
        request: &axum::http::Request<T>,
    ) -> Result<Self::Key, tower_governor::errors::GovernorError> {
        Ok(client_ip(request.headers()).unwrap_or(IpAddr::V4(std::net::Ipv4Addr::UNSPECIFIED)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    fn headers(pairs: &[(&'static str, &'static str)]) -> HeaderMap {
        let mut headers = HeaderMap::new();
        for (name, value) in pairs {
            headers.insert(*name, HeaderValue::from_static(value));
        }
        headers
    }

    #[test]
    fn prefers_cloudflare_header_over_xff() {
        let map = headers(&[
            ("cf-connecting-ip", "203.0.113.7"),
            ("x-forwarded-for", "198.51.100.9, 172.18.0.2"),
        ]);
        assert_eq!(client_ip(&map).unwrap().to_string(), "203.0.113.7");
    }

    #[test]
    fn falls_back_to_leftmost_xff_entry() {
        let map = headers(&[("x-forwarded-for", "198.51.100.9, 172.18.0.2")]);
        assert_eq!(client_ip(&map).unwrap().to_string(), "198.51.100.9");
    }

    #[test]
    fn ignores_invalid_values() {
        let map = headers(&[
            ("cf-connecting-ip", "not-an-ip"),
            ("x-forwarded-for", "also-bad"),
            ("x-real-ip", "192.0.2.4"),
        ]);
        assert_eq!(client_ip(&map).unwrap().to_string(), "192.0.2.4");
    }
}
