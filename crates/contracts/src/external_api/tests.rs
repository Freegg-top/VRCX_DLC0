use super::*;

#[test]
fn avatar_search_contract_sends_no_install_identifier() {
    let input = avatar_search_get_input("https://avatars.example.test/search?q=robot");

    assert_eq!(
        input.url.as_deref(),
        Some("https://avatars.example.test/search?q=robot")
    );
    assert_eq!(input.method, Some(ExternalHttpMethod::Get));
    assert!(input.headers.unwrap().is_empty());
}

#[test]
fn translation_contract_preserves_raw_body_mode() {
    let input = translation_request_input(
        "https://translate.example.test/v1/chat",
        "POST",
        HashMap::from([("Content-Type".into(), "application/json".into())]),
        json!({ "messages": [{ "content": "hello" }] }),
    )
    .unwrap();

    assert_eq!(input.method, Some(ExternalHttpMethod::Post));
    assert_eq!(input.json_body, Some(false));
    assert_eq!(
        input.body,
        Some(json!({ "messages": [{ "content": "hello" }] }))
    );
}

#[test]
fn translation_contract_rejects_unexpected_methods() {
    let result = translation_request_input(
        "https://translate.example.test/v1/chat",
        "PUT",
        HashMap::new(),
        Value::Null,
    );

    assert!(result.is_err());
}

#[test]
fn youtube_contract_builds_fixed_endpoint_and_query() {
    let input = youtube_video_metadata_get_input("video id", "key/1");
    let request =
        build_web_execute_request(input, ExternalApiScope::Youtube).expect("youtube request");
    let url = Url::parse(&request.url).unwrap();
    let query = url.query_pairs().into_owned().collect::<HashMap<_, _>>();

    assert_eq!(
        url.origin().unicode_serialization(),
        "https://www.googleapis.com"
    );
    assert_eq!(url.path(), "/youtube/v3/videos");
    assert_eq!(query.get("id").map(String::as_str), Some("video id"));
    assert_eq!(
        query.get("part").map(String::as_str),
        Some("snippet,contentDetails")
    );
    assert_eq!(query.get("key").map(String::as_str), Some("key/1"));
}

#[test]
fn status_contract_uses_status_origin() {
    let input = vrc_status_json_get_input("/status.json");

    assert_eq!(
        input.url.as_deref(),
        Some("https://status.vrchat.com/api/v2/status.json")
    );
}

#[test]
fn community_theme_requests_disable_automatic_redirects() {
    let request = build_web_execute_request(
        ExternalHttpRequestInput {
            url: Some(
                "https://raw.githubusercontent.com/Map1en/VRCX-0-Community-Themes/master/themes/catalog.json"
                    .into(),
            ),
            ..Default::default()
        },
        ExternalApiScope::CommunityTheme,
    )
    .expect("community theme request");

    assert!(!request.follow_redirects);
}

#[test]
fn configured_request_origins_allow_http_and_https() {
    assert_eq!(
        request_origin("https://example.com/api"),
        Some("https://example.com".into())
    );
    assert_eq!(
        request_origin("http://example.com/api"),
        Some("http://example.com".into())
    );
    assert_eq!(
        request_origin("http://localhost:8123/api"),
        Some("http://localhost:8123".into())
    );
    assert_eq!(
        request_origin("https://10.0.0.5/api"),
        Some("https://10.0.0.5".into())
    );
    assert_eq!(request_origin("ftp://example.com/api"), None);
}

#[test]
fn external_scopes_allow_any_http_and_https_url() {
    let policy = ExternalApiPolicy;
    let request = ExternalHttpRequestInput {
        url: Some("http://localhost:8123/search".into()),
        ..Default::default()
    };
    assert!(build_web_execute_request_with_policy(
        request,
        ExternalApiScope::AvatarSearch,
        &policy
    )
    .is_ok());

    let request = ExternalHttpRequestInput {
        url: Some("http://10.0.0.5/image.png".into()),
        ..Default::default()
    };
    assert!(
        build_web_execute_request_with_policy(request, ExternalApiScope::Image, &policy).is_ok()
    );

    let request = ExternalHttpRequestInput {
        url: Some("ftp://example.com/search".into()),
        ..Default::default()
    };
    assert!(build_web_execute_request_with_policy(
        request,
        ExternalApiScope::AvatarSearch,
        &policy
    )
    .is_err());
}

