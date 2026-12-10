use futures_util::future::BoxFuture;
use futures_util::stream::BoxStream;

use vrcx_0_application_core::Result;

/// 服务端响应体字节流: 每个 item 是一次读到的原始字节块。
///
/// 读取侧不按行切分, 也不解析 SSE; 前端拿到原始文本块后自行组帧。
pub type DlcxWatchByteStream = BoxStream<'static, Result<Vec<u8>>>;

/// 一次 SSE 握手结果: HTTP 状态码 + 响应体字节流。
///
/// 状态码判定 (200 / 401 / 403 / 其他) 属于应用层状态机, 出口只如实上报。
pub struct DlcxWatchConnection {
    pub status: u16,
    pub body: DlcxWatchByteStream,
}

/// DLCX 云端观测流的 HTTP 出口。
///
/// 实现方负责建连、发送请求头与逐块读取响应体; 不做任何状态映射或重试,
/// 重试与状态广播由 [`super::DlcxWatchService`] 负责。
pub trait DlcxWatchTransport: Send + Sync {
    fn connect<'a>(&'a self, url: &'a str) -> BoxFuture<'a, Result<DlcxWatchConnection>>;
}
