//! 安卓 TLS 证书校验器初始化。
//!
//! reqwest 在安卓上默认用 `rustls-platform-verifier`，它要通过 JNI 调 Android 的
//! TrustManager。**在没有初始化之前，任何 HTTPS 握手都会 panic**
//! （`Expect rustls-platform-verifier to be initialized`），所以这一步必须在
//! 启动最早期、任何网络请求之前完成，而且整个进程只需一次。
//!
//! 配套的 Kotlin 组件由 Gradle 引入（`rustls:rustls-platform-verifier`，版本必须与
//! `Cargo.lock` 里的 `rustls-platform-verifier-android` 一致），见
//! `agents-work/android-setup/patch-android-debug.mjs`。

#[cfg(target_os = "android")]
pub(crate) fn init_platform_certificate_verifier() {
    use jni::objects::JObject;
    use jni::{Env, JavaVM};

    // `ndk-context` 由 `android-activity`（tao/wry 的安卓底座）在 Activity 创建时初始化，
    // 给出的是本进程的 JVM 与应用 Context。
    let android_context = ndk_context::android_context();
    // SAFETY: 两个指针都来自上面已初始化的进程级上下文，生命周期覆盖整个进程。
    let vm = unsafe { JavaVM::from_raw(android_context.vm().cast()) };
    let raw_context = android_context.context();

    let result = vm.attach_current_thread(|env: &mut Env| -> Result<(), jni::errors::Error> {
        // SAFETY: `raw_context` 是应用 Context 的全局引用，线程已附加到 JVM。
        let context = unsafe { JObject::from_raw(env, raw_context.cast()) };
        rustls_platform_verifier::android::init_with_env(env, context)
    });

    match result {
        Ok(()) => tracing::info!("android certificate verifier initialized"),
        Err(error) => tracing::error!(
            %error,
            "failed to initialize the android certificate verifier; HTTPS requests will panic"
        ),
    }
}

#[cfg(not(target_os = "android"))]
pub(crate) fn init_platform_certificate_verifier() {}
