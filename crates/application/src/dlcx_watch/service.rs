use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::StreamExt;
use vrcx_0_application_core::{Error, Result, RuntimeEventBus};
use vrcx_0_contracts::dlcx_watch::{
    dlcx_watch_url, DlcxWatchChunkPayload, DlcxWatchState, DlcxWatchStatePayload,
};

use super::transport::DlcxWatchTransport;

/// 握手超时: 15 秒内拿不到响应头按网络错误处理, 由前端退避重连。
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(15);
const HANDSHAKE_TIMEOUT_MESSAGE: &str = "DLCX watch handshake timed out after 15s.";

struct WatchSlot {
    /// 每次 start/stop 递增; 事件发射前比对, 旧任务的收尾事件一律丢弃。
    generation: u64,
    task: Option<tokio::task::JoinHandle<()>>,
}

struct DlcxWatchServiceInner {
    transport: Arc<dyn DlcxWatchTransport>,
    event_bus: RuntimeEventBus,
    slot: Mutex<WatchSlot>,
}

/// DLCX 云端观测流 (SSE) 的 Rust 侧单例。
///
/// 全局语义: 云端流不属于任何 VRChat 账号, 事件不带 owner 维度。
/// 同一时刻只允许一条流; `start` 会先 abort 旧任务, `stop` 幂等。
#[derive(Clone)]
pub struct DlcxWatchService {
    inner: Arc<DlcxWatchServiceInner>,
}

impl DlcxWatchService {
    pub fn new(transport: Arc<dyn DlcxWatchTransport>, event_bus: RuntimeEventBus) -> Self {
        Self {
            inner: Arc::new(DlcxWatchServiceInner {
                transport,
                event_bus,
                slot: Mutex::new(WatchSlot {
                    generation: 0,
                    task: None,
                }),
            }),
        }
    }

    /// 启动流。地址非法时返回错误且不发射任何事件。
    ///
    /// 重复调用会先停掉旧流: 旧任务被 abort, 其后续事件因代次不匹配而丢弃。
    /// 必须在 tokio 运行时内调用 (内部 `tokio::spawn` 持有长连接任务)。
    pub fn start(&self, base_url: &str, license_key: &str) -> Result<()> {
        let license_key = license_key.trim();
        if license_key.is_empty() {
            return Err(Error::Custom("DLCX watch requires a license key.".into()));
        }
        let url = dlcx_watch_url(base_url, license_key)
            .map_err(|error| Error::Custom(error.to_string()))?;

        let generation = {
            let mut slot = self.inner.slot.lock().unwrap();
            slot.generation = slot.generation.wrapping_add(1);
            if let Some(task) = slot.task.take() {
                task.abort();
            }
            slot.generation
        };
        self.inner
            .emit_state(generation, DlcxWatchState::Connecting, None, None);

        let inner = Arc::clone(&self.inner);
        // 凭证通过请求头发送（见 DlcxWatchTransport），不进网址。
        let license_key = license_key.to_string();
        let task = tokio::spawn(async move { inner.run(generation, url, license_key).await });

        let mut slot = self.inner.slot.lock().unwrap();
        if slot.generation == generation {
            slot.task = Some(task);
        } else {
            // 并发 start/stop 抢先推进了代次: 本次任务作废。
            task.abort();
        }
        Ok(())
    }

    /// 停止流 (幂等)。不发射任何事件, 旧任务在 await 点被 abort。
    pub fn stop(&self) -> Result<()> {
        let mut slot = self.inner.slot.lock().unwrap();
        slot.generation = slot.generation.wrapping_add(1);
        if let Some(task) = slot.task.take() {
            task.abort();
        }
        Ok(())
    }
}

impl DlcxWatchServiceInner {
    fn emit_state(
        &self,
        generation: u64,
        state: DlcxWatchState,
        message: Option<String>,
        http_status: Option<u16>,
    ) {
        // 持锁发射: start/stop 在同一把锁上推进代次, 保证「旧任务 abort 后不再发事件」。
        let slot = self.slot.lock().unwrap();
        if slot.generation != generation {
            return;
        }
        self.event_bus
            .emit(DlcxWatchStatePayload::new(state, message, http_status));
    }

