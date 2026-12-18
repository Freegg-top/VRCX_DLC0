//! 第三方网站接口的纯逻辑层（不发 HTTP）：请求签名、响应解析、登录态整理。
//!
//! 桌面壳里的 Tauri 命令只负责发请求和读写本地配置，所有可以脱离网络验证的
//! 计算都放在这里，方便单元测试。

pub mod bili;
pub mod bili_live;
pub mod danmaku;
pub mod lyric;
pub mod netease;
pub mod netease_client;
