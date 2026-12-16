use vrcx_0_integrations::telemetry::resolve_endpoint_for;

#[test]
fn telemetry_endpoint_matches_build_policy() {
    // 调试版优先认运行期环境变量（可以指到本地测试服务）。
    assert_eq!(
        resolve_endpoint_for(
            true,
            Some(" http://127.0.0.1:8097/ "),
            Some("https://compile")
        ),
        "http://127.0.0.1:8097"
    );
    // 调试版没设运行期变量：退到编译期配置，再退到内置默认值（开发版的反馈也要能用）。
    assert_eq!(
        resolve_endpoint_for(true, None, Some("https://compile.example/")),
        "https://compile.example"
    );
    assert_eq!(
        resolve_endpoint_for(true, Some("  "), None),
        "https://api.freegg.top"
    );
    assert_eq!(
        resolve_endpoint_for(false, None, None),
        "https://api.freegg.top"
    );
    assert_eq!(
        resolve_endpoint_for(false, None, Some("https://compile.example/")),
        "https://compile.example"
    );
}
