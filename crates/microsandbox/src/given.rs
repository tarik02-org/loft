//! What Loft gives out for this program: what it needs of microsandbox, and a newer one of itself.

use std::time::Duration;

use loft_resident::loft::Loft;
use loft_resident::problem::Problem;

/// For all of it. The word of an invitation is good for longer.
const PATIENCE: Duration = Duration::from_secs(5 * 60);
/// Of what is said in the place of a file, such as a page of a proxy.
const LONGEST_REASON: usize = 300;

/// Has Loft give a file by its name, and answers with it. `why` it did not is what Loft said, if that is a word for people.
pub async fn get(loft: &Loft, file: &str) -> std::result::Result<Vec<u8>, String> {
    let address = &loft.address;
    let gone = |error: reqwest::Error| format!("{address} isn't responding: {}", error.without_url());
    let said = |problem: Problem| problem.to_string();
    let mut client = reqwest::Client::builder().timeout(PATIENCE);
    if let Some((tls, _)) = loft.tls().map_err(said)? {
        client = client.tls_backend_preconfigured(tls);
    }
    let answer = client
        .build()
        .map_err(gone)?
        .get(format!("{}/link/files/{file}", loft.origin().map_err(said)?))
        .send()
        .await
        .map_err(gone)?;
    let status = answer.status();
    if status.is_success() {
        return Ok(answer.bytes().await.map_err(gone)?.into());
    }
    let is_said = answer
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .is_some_and(|kind| kind.as_bytes().starts_with(b"text/plain"));
    let said = answer.text().await.unwrap_or_default();
    Err(if status == reqwest::StatusCode::NOT_FOUND {
        "This Loft uses a different version of it. Run the command that Loft shows for a new server".into()
    } else if is_said && !said.is_empty() {
        said.chars().take(LONGEST_REASON).collect()
    } else {
        format!("{address} answered {status}")
    })
}