    fn emit_chunk(&self, generation: u64, chunk: String) {
        let slot = self.slot.lock().unwrap();
        if slot.generation != generation {
            return;
        }
        self.event_bus.emit(DlcxWatchChunkPayload::new(chunk));
    }

    async fn run(&self, generation: u64, url: String, license_key: String) {
        let connection = match tokio::time::timeout(
            HANDSHAKE_TIMEOUT,
            self.transport.connect(&url, &license_key),
        )
        .await
        {
            Ok(Ok(connection)) => connection,
            Ok(Err(error)) => {
                self.emit_state(
                    generation,
                    DlcxWatchState::Error,
                    Some(error.to_string()),
                    None,
                );
                return;
            }
            Err(_) => {
                self.emit_state(
                    generation,
                    DlcxWatchState::Error,
                    Some(HANDSHAKE_TIMEOUT_MESSAGE.into()),
                    None,
                );
                return;
            }
        };

        let status = connection.status;
        if status != 200 {
            let (state, message) = match status {
                401 => (
                    DlcxWatchState::Invalid,
                    "DLCX license key is invalid.".to_string(),
                ),
                403 => (
                    DlcxWatchState::Expired,
                    "DLCX license has expired.".to_string(),
                ),
                _ => (
                    DlcxWatchState::Error,
                    format!("DLCX watch handshake failed with HTTP {status}."),
                ),
            };
            self.emit_state(generation, state, Some(message), Some(status));
            return;
        }

        // 先发 live 再读 body, 前端据此切到流式接收态。
        self.emit_state(generation, DlcxWatchState::Live, None, Some(status));

        let mut body = connection.body;
        let mut decoder = Utf8ChunkDecoder::default();
        while let Some(item) = body.next().await {
            match item {
                Ok(bytes) => {
                    let text = decoder.push(&bytes);
                    if !text.is_empty() {
                        self.emit_chunk(generation, text);
                    }
                }
                Err(error) => {
                    // 读中断: 已建立的流结束, 交给前端退避重连。
                    self.emit_state(
                        generation,
                        DlcxWatchState::Closed,
                        Some(error.to_string()),
                        None,
                    );
                    return;
                }
            }
        }

        let tail = decoder.finish();
        if !tail.is_empty() {
            self.emit_chunk(generation, tail);
        }
        self.emit_state(generation, DlcxWatchState::Closed, None, None);
    }
}

/// 按字节块做 UTF-8 解码: 块边界可能切断多字节字符, 尾部不完整序列留到下一块。
///
/// 无法组成合法字符的字节按 lossy 规则替换为 U+FFFD, 与直接 `from_utf8_lossy`
/// 的语义一致, 但不会在块边界处误伤正常的 CJK 字符。
#[derive(Default)]
pub(super) struct Utf8ChunkDecoder {
    carry: Vec<u8>,
}

impl Utf8ChunkDecoder {
    pub(super) fn push(&mut self, bytes: &[u8]) -> String {
        self.carry.extend_from_slice(bytes);
        match std::str::from_utf8(&self.carry) {
            Ok(text) => {
                let decoded = text.to_string();
                self.carry.clear();
                decoded
            }
            Err(error) => {
                let valid_up_to = error.valid_up_to();
                let mut decoded = String::from_utf8_lossy(&self.carry[..valid_up_to]).into_owned();
                let rest = &self.carry[valid_up_to..];
                let incomplete_tail = error.error_len().is_none() && rest.len() <= 3;
                if incomplete_tail {
                    let rest = rest.to_vec();
                    self.carry = rest;
                } else {
                    decoded.push_str(&String::from_utf8_lossy(rest));
                    self.carry.clear();
                }
                decoded
            }
        }
    }

    pub(super) fn finish(&mut self) -> String {
        let decoded = String::from_utf8_lossy(&self.carry).into_owned();
        self.carry.clear();
        decoded
    }
}
