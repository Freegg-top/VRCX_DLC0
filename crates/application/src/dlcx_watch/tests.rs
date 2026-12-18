use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::future::BoxFuture;
use futures_util::stream::StreamExt;
use serde_json::Value;
use tokio::sync::mpsc;
use vrcx_0_application_core::{Error, Result, RuntimeEventBus, RuntimeEventSink};

use super::service::{DlcxWatchService, Utf8ChunkDecoder};
use super::transport::{DlcxWatchConnection, DlcxWatchTransport};

const EVENT_WAIT: Duration = Duration::from_secs(5);
const SILENCE_WINDOW: Duration = Duration::from_millis(100);

struct ChannelSink {
    tx: mpsc::UnboundedSender<(String, Value)>,
}

impl RuntimeEventSink for ChannelSink {
    fn emit(&self, event: &str, payload: Value) {
        let _ = self.tx.send((event.to_string(), payload));
    }
}

fn bus_with_events() -> (RuntimeEventBus, mpsc::UnboundedReceiver<(String, Value)>) {
    let bus = RuntimeEventBus::new();
    let (tx, rx) = mpsc::unbounded_channel();
    bus.set_sink(ChannelSink { tx });
    (bus, rx)
}

async fn next_event(rx: &mut mpsc::UnboundedReceiver<(String, Value)>) -> (String, Value) {
    tokio::time::timeout(EVENT_WAIT, rx.recv())
        .await
        .expect("runtime event within 5s")
        .expect("runtime event channel open")
}

async fn expect_silence(rx: &mut mpsc::UnboundedReceiver<(String, Value)>) {
    assert!(
        tokio::time::timeout(SILENCE_WINDOW, rx.recv())
            .await
            .is_err(),
        "unexpected runtime event"
    );
}

enum Step {
    Bytes(Vec<u8>),
    Fail(String),
}

/// 每次 connect 新建一条可控的字节流; 测试通过 send/end 驱动读取与 EOF。
struct LiveTransport {
    status: u16,
    urls: Mutex<Vec<String>>,
    licenses: Mutex<Vec<String>>,
    senders: Mutex<Vec<Option<mpsc::UnboundedSender<Step>>>>,
}

impl LiveTransport {
    fn new(status: u16) -> Self {
        Self {
            status,
            urls: Mutex::new(Vec::new()),
            licenses: Mutex::new(Vec::new()),
            senders: Mutex::new(Vec::new()),
        }
    }

    fn send(&self, index: usize, step: Step) {
        assert!(
            self.try_send(index, step),
            "connection {index} should still be streaming"
        );
    }

    /// 返回 false 表示该连接的读取端已关闭 (任务被 abort 后响应体被 drop)。
    fn try_send(&self, index: usize, step: Step) -> bool {
        match self.senders.lock().unwrap().get(index) {
            Some(Some(sender)) => sender.send(step).is_ok(),
            _ => false,
        }
    }

    fn end(&self, index: usize) {
        self.senders.lock().unwrap()[index] = None;
    }

    fn urls(&self) -> Vec<String> {
        self.urls.lock().unwrap().clone()
    }
}

impl DlcxWatchTransport for LiveTransport {
    fn connect<'a>(
        &'a self,
        url: &'a str,
        license_key: &'a str,
    ) -> BoxFuture<'a, Result<DlcxWatchConnection>> {
        self.urls.lock().unwrap().push(url.to_string());
        self.licenses.lock().unwrap().push(license_key.to_string());
        let (tx, rx) = mpsc::unbounded_channel();
        self.senders.lock().unwrap().push(Some(tx));
        let status = self.status;
        Box::pin(async move {
            let body = futures_util::stream::unfold(rx, |mut rx| async move {
                rx.recv().await.map(|step| {
                    let item = match step {
                        Step::Bytes(bytes) => Ok(bytes),
                        Step::Fail(message) => Err(Error::Custom(message)),
                    };
                    (item, rx)
                })
            })
            .boxed();
            Ok(DlcxWatchConnection { status, body })
        })
    }
}

struct FailingTransport {
    message: String,
}

impl DlcxWatchTransport for FailingTransport {
    fn connect<'a>(
        &'a self,
        _url: &'a str,
        _license_key: &'a str,
    ) -> BoxFuture<'a, Result<DlcxWatchConnection>> {
        let message = self.message.clone();
        Box::pin(async move { Err(Error::Custom(message)) })
    }
}

struct HangingTransport;

impl DlcxWatchTransport for HangingTransport {
    fn connect<'a>(
        &'a self,
        _url: &'a str,
        _license_key: &'a str,
    ) -> BoxFuture<'a, Result<DlcxWatchConnection>> {
        Box::pin(std::future::pending())
    }
}

