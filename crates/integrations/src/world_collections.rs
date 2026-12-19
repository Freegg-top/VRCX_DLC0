use std::time::Duration;

pub use vrcx_0_contracts::world_collections::{
    WorldCollectionCreatePayload, WorldCollectionCreateResponse, WorldCollectionPayloadWorld,
    WorldCollectionSkippedWorld, WorldCollectionSnapshotResponse, WorldCollectionSnapshotWorld,
    WorldCollectionTokenMintRequest, WorldCollectionTokenMintResponse, WorldOpenRegisterPayload,
    WorldOpenRegisterWorld,
};

pub const WORLD_COLLECTIONS_SITE_ORIGIN: &str = "https://api.freegg.top";
pub const WORLD_COLLECTIONS_API_ENDPOINT: &str = "https://api.freegg.top/v1/collections";
pub const WORLD_COLLECTIONS_TOKEN_MINT_ENDPOINT: &str =
    "https://api.freegg.top/v1/collections/token";
pub const WORLD_OPEN_REGISTER_ENDPOINT: &str = "https://api.freegg.top/v1/collections/worlds";
pub const WORLD_COLLECTIONS_MINE_ENDPOINT: &str = "https://api.freegg.top/v1/collections/mine";
/// 上游 VRCX-0 的公开合集接口，只用于导入旧链接时的 404 回退。
pub const WORLD_COLLECTIONS_UPSTREAM_API_ENDPOINT: &str =
    "https://worlds.vrcx-0.dev/api/collections";
const CLOUD_CREDENTIAL_REQUIRED_MESSAGE: &str =
    "Cloud token / license key is not configured. Please configure it in Settings before sharing collections or registering worlds.";
const WORLD_COLLECTIONS_UPLOAD_TIMEOUT: Duration = Duration::from_secs(60);
const WORLD_COLLECTIONS_FETCH_TIMEOUT: Duration = Duration::from_secs(30);
const COLLECTION_SHORTCODE_MIN_LEN: usize = 6;
const COLLECTION_SHORTCODE_MAX_LEN: usize = 12;

#[derive(Debug, thiserror::Error)]
pub enum WorldCollectionShareError {
    #[error("{0}")]
    Unauthorized(String),
    #[error("{0}")]
    Custom(String),
}

fn http_status_error(status: reqwest::StatusCode, message: String) -> WorldCollectionShareError {
    if status == reqwest::StatusCode::UNAUTHORIZED {
        WorldCollectionShareError::Unauthorized(message)
    } else {
        WorldCollectionShareError::Custom(message)
    }
}

pub async fn create_world_collection(
    token: &str,
    payload: &WorldCollectionCreatePayload,
) -> Result<WorldCollectionCreateResponse, WorldCollectionShareError> {
    create_world_collection_at(WORLD_COLLECTIONS_API_ENDPOINT, token, payload).await
}

async fn create_world_collection_at(
    endpoint: &str,
    token: &str,
    payload: &WorldCollectionCreatePayload,
) -> Result<WorldCollectionCreateResponse, WorldCollectionShareError> {
    let client = reqwest::Client::builder()
        .timeout(WORLD_COLLECTIONS_UPLOAD_TIMEOUT)
        .build()
        .map_err(|error| {
            WorldCollectionShareError::Custom(format!(
                "share collection upload client failed: {error}"
            ))
        })?;
    let response = client
        .post(endpoint)
        .bearer_auth(token)
        .json(payload)
        .send()
        .await
        .map_err(|error| {
            let detail = redact_secret(&error.to_string(), token);
            WorldCollectionShareError::Custom(format!("share collection upload failed: {detail}"))
        })?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        let detail = redact_secret(body.trim(), token);
        let message = if detail.is_empty() {
            format!("share collection upload returned HTTP {status}")
        } else {
            format!("share collection upload returned HTTP {status}: {detail}")
        };
        return Err(http_status_error(status, message));
    }
    response.json().await.map_err(|error| {
        WorldCollectionShareError::Custom(format!("share collection response is invalid: {error}"))
    })
}

pub async fn register_world_revision(
    token: &str,
    payload: &WorldOpenRegisterPayload,
) -> Result<(), WorldCollectionShareError> {
    register_world_revision_at(WORLD_OPEN_REGISTER_ENDPOINT, token, payload).await
}

