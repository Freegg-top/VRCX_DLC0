//! 安卓系统代理（HTTP 代理）读取。
//!
//! 桌面端在「没有配置应用内代理」时跟随系统代理（reqwest 的 `system-proxy`：
//! Windows 读注册表、Unix 读 `HTTP_PROXY` / `HTTPS_PROXY` 环境变量）。安卓上
//! reqwest 读不到任何东西——系统代理不是注册表项，也没有环境变量，**网页内核和
//! 系统浏览器能用，手机应用自己的 Rust 网络栈却直连**，2026-12-14 真机实测就是
//! 这样登录失败的（`error sending request for url (https://api.vrchat.cloud/api/1/config)`）。
//!
//! 这里在启动最早期（任何 reqwest 客户端 build 之前）用 JNI 读安卓的
//! `System.getProperty("http.proxyHost" / "http.proxyPort")`（Wi-Fi 里设置的手动代理
//! 会写进这两个系统属性），有值就写进本进程的 `HTTP_PROXY` / `HTTPS_PROXY`，
//! 让 reqwest 的系统代理 matcher 生效。
//!
//! 只影响本进程：WebView 有自己的一套网络栈，不读环境变量。
//! 用户在「设置 → 网络」里配了显式代理时，传输层会 `no_proxy()` 再挂显式代理，
//! 这里写进去的环境变量自然被忽略，不会两套代理叠加。
//!
//! 注意：全局 VPN（流量劫持 / tun 模式）不靠系统代理，应用流量本来就被接管，
//! 不需要这里做什么；只有「HTTP 代理」形态才走这条路径。

/// 把 `http.proxyHost` / `http.proxyPort` 归一成 `http://host:port`。
///
/// 纯函数（无 JNI、无副作用），方便单测。任一为空 / 非法就返回 `None`（不猜默认值）。
pub(crate) fn normalize_system_proxy(host: &str, port: &str) -> Option<String> {
    let host = host.trim();
    let port = port.trim();
    if host.is_empty() || host.contains('/') || host.contains(char::is_whitespace) {
        return None;
    }
    // 端口必须是 1..=65535 的十进制；安卓在「未设置」时会给出 `-1` 或空串。
    let port: u16 = port.parse().ok()?;
    if port == 0 {
        return None;
    }
    // IPv6 字面量要加方括号，否则拼出来的 URL 解析不了。
    let host = if host.contains(':') && !host.starts_with('[') {
        format!("[{host}]")
    } else {
        host.to_string()
    };
    Some(format!("http://{host}:{port}"))
}

#[cfg(target_os = "android")]
pub(crate) fn install_android_system_proxy_env() {
    let Some(url) = read_system_proxy() else {
        return;
    };
    // SAFETY: 在 `setup_app` 最早期调用，此时还没有其它线程在读环境变量；
    // 之后也不会再改这两个变量。
    unsafe {
        std::env::set_var("HTTP_PROXY", &url);
        std::env::set_var("HTTPS_PROXY", &url);
    }
    tracing::info!(proxy = %url, "android system proxy detected; routing requests through it");
}

#[cfg(not(target_os = "android"))]
pub(crate) fn install_android_system_proxy_env() {}

#[cfg(target_os = "android")]
fn read_system_proxy() -> Option<String> {
    use jni::objects::{JObject, JString, JValue};
    use jni::{jni_sig, jni_str, Env, JavaVM};

    let android_context = ndk_context::android_context();
    // SAFETY: 两个指针都来自已初始化的进程级上下文（`android-activity` 在 Activity
    // 创建时设置），生命周期覆盖整个进程。
    let vm = unsafe { JavaVM::from_raw(android_context.vm().cast()) };

    let result = vm.attach_current_thread(
        |env: &mut Env| -> Result<Option<String>, jni::errors::Error> {
            // `java.lang.System` 属于 boot class loader，不依赖应用类加载器，
            // 在没有 Java 栈帧的原生线程上也能 `find_class`。
            let system = env.find_class(jni_str!("java/lang/System"))?;
            let read = |env: &mut Env, key: &str| -> Result<String, jni::errors::Error> {
                let key = env.new_string(key)?;
                let value = env.call_static_method(
                    &system,
                    jni_str!("getProperty"),
                    jni_sig!("(Ljava/lang/String;)Ljava/lang/String;"),
                    &[JValue::Object(&key)],
                )?;
                let object: JObject = value.l()?;
                if object.is_null() {
                    // 属性没设置时 `getProperty` 返回 null。
                    return Ok(String::new());
                }
                // jni 0.22：运行时校验的转换（`IsInstanceOf`）+ `try_to_string`。
                let text = env.as_cast::<JString>(&object)?.try_to_string(env)?;
                Ok(text)
            };
            let host = read(env, "http.proxyHost")?;
            let port = read(env, "http.proxyPort")?;
            Ok(normalize_system_proxy(&host, &port))
        },
    );

    match result {
        Ok(url) => url,
        Err(error) => {
            // 读不到就当没有系统代理（保持直连），不能让启动失败。
            tracing::warn!(%error, "failed to read the android system proxy; using direct connection");
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::normalize_system_proxy;

    #[test]
    fn builds_an_http_proxy_url_from_host_and_port() {
        assert_eq!(
            normalize_system_proxy("127.0.0.1", "7897").as_deref(),
            Some("http://127.0.0.1:7897")
        );
        assert_eq!(
            normalize_system_proxy(" 10.0.0.2 ", " 8080 ").as_deref(),
            Some("http://10.0.0.2:8080")
        );
    }

    #[test]
    fn brackets_ipv6_literals() {
        assert_eq!(
            normalize_system_proxy("::1", "7897").as_deref(),
            Some("http://[::1]:7897")
        );
    }

    #[test]
    fn rejects_missing_or_invalid_values() {
        assert_eq!(normalize_system_proxy("", "7897"), None);
        assert_eq!(normalize_system_proxy("127.0.0.1", ""), None);
        // 安卓「未设置」时端口是 -1。
        assert_eq!(normalize_system_proxy("127.0.0.1", "-1"), None);
        assert_eq!(normalize_system_proxy("127.0.0.1", "0"), None);
        assert_eq!(normalize_system_proxy("127.0.0.1", "abc"), None);
        assert_eq!(normalize_system_proxy("127.0.0.1", "70000"), None);
        // 已经带协议 / 路径的值不是主机名。
        assert_eq!(normalize_system_proxy("http://127.0.0.1", "7897"), None);
        assert_eq!(normalize_system_proxy("127.0.0.1/x", "7897"), None);
    }
}
