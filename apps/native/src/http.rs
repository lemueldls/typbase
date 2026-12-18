//! One HTTP client for the app commands.

use std::time::Duration;

use rustls::RootCertStore;

pub const USER_AGENT: &str = concat!("Typbase/", env!("CARGO_PKG_VERSION"));

pub fn client() -> Result<reqwest::Client, String> {
    let provider = rustls::crypto::aws_lc_rs::default_provider();
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = provider.clone().install_default();
    }

    let mut roots = RootCertStore::empty();
    roots.add_parsable_certificates(webpki_root_certs::TLS_SERVER_ROOT_CERTS.iter().cloned());
    let tls = rustls::ClientConfig::builder_with_provider(provider.into())
        .with_safe_default_protocol_versions()
        .map_err(|cause| format!("could not configure TLS: {cause}"))?
        .with_root_certificates(roots)
        .with_no_client_auth();

    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(30))
        .tls_backend_preconfigured(tls)
        .build()
        .map_err(|cause| format!("could not build the HTTP client: {cause}"))
}