#[tokio::test]
async fn streams_live_chunks_until_eof_and_reports_closed() {
    let (bus, mut rx) = bus_with_events();
    let transport = Arc::new(LiveTransport::new(200));
    let service = DlcxWatchService::new(transport.clone(), bus);

    service
        .start("https://dlcx.example.com/", " lic key ")
        .expect("start accepts an https base");

    let (name, payload) = next_event(&mut rx).await;
    assert_eq!(name, "dlcx-watch-state");
    assert_eq!(payload["state"], "connecting");
    assert_eq!(payload["message"], Value::Null);
    assert_eq!(payload["httpStatus"], Value::Null);

    let (name, payload) = next_event(&mut rx).await;
    assert_eq!(name, "dlcx-watch-state");
    assert_eq!(payload["state"], "live");
    assert_eq!(payload["httpStatus"], 200);

    transport.send(0, Step::Bytes(b"data: {\"id\":1}\n\n".to_vec()));
    let (name, payload) = next_event(&mut rx).await;
    assert_eq!(name, "dlcx-watch-chunk");
    assert_eq!(payload["chunk"], "data: {\"id\":1}\n\n");

    transport.end(0);
    let (name, payload) = next_event(&mut rx).await;
    assert_eq!(name, "dlcx-watch-state");
    assert_eq!(payload["state"], "closed");
    assert_eq!(payload["message"], Value::Null);
    assert_eq!(payload["httpStatus"], Value::Null);

    // 凭证通过请求头单独传给出层，网址里不能出现。
    assert_eq!(
        transport.urls(),
        vec!["https://dlcx.example.com/v1/watch".to_string()]
    );
    assert_eq!(
        transport.licenses.lock().unwrap().clone(),
        vec!["lic key".to_string()]
    );
}

#[tokio::test]
async fn maps_handshake_status_to_invalid_expired_or_error() {
    for (status, expected_state) in [(401, "invalid"), (403, "expired"), (500, "error")] {
        let (bus, mut rx) = bus_with_events();
        let transport = Arc::new(LiveTransport::new(status));
        let service = DlcxWatchService::new(transport, bus);

        service
            .start("https://dlcx.example.com", "lic")
            .expect("start accepts an https base");

        let (_, payload) = next_event(&mut rx).await;
        assert_eq!(payload["state"], "connecting");

        let (name, payload) = next_event(&mut rx).await;
        assert_eq!(name, "dlcx-watch-state");
        assert_eq!(payload["state"], expected_state);
        assert_eq!(payload["httpStatus"], status);
        assert!(payload["message"]
            .as_str()
            .is_some_and(|text| !text.is_empty()));

        expect_silence(&mut rx).await;
    }
}

#[tokio::test]
async fn stream_read_failure_closes_with_the_error_message() {
    let (bus, mut rx) = bus_with_events();
    let transport = Arc::new(LiveTransport::new(200));
    let service = DlcxWatchService::new(transport.clone(), bus);

    service
        .start("https://dlcx.example.com", "lic")
        .expect("start accepts an https base");
    next_event(&mut rx).await;
    next_event(&mut rx).await;

    transport.send(0, Step::Fail("connection reset".into()));
    let (name, payload) = next_event(&mut rx).await;
    assert_eq!(name, "dlcx-watch-state");
    assert_eq!(payload["state"], "closed");
    assert!(payload["message"]
        .as_str()
        .is_some_and(|text| text.contains("connection reset")));
}

#[tokio::test]
async fn connect_failure_emits_error_without_http_status() {
    let (bus, mut rx) = bus_with_events();
    let service = DlcxWatchService::new(
        Arc::new(FailingTransport {
            message: "dns lookup failed".into(),
        }),
        bus,
    );

    service
        .start("https://dlcx.example.com", "lic")
        .expect("start accepts an https base");

    let (_, payload) = next_event(&mut rx).await;
    assert_eq!(payload["state"], "connecting");

    let (name, payload) = next_event(&mut rx).await;
    assert_eq!(name, "dlcx-watch-state");
    assert_eq!(payload["state"], "error");
    assert_eq!(payload["httpStatus"], Value::Null);
    assert!(payload["message"]
        .as_str()
        .is_some_and(|text| text.contains("dns lookup failed")));
}

#[tokio::test(start_paused = true)]
async fn handshake_timeout_emits_error() {
    let (bus, mut rx) = bus_with_events();
    let service = DlcxWatchService::new(Arc::new(HangingTransport), bus);

    service
        .start("https://dlcx.example.com", "lic")
        .expect("start accepts an https base");

    let (_, payload) = rx.recv().await.expect("connecting event");
    assert_eq!(payload["state"], "connecting");

    // 暂停时钟下运行时自动快进到 15s 握手超时。
    let (name, payload) = rx.recv().await.expect("timeout event");
    assert_eq!(name, "dlcx-watch-state");
    assert_eq!(payload["state"], "error");
    assert!(payload["message"]
        .as_str()
        .is_some_and(|text| text.contains("15s")));
}

