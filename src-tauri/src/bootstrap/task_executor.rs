//! `RuntimeTaskExecutor` 的 Tauri 实现。
//!
//! 从 `adapters.rs` 抽出来单独成模块：`adapters.rs` 整个是桌面壳（托盘菜单、
//! 更新器插件、桌面通知适配），而任务执行器与平台无关，移动端壳同样要用
//! （`AppState::new` 需要一个 `Arc<dyn RuntimeTaskExecutor>`）。

use vrcx_0_application_core::{
    RuntimeTask, RuntimeTaskExecutor, RuntimeTaskHandle, TaskJoinFuture, TokioTaskHandle,
};

#[derive(Clone)]
pub(crate) struct TauriRuntimeTaskExecutor;

fn block_on_task_join(future: TaskJoinFuture<'_>) -> Option<bool> {
    block_on_runtime_task(future)
}

/// 在 tokio 运行时上阻塞等待一个 future。
///
/// - 当前线程在 multi-thread runtime 的 worker 上：`block_in_place` + `block_on`；
/// - 当前线程在 current-thread runtime 上：返回 `None`（调用方自己决定怎么等）；
/// - 不在任何 runtime 上：直接 `tauri::async_runtime::block_on`。
pub(crate) fn block_on_runtime_task<F>(future: F) -> Option<F::Output>
where
    F: std::future::Future,
{
    match tokio::runtime::Handle::try_current() {
        Ok(handle) if handle.runtime_flavor() == tokio::runtime::RuntimeFlavor::MultiThread => {
            Some(tokio::task::block_in_place(|| handle.block_on(future)))
        }
        Ok(_) => None,
        Err(_) => Some(tauri::async_runtime::block_on(future)),
    }
}

impl RuntimeTaskExecutor for TauriRuntimeTaskExecutor {
    fn spawn(&self, task: RuntimeTask) -> Box<dyn RuntimeTaskHandle> {
        Box::new(TokioTaskHandle::new(
            tauri::async_runtime::handle().inner().spawn(task),
            block_on_task_join,
        ))
    }
}