async fn register_world_revision_at(
    endpoint: &str,
    token: &str,
    payload: &WorldOpenRegisterPayload,
) -> Result<(), WorldCollectionShareError> {
    let client = reqwest::Client::builder()
        .timeout(WORLD_COLLECTIONS_UPLOAD_TIMEOUT)
        .build()
        .map_err(|error| {
            WorldCollectionShareError::Custom(format!("world open register client failed: {error}"))
        })?;
    let response = client
        .post(endpoint)
        .bearer_auth(token)
        .json(payload)
        .send()
        .await
        .map_err(|error| {
            let detail = redact_secret(&error.to_string(), token);
            WorldCollectionShareError::Custom(format!("world open register failed: {detail}"))
        })?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        let detail = redact_secret(body.trim(), token);
        let message = if detail.is_empty() {
            format!("world open register returned HTTP {status}")
        } else {
            format!("world open register returned HTTP {status}: {detail}")
        };
        return Err(http_status_error(status, message));
    }
    Ok(())
}

fn redact_secret(value: &str, secret: &str) -> String {
    let secret = secret.trim();
    if secret.is_empty() {
        return value.to_string();
    }
    value.replace(secret, "[redacted]")
}

pub async fn list_my_collections(token: &str) -> Result<(), WorldCollectionShareError> {
    list_my_collections_at(WORLD_COLLECTIONS_MINE_ENDPOINT, token).await
}

async fn list_my_collections_at(
    endpoint: &str,
    token: &str,
) -> Result<(), WorldCollectionShareError> {
    let client = reqwest::Client::builder()
        .timeout(WORLD_COLLECTIONS_FETCH_TIMEOUT)
        .build()
        .map_err(|error| {
            WorldCollectionShareError::Custom(format!(
                "share collection mine list client failed: {error}"
            ))
        })?;
    let response = client
        .get(endpoint)
        .bearer_auth(token)
        .send()
        .await
        .map_err(|error| {
            let detail = redact_secret(&error.to_string(), token);
            WorldCollectionShareError::Custom(format!(
                "share collection mine list failed: {detail}"
            ))
        })?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        let detail = redact_secret(body.trim(), token);
        let message = if detail.is_empty() {
            format!("share collection mine list returned HTTP {status}")
        } else {
            format!("share collection mine list returned HTTP {status}: {detail}")
        };
        return Err(http_status_error(status, message));
    }
    Ok(())
}

pub async fn mint_world_collection_token(
    owner_hint: &str,
    cloud_credential: &str,
) -> Result<WorldCollectionTokenMintResponse, WorldCollectionShareError> {
    mint_world_collection_token_at(
        WORLD_COLLECTIONS_TOKEN_MINT_ENDPOINT,
        owner_hint,
        cloud_credential,
    )
    .await
}

async fn mint_world_collection_token_at(
    endpoint: &str,
    owner_hint: &str,
    cloud_credential: &str,
) -> Result<WorldCollectionTokenMintResponse, WorldCollectionShareError> {
    let cloud_credential = cloud_credential.trim();
    if cloud_credential.is_empty() {
        return Err(WorldCollectionShareError::Custom(
            CLOUD_CREDENTIAL_REQUIRED_MESSAGE.into(),
        ));
    }
    let client = reqwest::Client::builder()
        .timeout(WORLD_COLLECTIONS_FETCH_TIMEOUT)
        .build()
        .map_err(|error| {
            WorldCollectionShareError::Custom(format!(
                "share collection token client failed: {error}"
            ))
        })?;
    let response = client
        .post(endpoint)
        .bearer_auth(cloud_credential)
        .json(&WorldCollectionTokenMintRequest {
            owner_hint: owner_hint.to_string(),
        })
        .send()
        .await
        .map_err(|error| {
            let detail = redact_secret(&error.to_string(), cloud_credential);
            WorldCollectionShareError::Custom(format!(
                "share collection token mint failed: {detail}"
            ))
        })?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        let detail = redact_secret(body.trim(), cloud_credential);
        let message = if detail.is_empty() {
            format!("share collection token mint returned HTTP {status}")
        } else {
            format!("share collection token mint returned HTTP {status}: {detail}")
        };
        return Err(http_status_error(status, message));
    }
    response.json().await.map_err(|error| {
        WorldCollectionShareError::Custom(format!(
            "share collection token response is invalid: {error}"
        ))
    })
}