#[test]
fn fixed_external_scopes_keep_origin_and_path_restrictions() {
    let policy = ExternalApiPolicy;

    assert!(build_web_execute_request_with_policy(
        ExternalHttpRequestInput {
            url: Some("https://www.googleapis.com/youtube/v3/videos?id=video".into()),
            ..Default::default()
        },
        ExternalApiScope::Youtube,
        &policy,
    )
    .is_ok());
    assert!(build_web_execute_request_with_policy(
        ExternalHttpRequestInput {
            url: Some("https://www.googleapis.com/custom/v3/videos?id=video".into()),
            ..Default::default()
        },
        ExternalApiScope::Youtube,
        &policy,
    )
    .is_err());

    assert!(build_web_execute_request_with_policy(
        ExternalHttpRequestInput {
            url: Some("https://status.vrchat.com/api/v2/status.json".into()),
            ..Default::default()
        },
        ExternalApiScope::VrcStatus,
        &policy,
    )
    .is_ok());
    assert!(build_web_execute_request_with_policy(
        ExternalHttpRequestInput {
            url: Some("https://status.vrchat.com/api/v2/../status.json".into()),
            ..Default::default()
        },
        ExternalApiScope::VrcStatus,
        &policy,
    )
    .is_err());
    assert!(build_web_execute_request_with_policy(
        ExternalHttpRequestInput {
            url: Some("http://status.vrchat.com/api/v2/status.json".into()),
            ..Default::default()
        },
        ExternalApiScope::VrcStatus,
        &policy,
    )
    .is_err());

    assert!(build_web_execute_request_with_policy(
        ExternalHttpRequestInput {
            url: Some("https://api.github.com/repos/vrcx-team/VRCX/releases".into()),
            ..Default::default()
        },
        ExternalApiScope::UpdateRelease,
        &policy,
    )
    .is_ok());
    assert!(build_web_execute_request_with_policy(
        ExternalHttpRequestInput {
            url: Some("https://github.com/repos/vrcx-team/VRCX/releases".into()),
            ..Default::default()
        },
        ExternalApiScope::UpdateRelease,
        &policy,
    )
    .is_err());

    assert!(build_web_execute_request_with_policy(
        ExternalHttpRequestInput {
            url: Some("https://api.github.com/repos/Map1en/VRCX-0/contributors".into()),
            ..Default::default()
        },
        ExternalApiScope::GithubContributors,
        &policy,
    )
    .is_ok());

    assert!(build_web_execute_request_with_policy(
        ExternalHttpRequestInput {
            url: Some("https://api.github.com/repos/Map1en/VRCX-0/releases".into()),
            ..Default::default()
        },
        ExternalApiScope::GithubContributors,
        &policy,
    )
    .is_err());
    assert!(build_web_execute_request_with_policy(
        ExternalHttpRequestInput {
            url: Some("https://github.com/repos/Map1en/VRCX-0/contributors".into()),
            ..Default::default()
        },
        ExternalApiScope::GithubContributors,
        &policy,
    )
    .is_err());
}

#[test]
fn translation_scope_allows_bearer_authorization_header() {
    let policy = ExternalApiPolicy;
    let request = ExternalHttpRequestInput {
        url: Some("https://api.deepl.com/v2/translate".into()),
        method: Some(ExternalHttpMethod::Post),
        headers: Some(HashMap::from([(
            "Authorization".to_string(),
            "Bearer test-token".to_string(),
        )])),
        body: Some(json!({ "text": ["hello"] })),
        ..Default::default()
    };

    let request =
        build_web_execute_request_with_policy(request, ExternalApiScope::Translation, &policy)
            .expect("translation authorization header");

    assert!(request
        .headers
        .iter()
        .any(|(name, value)| name == "Authorization" && value == "Bearer test-token"));
}

#[test]
fn translation_scope_rejects_unlisted_origins() {
    let request = ExternalHttpRequestInput {
        url: Some("https://api.openai.com/v1/chat/completions".into()),
        method: Some(ExternalHttpMethod::Post),
        body: Some(json!({ "messages": [] })),
        ..Default::default()
    };

    assert!(build_web_execute_request_with_policy(
        request,
        ExternalApiScope::Translation,
        &ExternalApiPolicy,
    )
    .is_err());
}

#[test]
fn translation_scope_allows_deepl_authorization_header() {
    let policy = ExternalApiPolicy;
    let request = ExternalHttpRequestInput {
        url: Some("https://api-free.deepl.com/v2/translate".into()),
        method: Some(ExternalHttpMethod::Post),
        headers: Some(HashMap::from([(
            "Authorization".to_string(),
            "DeepL-Auth-Key test-token".to_string(),
        )])),
        body: Some(json!({ "text": ["hello"], "target_lang": "JA" })),
        ..Default::default()
    };

    let request =
        build_web_execute_request_with_policy(request, ExternalApiScope::Translation, &policy)
            .expect("translation DeepL authorization header");

    assert!(request
        .headers
        .iter()
        .any(|(name, value)| name == "Authorization" && value == "DeepL-Auth-Key test-token"));
}

#[test]
fn non_translation_scopes_reject_authorization_header() {
    let policy = ExternalApiPolicy;
    let request = ExternalHttpRequestInput {
        url: Some("https://example.com/search".into()),
        headers: Some(HashMap::from([(
            "Authorization".to_string(),
            "Bearer test-token".to_string(),
        )])),
        ..Default::default()
    };

    assert!(build_web_execute_request_with_policy(
        request,
        ExternalApiScope::AvatarSearch,
        &policy,
    )
    .is_err());
}

