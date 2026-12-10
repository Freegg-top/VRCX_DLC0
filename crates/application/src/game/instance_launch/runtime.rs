use std::sync::Arc;

use vrcx_0_application_core::{Result, RuntimeAuthScope};
use vrcx_0_contracts::vrchat_api::VrchatScope;
use vrcx_0_core::OwnerId;

use crate::accounts::ActingAccountClient;

use super::{
    join_instance_launch, InstanceLaunchApiFuture, InstanceLaunchDeps, InstanceLaunchHttpClient,
    InstanceLaunchInput, InstanceLaunchOutcome, InstanceLaunchPipe,
};

#[derive(Clone)]
pub struct InstanceLaunchRuntime {
    api: Arc<dyn InstanceLaunchHttpClient>,
    launch_pipe: Arc<dyn InstanceLaunchPipe>,
    /// 动作身份（多账号）：`actingUserId` 指向其他已保存账号时用其隔离客户端。
    acting: Option<Arc<dyn ActingAccountClient>>,
    auth_scope: Option<RuntimeAuthScope>,
}

impl InstanceLaunchRuntime {
    pub fn new(
        api: Arc<dyn InstanceLaunchHttpClient>,
        launch_pipe: Arc<dyn InstanceLaunchPipe>,
    ) -> Self {
        Self {
            api,
            launch_pipe,
            acting: None,
            auth_scope: None,
        }
    }

    /// 装配动作身份端口；缺省不装配时 `actingUserId` 按主会话执行（零回归）。
    pub fn with_acting(
        mut self,
        auth_scope: RuntimeAuthScope,
        acting: Arc<dyn ActingAccountClient>,
    ) -> Self {
        self.acting = Some(acting);
        self.auth_scope = Some(auth_scope);
        self
    }

    pub async fn join(&self, input: InstanceLaunchInput) -> Result<InstanceLaunchOutcome> {
        if let (Some(acting), Some(auth_scope)) = (self.acting.as_ref(), self.auth_scope.as_ref()) {
            let active_user_id = auth_scope.snapshot().current_user_id;
            if let Some(owner) =
                crate::accounts::acting_target(input.acting_user_id.as_ref(), &active_user_id)
                    .map(|owner| OwnerId::new(owner.as_str().to_string()))
            {
                // 动作身份只发 self invite：不去打开本机 VRChat（那是活跃账号的会话）。
                let client = ActingInstanceLaunchHttpClient {
                    acting: acting.as_ref(),
                    owner: &owner,
                };
                return join_instance_launch(
                    &InstanceLaunchDeps {
                        api: &client,
                        launch_pipe: &NoOpenLaunchPipe,
                    },
                    input,
                )
                .await;
            }
        }
        join_instance_launch(
            &InstanceLaunchDeps {
                api: self.api.as_ref(),
                launch_pipe: self.launch_pipe.as_ref(),
            },
            input,
        )
        .await
    }
}

/// 动作身份路径不做本机启动：`Auto` 会自然回退到 self invite。
struct NoOpenLaunchPipe;

impl InstanceLaunchPipe for NoOpenLaunchPipe {
    fn try_open_vrchat_launch_url(&self, _launch_url: &str) -> Result<bool> {
        Ok(false)
    }
}

struct ActingInstanceLaunchHttpClient<'a> {
    acting: &'a dyn ActingAccountClient,
    owner: &'a OwnerId,
}

impl InstanceLaunchHttpClient for ActingInstanceLaunchHttpClient<'_> {
    fn instance_short_name<'a>(
        &'a self,
        _endpoint: &'a str,
        world_id: &'a str,
        instance_id: &'a str,
    ) -> InstanceLaunchApiFuture<'a> {
        Box::pin(async move {
            let endpoint = self.acting.endpoint(self.owner)?;
            let (_, _, request) = vrcx_0_vrchat_protocol::instances::instance_short_name_get_input(
                endpoint,
                world_id.to_string(),
                instance_id.to_string(),
                String::new(),
            )?;
            self.acting
                .send(self.owner, request, VrchatScope::Vrchat)
                .await
        })
    }

    fn self_invite<'a>(
        &'a self,
        _endpoint: &'a str,
        world_id: &'a str,
        instance_id: &'a str,
        short_name: &'a str,
    ) -> InstanceLaunchApiFuture<'a> {
        Box::pin(async move {
            let endpoint = self.acting.endpoint(self.owner)?;
            let (_, _, request) = vrcx_0_vrchat_protocol::instances::instance_self_invite_input(
                endpoint,
                world_id.to_string(),
                instance_id.to_string(),
                short_name.to_string(),
            )?;
            self.acting
                .send(self.owner, request, VrchatScope::Vrchat)
                .await
        })
    }
}