#[tokio::test]
async fn invalid_inputs_fail_without_emitting_events() {
    let (bus, mut rx) = bus_with_events();
    let transport = Arc::new(LiveTransport::new(200));
    let service = DlcxWatchService::new(transport.clone(), bus);

    assert!(service.start("http://dlcx.example.com", "lic").is_err());
    assert!(service.start("", "lic").is_err());
    assert!(service.start("dlcx.example.com", "lic").is_err());
    assert!(service.start("https://dlcx.example.com", "   ").is_err());

    assert!(transport.urls().is_empty());
    expect_silence(&mut rx).await;
}

#[tokio::test]
async fn stop_is_idempotent_and_silences_the_aborted_stream() {
    let (bus, mut rx) = bus_with_events();
    let transport = Arc::new(LiveTransport::new(200));
    let service = DlcxWatchService::new(transport.clone(), bus);

    service
        .start("https://dlcx.example.com", "lic")
        .expect("start accepts an https base");
    next_event(&mut rx).await;
    next_event(&mut rx).await;

    service.stop().expect("stop succeeds");
    service.stop().expect("stop stays idempotent");

    transport.send(0, Step::Bytes(b"data: {}\n\n".to_vec()));
    expect_silence(&mut rx).await;
}

#[tokio::test]
async fn stop_without_a_running_stream_is_ok() {
    let (bus, mut rx) = bus_with_events();
    let service = DlcxWatchService::new(Arc::new(LiveTransport::new(200)), bus);

    service.stop().expect("stop without start is a no-op");
    expect_silence(&mut rx).await;
}

#[tokio::test]
async fn start_replaces_the_previous_stream() {
    let (bus, mut rx) = bus_with_events();
    let transport = Arc::new(LiveTransport::new(200));
    let service = DlcxWatchService::new(transport.clone(), bus);

    service
        .start("https://dlcx.example.com", "first")
        .expect("first start");
    next_event(&mut rx).await;
    next_event(&mut rx).await;

    service
        .start("https://dlcx.example.com", "second")
        .expect("second start replaces the first");
    let (_, payload) = next_event(&mut rx).await;
    assert_eq!(payload["state"], "connecting");
    let (_, payload) = next_event(&mut rx).await;
    assert_eq!(payload["state"], "live");

    // 旧连接仍在, 但旧任务已 abort: 读取端已关闭, 不会再产生事件。
    assert!(!transport.try_send(0, Step::Bytes(b"stale".to_vec())));
    expect_silence(&mut rx).await;

    transport.send(1, Step::Bytes(b"fresh".to_vec()));
    let (name, payload) = next_event(&mut rx).await;
    assert_eq!(name, "dlcx-watch-chunk");
    assert_eq!(payload["chunk"], "fresh");
}

#[tokio::test]
async fn splits_multibyte_characters_across_byte_chunks_without_corruption() {
    let (bus, mut rx) = bus_with_events();
    let transport = Arc::new(LiveTransport::new(200));
    let service = DlcxWatchService::new(transport.clone(), bus);

    service
        .start("https://dlcx.example.com", "lic")
        .expect("start accepts an https base");
    next_event(&mut rx).await;
    next_event(&mut rx).await;

    let text = "好友上线";
    let bytes = text.as_bytes();
    transport.send(0, Step::Bytes(bytes[..1].to_vec()));
    transport.send(0, Step::Bytes(bytes[1..4].to_vec()));
    transport.send(0, Step::Bytes(bytes[4..].to_vec()));
    transport.end(0);

    let mut streamed = String::new();
    loop {
        let (name, payload) = next_event(&mut rx).await;
        if name == "dlcx-watch-chunk" {
            streamed.push_str(payload["chunk"].as_str().unwrap());
            continue;
        }
        assert_eq!(payload["state"], "closed");
        break;
    }
    assert_eq!(streamed, text);
}

#[test]
fn utf8_decoder_replaces_invalid_sequences_and_flushes_the_tail() {
    let mut decoder = Utf8ChunkDecoder::default();
    assert_eq!(decoder.push(b"ok"), "ok");
    assert_eq!(decoder.push(&[0xff, 0xfe]), "\u{fffd}\u{fffd}");
    assert_eq!(decoder.push(&[0xe5, 0xa5]), "");
    assert_eq!(decoder.push(&[0xbd]), "好");
    assert_eq!(decoder.push(&[0xe5]), "");
    assert_eq!(decoder.finish(), "\u{fffd}");
}