pub fn validate_collection_shortcode(id: &str) -> Result<String, WorldCollectionShareError> {
    let id = id.trim();
    let valid_len =
        (COLLECTION_SHORTCODE_MIN_LEN..=COLLECTION_SHORTCODE_MAX_LEN).contains(&id.len());
    let valid_chars = !id.is_empty() && id.chars().all(|value| value.is_ascii_alphanumeric());
    if valid_len && valid_chars {
        Ok(id.to_string())
    } else {
        Err(WorldCollectionShareError::Custom(
            "Invalid share collection id.".into(),
        ))
    }
}

pub async fn fetch_world_collection(
    id: &str,
) -> Result<WorldCollectionSnapshotResponse, WorldCollectionShareError> {
    fetch_world_collection_at(
        WORLD_COLLECTIONS_API_ENDPOINT,
        WORLD_COLLECTIONS_UPSTREAM_API_ENDPOINT,
        id,
    )
    .await
}

async fn fetch_world_collection_at(
    api_endpoint: &str,
    upstream_api_endpoint: &str,
    id: &str,
) -> Result<WorldCollectionSnapshotResponse, WorldCollectionShareError> {
    let id = validate_collection_shortcode(id)?;
    let client = reqwest::Client::builder()
        .timeout(WORLD_COLLECTIONS_FETCH_TIMEOUT)
        .build()
        .map_err(|error| {
            WorldCollectionShareError::Custom(format!(
                "share collection fetch client failed: {error}"
            ))
        })?;
    let response = client
        .get(format!("{api_endpoint}/{id}"))
        .send()
        .await
        .map_err(|error| {
            WorldCollectionShareError::Custom(format!("share collection fetch failed: {error}"))
        })?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        let upstream_response = client
            .get(format!("{upstream_api_endpoint}/{id}"))
            .send()
            .await
            .map_err(|error| {
                WorldCollectionShareError::Custom(format!("share collection fetch failed: {error}"))
            })?;
        return decode_world_collection_fetch_response(upstream_response).await;
    }
    decode_world_collection_fetch_response(response).await
}

