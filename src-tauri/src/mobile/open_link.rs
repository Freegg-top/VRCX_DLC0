//! 用系统浏览器打开外链（移动端 `app__open_link_mobile`）。
//!
//! 桌面侧的外链走 `app__open_link`（桌面专属，`open` crate 直接拉起默认浏览器）。
//! 安卓没有可执行文件语义，必须发 `Intent.ACTION_VIEW`；这里直接用已有的
//! `jni` + `ndk-context` 依赖（Tauri 安卓底座会在启动时填好进程级上下文），
//! 不引入新的 crate，也不需要额外的 Kotlin 插件。

/// 用系统默认浏览器 / 能处理 http(s) 的应用打开 URL。
#[cfg(target_os = "android")]
pub(crate) fn open_url_in_system_browser(url: &str) -> Result<(), String> {
    use jni::objects::{JObject, JValue};
    use jni::{jni_sig, jni_str, JavaVM};

    // `ndk-context` 由 `android-activity`（tao/wry 的安卓底座）在 Activity 创建时
    // 初始化，与 `mobile::tls` 用的是同一份上下文。
    let android_context = ndk_context::android_context();
    // SAFETY: 两个指针都来自已初始化的进程级上下文，生命周期覆盖整个进程。
    let vm = unsafe { JavaVM::from_raw(android_context.vm().cast()) };
    let raw_context = android_context.context();

    vm.attach_current_thread(|env| -> Result<(), jni::errors::Error> {
        // SAFETY: `raw_context` 是应用 Context（通常是 Activity）的全局引用，
        // 当前线程已附加到 JVM。
        let context = unsafe { JObject::from_raw(env, raw_context.cast()) };
        let url = env.new_string(url)?;
        let uri_class = env.find_class(jni_str!("android/net/Uri"))?;
        let uri = env
            .call_static_method(
                &uri_class,
                jni_str!("parse"),
                jni_sig!("(Ljava/lang/String;)Landroid/net/Uri;"),
                &[JValue::Object(&url)],
            )?
            .l()?;
        let intent_class = env.find_class(jni_str!("android/content/Intent"))?;
        let action = env
            .get_static_field(
                &intent_class,
                jni_str!("ACTION_VIEW"),
                jni_sig!("Ljava/lang/String;"),
            )?
            .l()?;
        let intent = env.new_object(
            &intent_class,
            jni_sig!("(Ljava/lang/String;Landroid/net/Uri;)V"),
            &[JValue::Object(&action), JValue::Object(&uri)],
        )?;
        // FLAG_ACTIVITY_NEW_TASK：从非 Activity 的 Context 启动页面时必须带；
        // 从 Activity 启动时带上也无害（沿用已有任务栈）。
        env.call_method(
            &intent,
            jni_str!("addFlags"),
            jni_sig!("(I)Landroid/content/Intent;"),
            &[JValue::Int(0x1000_0000)],
        )?;
        env.call_method(
            &context,
            jni_str!("startActivity"),
            jni_sig!("(Landroid/content/Intent;)V"),
            &[JValue::Object(&intent)],
        )?;
        Ok(())
    })
    .map_err(|error| format!("start the system browser: {error}"))
}

#[cfg(not(target_os = "android"))]
pub(crate) fn open_url_in_system_browser(_url: &str) -> Result<(), String> {
    // 桌面目标不注册这条命令（只在 `mobile_builder` 的命令面里），能编过即可。
    Err("app__open_link_mobile is only available on Android".into())
}
