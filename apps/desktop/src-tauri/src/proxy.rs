//! The Windows system proxy, honored by the update client.
//!
//! ureq only reads `HTTPS_PROXY` and friends from the environment, which a
//! desktop app started from Explorer does not have. The system settings every
//! other Windows program follows live in the registry instead.

/// A proxy the user's Windows settings enable, with the hosts they exempt.
#[derive(Clone, Debug)]
pub struct SystemProxy {
    proxy: ureq::Proxy,
    overrides: String,
}

impl Default for SystemProxy {
    fn default() -> Self {
        Self {
            proxy: ureq::Proxy::new("127.0.0.1:1").expect("a valid loopback authority"),
            overrides: String::new(),
        }
    }
}

impl SystemProxy {
    /// The proxy that applies to `url`, or `None` when the settings exempt it.
    pub fn for_url(&self, url: &str) -> Option<ureq::Proxy> {
        let host = host_of(url)?;

        if bypasses(&self.overrides, &host) {
            return None;
        }

        Some(self.proxy.clone())
    }
}

/// `ProxyServer` is either one `host:port` or a per-scheme list such as
/// `http=host:port;https=host:port`. The update client makes HTTPS requests
/// through an HTTP CONNECT tunnel, so the `https` entry wins, then `http`.
pub fn parse_proxy_server(value: &str) -> Option<String> {
    let value = value.trim();

    if value.is_empty() {
        return None;
    }

    if !value.contains('=') {
        return authority(value).map(str::to_owned);
    }

    let mut https = None;
    let mut http = None;

    for part in value.split(';') {
        let Some((scheme, entry)) = part.split_once('=') else {
            continue;
        };
        let Some(entry) = authority(entry) else {
            continue;
        };

        match scheme.trim().to_ascii_lowercase().as_str() {
            "https" => https = Some(entry.to_owned()),
            "http" => http = Some(entry.to_owned()),
            // A socks entry names a protocol this client does not speak, and a
            // bare scheme such as `ftp` is not what an HTTPS request uses.
            _ => {}
        }
    }

    https.or(http)
}

fn authority(value: &str) -> Option<&str> {
    let value = value.trim();

    if value.is_empty() || value.contains('/') {
        return None;
    }

    let (host, port) = value.rsplit_once(':')?;

    if host.is_empty() || port.parse::<u16>().is_err() {
        return None;
    }

    Some(value)
}

/// Windows ignores its proxy for the hosts `ProxyOverride` names: `*` bypasses
/// everything, `<local>` bypasses single-label hostnames, and a name matches
/// itself and its subdomains.
pub fn bypasses(overrides: &str, host: &str) -> bool {
    let host = host.to_ascii_lowercase();

    overrides.split(';').any(|entry| {
        let entry = entry.trim().to_ascii_lowercase();

        if entry == "*" {
            return true;
        }

        if entry == "<local>" {
            return !host.contains('.');
        }

        let entry = entry.trim_start_matches('*').trim_start_matches('.');

        if entry.is_empty() {
            return false;
        }

        host == entry || host.ends_with(&format!(".{entry}"))
    })
}

/// The host of an absolute URL, without user information or port.
pub fn host_of(url: &str) -> Option<String> {
    let authority = url.split_once("://")?.1.split(['/', '?', '#']).next()?;
    let authority = authority
        .rsplit_once('@')
        .map_or(authority, |(_, rest)| rest);

    if let Some(bracketed) = authority.strip_prefix('[') {
        return bracketed.split_once(']').map(|(host, _)| host.to_owned());
    }

    Some(authority.split(':').next()?.to_owned())
}

#[cfg(windows)]
fn read_system_proxy() -> Option<SystemProxy> {
    use winreg::RegKey;
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};

    let settings = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(
            r"Software\Microsoft\Windows\CurrentVersion\Internet Settings",
            KEY_READ,
        )
        .ok()?;

    if settings.get_value::<u32, _>("ProxyEnable").unwrap_or(0) == 0 {
        return None;
    }

    let server = settings.get_value::<String, _>("ProxyServer").ok()?;
    let proxy = ureq::Proxy::new(parse_proxy_server(&server)?).ok()?;
    let overrides = settings
        .get_value::<String, _>("ProxyOverride")
        .unwrap_or_default();

    Some(SystemProxy { proxy, overrides })
}

#[cfg(not(windows))]
fn read_system_proxy() -> Option<SystemProxy> {
    None
}

/// The proxy the current Windows user enables, if any. A PAC script is not
/// evaluated: it can only be run by the system, so a machine configured that
/// way falls back to a direct connection.
pub fn system_proxy() -> Option<SystemProxy> {
    read_system_proxy()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_single_host_and_port() {
        assert_eq!(
            parse_proxy_server("127.0.0.1:7897"),
            Some("127.0.0.1:7897".to_string())
        );
        assert_eq!(
            parse_proxy_server("  proxy.example:8080  "),
            Some("proxy.example:8080".to_string())
        );
    }

    #[test]
    fn prefers_the_https_entry_of_a_scheme_list() {
        assert_eq!(
            parse_proxy_server("http=proxy.example:8080;https=proxy.example:8443"),
            Some("proxy.example:8443".to_string())
        );
        assert_eq!(
            parse_proxy_server("http=proxy.example:8080;socks=proxy.example:1080"),
            Some("proxy.example:8080".to_string())
        );
    }

    #[test]
    fn rejects_entries_that_cannot_name_a_proxy() {
        assert_eq!(parse_proxy_server(""), None);
        assert_eq!(parse_proxy_server("proxy.example"), None);
        assert_eq!(parse_proxy_server("http://proxy.example:8080"), None);
        assert_eq!(parse_proxy_server("proxy.example:not-a-port"), None);
        assert_eq!(parse_proxy_server("socks=proxy.example:1080"), None);
    }

    #[test]
    fn honors_the_system_bypass_list() {
        assert!(bypasses("<local>", "intranet"));
        assert!(!bypasses("<local>", "github.com"));
        assert!(bypasses("*", "github.com"));
        assert!(bypasses("*.example.com", "release.example.com"));
        assert!(bypasses(".example.com", "example.com"));
        assert!(bypasses("example.com", "api.example.com"));
        assert!(!bypasses("example.com", "notexample.com"));
        assert!(!bypasses("", "github.com"));
    }

    #[test]
    fn separates_the_host_from_the_rest_of_a_url() {
        assert_eq!(
            host_of("https://github.com/owner/repo/releases"),
            Some("github.com".to_string())
        );
        assert_eq!(
            host_of("https://user:pass@proxy.example:8443/path?query#hash"),
            Some("proxy.example".to_string())
        );
        assert_eq!(host_of("http://[::1]:8080/"), Some("::1".to_string()));
        assert_eq!(host_of("not a url"), None);
    }

    #[test]
    fn keeps_the_proxy_for_a_host_the_bypass_list_does_not_name() {
        let proxy = SystemProxy {
            proxy: ureq::Proxy::new("127.0.0.1:7897").expect("proxy"),
            overrides: "<local>;*.internal.example".to_string(),
        };

        assert!(proxy.for_url("https://github.com/x").is_some());
        assert!(proxy.for_url("http://intranet/x").is_none());
        assert!(proxy.for_url("https://build.internal.example/x").is_none());
        assert!(proxy.for_url("not a url").is_none());
    }
}