#[test]
fn dlcx_contract_builds_get_request_with_bearer_authorization() {
    let input = dlcx_request_input(
        "https://api.freegg.top/v1/user/usr_abc/history?limit=200&offset=0",
        "GET",
        HashMap::from([(
            "Authorization".to_string(),
            "Bearer license-key".to_string(),
        )]),
        None,
    )
    .unwrap();

    let request =
        build_web_execute_request(input, ExternalApiScope::DlcxCloud).expect("dlcx request");

    assert_eq!(
        request.url,
        "https://api.freegg.top/v1/user/usr_abc/history?limit=200&offset=0"
    );
    assert_eq!(request.method, "GET");
    assert!(request.body.is_none());
    assert!(request
        .headers
        .iter()
        .any(|(name, value)| name == "Authorization" && value == "Bearer license-key"));
}

#[test]
fn dlcx_contract_passes_raw_post_body_and_rejects_other_methods() {
    let input = dlcx_request_input(
        "https://api.freegg.top/v1/user/usr_abc/search",
        "POST",
        HashMap::from([
            (
                "Authorization".to_string(),
                "Bearer license-key".to_string(),
            ),
            ("Content-Type".to_string(), "application/json".to_string()),
        ]),
        Some("{}".to_string()),
    )
    .unwrap();

    let request =
        build_web_execute_request(input, ExternalApiScope::DlcxCloud).expect("dlcx post request");

    assert_eq!(request.method, "POST");
    assert_eq!(request.body.as_deref(), Some("{}"));

    assert!(dlcx_request_input(
        "https://api.freegg.top/v1/user/usr_abc/search",
        "PUT",
        HashMap::new(),
        None
    )
    .is_err());
}

#[test]
fn dlcx_scope_requires_https_origins() {
    let policy = ExternalApiPolicy;

    let https_request = ExternalHttpRequestInput {
        url: Some("https://api.example.test/v1/isolated".into()),
        ..Default::default()
    };
    assert!(build_web_execute_request_with_policy(
        https_request,
        ExternalApiScope::DlcxCloud,
        &policy,
    )
    .is_ok());

    let http_request = ExternalHttpRequestInput {
        url: Some("http://api.example.test/v1/isolated".into()),
        ..Default::default()
    };
    assert!(build_web_execute_request_with_policy(
        http_request,
        ExternalApiScope::DlcxCloud,
        &policy,
    )
    .is_err());
}

#[test]
fn update_release_scope_allows_only_our_mirror_catalog_path() {
    let policy = ExternalApiPolicy;

    assert!(build_web_execute_request_with_policy(
        ExternalHttpRequestInput {
            url: Some("https://s3.freegg.top/vrcx/dlc0-releases.json".into()),
            ..Default::default()
        },
        ExternalApiScope::UpdateRelease,
        &policy,
    )
    .is_ok());

    for rejected in [
        // 只放开目录文件本身：清单与安装包不该从这条 scope 走。
        "https://s3.freegg.top/vrcx/manifests/2.38.0/latest_windows.json",
        "https://s3.freegg.top/vrcx/VRCX_DLC0_2.38.0_x64-setup.exe",
        // 路径前缀对不上 / 目录文件名的其它位置。
        "https://s3.freegg.top/dlc0-releases.json",
        "https://s3.freegg.top/vrcx/other.json",
        // host 必须精确相等。
        "https://s3.freegg.top.evil.test/vrcx/dlc0-releases.json",
        "https://evil.test/vrcx/dlc0-releases.json",
        // 只允许 https。
        "http://s3.freegg.top/vrcx/dlc0-releases.json",
        // 固定 URL 口径：不允许用户名/密码、非默认端口、query、fragment。
        "https://user@s3.freegg.top/vrcx/dlc0-releases.json",
        "https://user:pass@s3.freegg.top/vrcx/dlc0-releases.json",
        "https://s3.freegg.top:8443/vrcx/dlc0-releases.json",
        "https://s3.freegg.top/vrcx/dlc0-releases.json?x=1",
        "https://s3.freegg.top/vrcx/dlc0-releases.json#frag",
    ] {
        assert!(
            build_web_execute_request_with_policy(
                ExternalHttpRequestInput {
                    url: Some(rejected.into()),
                    ..Default::default()
                },
                ExternalApiScope::UpdateRelease,
                &policy,
            )
            .is_err(),
            "{rejected} should be rejected for the update release scope"
        );
    }
}

#[test]
fn dlcx_scope_rejects_non_bearer_authorization() {
    let request = ExternalHttpRequestInput {
        url: Some("https://api.example.test/v1/isolated".into()),
        headers: Some(HashMap::from([(
            "Authorization".to_string(),
            "Basic dXNlcjpwYXNz".to_string(),
        )])),
        ..Default::default()
    };

    assert!(build_web_execute_request_with_policy(
        request,
        ExternalApiScope::DlcxCloud,
        &ExternalApiPolicy,
    )
    .is_err());
}