async fn decode_world_collection_fetch_response(
    response: reqwest::Response,
) -> Result<WorldCollectionSnapshotResponse, WorldCollectionShareError> {
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        let detail = body.trim();
        let message = if detail.is_empty() {
            format!("share collection fetch returned HTTP {status}")
        } else {
            format!("share collection fetch returned HTTP {status}: {detail}")
        };
        return Err(http_status_error(status, message));
    }
    response.json().await.map_err(|error| {
        WorldCollectionShareError::Custom(format!(
            "share collection fetch response is invalid: {error}"
        ))
    })
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use serde_json::json;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    use super::{
        create_world_collection_at, fetch_world_collection_at, list_my_collections_at,
        mint_world_collection_token_at, redact_secret, register_world_revision_at,
        WorldCollectionCreatePayload, WorldCollectionCreateResponse, WorldCollectionShareError,
        WorldCollectionSnapshotResponse, WorldCollectionTokenMintRequest, WorldOpenRegisterPayload,
        WorldOpenRegisterWorld, WORLD_COLLECTIONS_API_ENDPOINT, WORLD_COLLECTIONS_MINE_ENDPOINT,
        WORLD_COLLECTIONS_SITE_ORIGIN, WORLD_COLLECTIONS_TOKEN_MINT_ENDPOINT,
        WORLD_COLLECTIONS_UPSTREAM_API_ENDPOINT, WORLD_OPEN_REGISTER_ENDPOINT,
    };
    use vrcx_0_core::ReleaseStatus;

    #[derive(Clone, Debug)]
    struct CapturedRequest {
        request_line: String,
        headers: Vec<(String, String)>,
        body: String,
    }

    impl CapturedRequest {
        fn header(&self, name: &str) -> Option<&str> {
            self.headers
                .iter()
                .find(|(key, _)| key.eq_ignore_ascii_case(name))
                .map(|(_, value)| value.as_str())
        }

        fn json_body(&self) -> serde_json::Value {
            serde_json::from_str(&self.body).expect("request body should be valid JSON")
        }
    }

    struct MockResponse {
        status_line: &'static str,
        content_type: &'static str,
        body: String,
    }

    impl MockResponse {
        fn json(status_line: &'static str, body: serde_json::Value) -> Self {
            Self {
                status_line,
                content_type: "application/json",
                body: body.to_string(),
            }
        }

        fn text(status_line: &'static str, body: impl Into<String>) -> Self {
            Self {
                status_line,
                content_type: "text/plain",
                body: body.into(),
            }
        }
    }

    struct MockServer {
        base_url: String,
        requests: Arc<Mutex<Vec<CapturedRequest>>>,
        task: tokio::task::JoinHandle<()>,
    }

    impl MockServer {
        async fn start(responses: Vec<MockResponse>) -> Self {
            let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let address = listener.local_addr().unwrap();
            let requests = Arc::new(Mutex::new(Vec::new()));
            let captured = Arc::clone(&requests);
            let task = tokio::spawn(async move {
                for response in responses {
                    let (mut stream, _) = listener.accept().await.unwrap();
                    let request = read_http_request(&mut stream).await;
                    captured
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner())
                        .push(request);
                    let response_bytes = format!(
                        "HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        response.status_line,
                        response.content_type,
                        response.body.len(),
                        response.body
                    );
                    stream.write_all(response_bytes.as_bytes()).await.unwrap();
                    stream.flush().await.unwrap();
                }
            });
            Self {
                base_url: format!("http://{address}"),
                requests,
                task,
            }
        }

        fn requests(&self) -> Vec<CapturedRequest> {
            self.requests
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .clone()
        }
    }

    impl Drop for MockServer {
        fn drop(&mut self) {
            self.task.abort();
        }
    }

    async fn read_http_request(stream: &mut TcpStream) -> CapturedRequest {
        let mut data = Vec::new();
        let mut buffer = [0_u8; 1024];
        let header_end = loop {
            let read = stream.read(&mut buffer).await.unwrap();
            assert!(read > 0, "connection closed before request headers");
            data.extend_from_slice(&buffer[..read]);
            if let Some(index) = data.windows(4).position(|window| window == b"\r\n\r\n") {
                break index + 4;
            }
        };
        let head = String::from_utf8(data[..header_end].to_vec()).unwrap();
        let mut lines = head.split("\r\n");
        let request_line = lines.next().unwrap().to_string();
        let mut headers = Vec::new();
        let mut content_length = 0_usize;
        for line in lines {
            if line.is_empty() {
                continue;
            }
            let (name, value) = line.split_once(':').unwrap();
            let name = name.trim().to_string();
            let value = value.trim().to_string();
            if name.eq_ignore_ascii_case("content-length") {
                content_length = value.parse().unwrap();
            }
            headers.push((name, value));
        }
        let mut body = data[header_end..].to_vec();
        while body.len() < content_length {
            let read = stream.read(&mut buffer).await.unwrap();
            assert!(read > 0, "connection closed before request body");
            body.extend_from_slice(&buffer[..read]);
        }
        body.truncate(content_length);
        CapturedRequest {
            request_line,
            headers,
            body: String::from_utf8(body).unwrap(),
        }
    }

    fn sample_create_payload() -> WorldCollectionCreatePayload {
        WorldCollectionCreatePayload {
            schema: 1,
            owner_hint: "b".repeat(64),
            title: "Worlds".into(),
            listed: false,
            access: "open".into(),
            author_name: "Curator".into(),
            updated_at: 0,
            worlds: Vec::new(),
        }
    }

    fn sample_open_register_payload() -> WorldOpenRegisterPayload {
        WorldOpenRegisterPayload {
            schema: 1,
            owner_hint: "c".repeat(64),
            world: WorldOpenRegisterWorld {
                world_id: "wrld_1".into(),
                author_id: "usr_1".into(),
                name: "World".into(),
                author_name: "Author".into(),
                created_at: "2026-01-01T00:00:00.000Z".into(),
                image_url: "https://api.vrchat.cloud/api/1/file/file_1/1/file".into(),
                thumbnail_image_url: "https://api.vrchat.cloud/api/1/file/file_1/1/file".into(),
                description: "A world".into(),
                release_status: ReleaseStatus::Private,
                updated_at: "2026-01-01T00:00:00.000Z".into(),
                version: 1,
            },
        }
    }

    #[test]
    fn collection_endpoints_target_our_service_and_keep_upstream_fallback() {
        assert_eq!(WORLD_COLLECTIONS_SITE_ORIGIN, "https://api.freegg.top");
        assert_eq!(
            WORLD_COLLECTIONS_API_ENDPOINT,
            "https://api.freegg.top/v1/collections"
        );
        assert_eq!(
            WORLD_COLLECTIONS_TOKEN_MINT_ENDPOINT,
            "https://api.freegg.top/v1/collections/token"
        );
        assert_eq!(
            WORLD_OPEN_REGISTER_ENDPOINT,
            "https://api.freegg.top/v1/collections/worlds"
        );
        assert_eq!(
            WORLD_COLLECTIONS_MINE_ENDPOINT,
            "https://api.freegg.top/v1/collections/mine"
        );
        assert_eq!(
            WORLD_COLLECTIONS_UPSTREAM_API_ENDPOINT,
            "https://worlds.vrcx-0.dev/api/collections"
        );
    }

    #[test]
    fn token_and_create_payloads_match_the_bearer_contract() {
        let owner_hint = "a".repeat(64);
        assert_eq!(
            serde_json::to_value(WorldCollectionTokenMintRequest {
                owner_hint: owner_hint.clone()
            })
            .unwrap(),
            serde_json::json!({ "owner_hint": owner_hint })
        );

        let payload = sample_create_payload();
        let value = serde_json::to_value(payload).unwrap();
        assert_eq!(value["owner_hint"], "b".repeat(64));
    }

    #[test]
    fn open_register_payload_matches_the_worlds_station_contract() {
        let payload = sample_open_register_payload();
        let value = serde_json::to_value(payload).unwrap();
        assert_eq!(
            value,
            serde_json::json!({
                "schema": 1,
                "owner_hint": "c".repeat(64),
                "world": {
                    "world_id": "wrld_1",
                    "author_id": "usr_1",
                    "name": "World",
                    "author_name": "Author",
                    "created_at": "2026-01-01T00:00:00.000Z",
                    "image_url": "https://api.vrchat.cloud/api/1/file/file_1/1/file",
                    "thumbnail_image_url": "https://api.vrchat.cloud/api/1/file/file_1/1/file",
                    "description": "A world",
                    "release_status": "private",
                    "updated_at": "2026-01-01T00:00:00.000Z",
                    "version": 1
                }
            })
        );
    }

    #[tokio::test]
    async fn mint_token_posts_owner_hint_with_cloud_credential_bearer() {
        let minted_token = format!("w1.{}", "A".repeat(43));
        let server = MockServer::start(vec![MockResponse::json(
            "201 Created",
            json!({ "token": minted_token }),
        )])
        .await;
        let owner_hint = "a".repeat(64);

        let response = mint_world_collection_token_at(
            &format!("{}/v1/collections/token", server.base_url),
            &owner_hint,
            " DLCX-LICENSE-123 ",
        )
        .await
        .unwrap();

        assert_eq!(response.token, minted_token);
        let requests = server.requests();
        assert_eq!(requests.len(), 1);
        assert_eq!(
            requests[0].request_line,
            "POST /v1/collections/token HTTP/1.1"
        );
        assert_eq!(
            requests[0].header("authorization"),
            Some("Bearer DLCX-LICENSE-123")
        );
        assert_eq!(requests[0].json_body(), json!({ "owner_hint": owner_hint }));
    }

    #[tokio::test]
    async fn create_collection_posts_payload_with_share_token_bearer() {
        let token = format!("w1.{}", "A".repeat(43));
        let server = MockServer::start(vec![MockResponse::json(
            "201 Created",
            json!({ "id": "AbC123z", "skippedWorlds": [] }),
        )])
        .await;
        let payload = sample_create_payload();

        let response = create_world_collection_at(
            &format!("{}/v1/collections", server.base_url),
            &token,
            &payload,
        )
        .await
        .unwrap();

        assert_eq!(response.id, "AbC123z");
        let expected_authorization = format!("Bearer {token}");
        let requests = server.requests();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].request_line, "POST /v1/collections HTTP/1.1");
        assert_eq!(
            requests[0].header("authorization"),
            Some(expected_authorization.as_str())
        );
        let body = requests[0].json_body();
        assert_eq!(body["schema"], 1);
        assert_eq!(body["owner_hint"], "b".repeat(64));
        assert_eq!(body["title"], "Worlds");
        assert_eq!(body["access"], "open");
        assert_eq!(body["worlds"], json!([]));
    }

    #[tokio::test]
    async fn register_world_revision_posts_payload_with_share_token_bearer() {
        let token = format!("w1.{}", "A".repeat(43));
        let server = MockServer::start(vec![MockResponse::json("200 OK", json!({}))]).await;
        let payload = sample_open_register_payload();

        register_world_revision_at(
            &format!("{}/v1/collections/worlds", server.base_url),
            &token,
            &payload,
        )
        .await
        .unwrap();

        let expected_authorization = format!("Bearer {token}");
        let requests = server.requests();
        assert_eq!(requests.len(), 1);
        assert_eq!(
            requests[0].request_line,
            "POST /v1/collections/worlds HTTP/1.1"
        );
        assert_eq!(
            requests[0].header("authorization"),
            Some(expected_authorization.as_str())
        );
        let body = requests[0].json_body();
        assert_eq!(body["schema"], 1);
        assert_eq!(body["world"]["world_id"], "wrld_1");
        assert_eq!(body["world"]["name"], "World");
    }

    #[tokio::test]
    async fn list_my_collections_gets_mine_with_share_token_bearer() {
        let token = format!("w1.{}", "A".repeat(43));
        let server = MockServer::start(vec![MockResponse::json(
            "200 OK",
            json!({ "collections": [{ "id": "AbC123z" }] }),
        )])
        .await;

        list_my_collections_at(&format!("{}/v1/collections/mine", server.base_url), &token)
            .await
            .unwrap();

        let expected_authorization = format!("Bearer {token}");
        let requests = server.requests();
        assert_eq!(requests.len(), 1);
        assert_eq!(
            requests[0].request_line,
            "GET /v1/collections/mine HTTP/1.1"
        );
        assert_eq!(
            requests[0].header("authorization"),
            Some(expected_authorization.as_str())
        );
    }

    #[tokio::test]
    async fn list_my_collections_401_returns_unauthorized_and_redacts_token() {
        let token = format!("w1.{}", "A".repeat(43));
        let server = MockServer::start(vec![MockResponse::text(
            "401 Unauthorized",
            format!("token {token} is invalid"),
        )])
        .await;

        let error =
            list_my_collections_at(&format!("{}/v1/collections/mine", server.base_url), &token)
                .await
                .unwrap_err();

        let message = error.to_string();
        assert!(matches!(error, WorldCollectionShareError::Unauthorized(_)));
        assert!(message.contains("HTTP 401"));
        assert!(message.contains("[redacted]"));
        assert!(!message.contains(&token));
    }

    #[tokio::test]
    async fn fetch_collection_falls_back_to_upstream_when_our_service_returns_404() {
        let primary = MockServer::start(vec![MockResponse::text(
            "404 Not Found",
            "collection not found",
        )])
        .await;
        let upstream = MockServer::start(vec![MockResponse::json(
            "200 OK",
            json!({
                "id": "AbC123z",
                "title": "Legacy worlds",
                "note": null,
                "author_name": "Curator",
                "author_profile": null,
                "category": null,
                "listed": false,
                "updated_at": 0,
                "worlds": [{
                    "world_id": "wrld_11111111-1111-1111-1111-111111111111",
                    "name": "Legacy world"
                }]
            }),
        )])
        .await;

        let snapshot = fetch_world_collection_at(
            &format!("{}/v1/collections", primary.base_url),
            &format!("{}/api/collections", upstream.base_url),
            "AbC123z",
        )
        .await
        .unwrap();

        assert_eq!(snapshot.id, "AbC123z");
        assert_eq!(snapshot.title, "Legacy worlds");
        assert_eq!(snapshot.worlds.len(), 1);
        assert_eq!(
            snapshot.worlds[0].world_id,
            "wrld_11111111-1111-1111-1111-111111111111"
        );
        let primary_requests = primary.requests();
        assert_eq!(primary_requests.len(), 1);
        assert_eq!(
            primary_requests[0].request_line,
            "GET /v1/collections/AbC123z HTTP/1.1"
        );
        let upstream_requests = upstream.requests();
        assert_eq!(upstream_requests.len(), 1);
        assert_eq!(
            upstream_requests[0].request_line,
            "GET /api/collections/AbC123z HTTP/1.1"
        );
    }

    #[tokio::test]
    async fn fetch_collection_does_not_fall_back_on_non_404_errors() {
        let primary = MockServer::start(vec![MockResponse::text(
            "500 Internal Server Error",
            "service unavailable",
        )])
        .await;
        let upstream = MockServer::start(vec![MockResponse::json(
            "200 OK",
            json!({
                "id": "AbC123z",
                "title": "Should not be fetched",
                "worlds": []
            }),
        )])
        .await;

        let error = fetch_world_collection_at(
            &format!("{}/v1/collections", primary.base_url),
            &format!("{}/api/collections", upstream.base_url),
            "AbC123z",
        )
        .await
        .unwrap_err();

        let message = error.to_string();
        assert!(message.contains("HTTP 500"));
        assert!(message.contains("service unavailable"));
        assert_eq!(primary.requests().len(), 1);
        assert!(upstream.requests().is_empty());
    }

    #[test]
    fn upload_error_detail_redacts_bearer_token() {
        let token = format!("w1.{}", "A".repeat(43));

        assert_eq!(
            redact_secret(&format!("invalid token {token}"), &token),
            "invalid token [redacted]"
        );
    }

    #[tokio::test]
    async fn mint_error_redacts_cloud_credential() {
        let credential = "DLCX-LICENSE-SECRET-123";
        let server = MockServer::start(vec![MockResponse::text(
            "401 Unauthorized",
            format!("credential {credential} was rejected"),
        )])
        .await;

        let error = mint_world_collection_token_at(
            &format!("{}/v1/collections/token", server.base_url),
            &"a".repeat(64),
            credential,
        )
        .await
        .unwrap_err();

        let message = error.to_string();
        assert!(matches!(error, WorldCollectionShareError::Unauthorized(_)));
        assert!(message.contains("HTTP 401"));
        assert!(message.contains("[redacted]"));
        assert!(!message.contains(credential));
    }

    #[tokio::test]
    async fn create_401_returns_unauthorized_and_redacts_share_token() {
        let token = format!("w1.{}", "A".repeat(43));
        let server = MockServer::start(vec![MockResponse::text(
            "401 Unauthorized",
            format!("token {token} is invalid"),
        )])
        .await;
        let payload = sample_create_payload();

        let error = create_world_collection_at(
            &format!("{}/v1/collections", server.base_url),
            &token,
            &payload,
        )
        .await
        .unwrap_err();

        let message = error.to_string();
        assert!(matches!(error, WorldCollectionShareError::Unauthorized(_)));
        assert!(message.contains("HTTP 401"));
        assert!(message.contains("[redacted]"));
        assert!(!message.contains(&token));
    }

    #[tokio::test]
    async fn create_403_returns_custom_error() {
        let token = format!("w1.{}", "A".repeat(43));
        let server = MockServer::start(vec![MockResponse::text("403 Forbidden", "denied")]).await;
        let payload = sample_create_payload();

        let error = create_world_collection_at(
            &format!("{}/v1/collections", server.base_url),
            &token,
            &payload,
        )
        .await
        .unwrap_err();

        assert!(matches!(error, WorldCollectionShareError::Custom(_)));
        assert!(error.to_string().contains("HTTP 403"));
    }

    #[test]
    fn snapshot_accepts_nullable_note_from_public_api() {
        let snapshot: WorldCollectionSnapshotResponse = serde_json::from_value(serde_json::json!({
            "id": "AbC123z",
            "title": "Worlds",
            "note": null,
            "author_name": "Curator",
            "author_profile": null,
            "category": null,
            "listed": false,
            "updated_at": 0,
            "worlds": []
        }))
        .expect("nullable note should match the public API contract");

        assert_eq!(snapshot.note, None);
    }

    #[test]
    fn create_response_accepts_skipped_world_summaries() {
        let response: WorldCollectionCreateResponse = serde_json::from_value(serde_json::json!({
            "id": "AbC123z",
            "skippedWorlds": [
                { "worldId": "legacy-world-id", "name": "Incomplete world" }
            ]
        }))
        .expect("skipped world summaries should match the create API contract");

        assert_eq!(response.id, "AbC123z");
        assert_eq!(response.skipped_worlds.len(), 1);
        assert_eq!(response.skipped_worlds[0].world_id, "legacy-world-id");

        let legacy: WorldCollectionCreateResponse =
            serde_json::from_value(serde_json::json!({ "id": "AbC123z" }))
                .expect("older create responses should remain compatible");
        assert!(legacy.skipped_worlds.is_empty());
    }
}
