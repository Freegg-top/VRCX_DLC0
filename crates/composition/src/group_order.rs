use std::sync::Arc;

pub trait GroupOrderSource: Send + Sync {
    fn read_group_order(&self, user_id: &str) -> Vec<String>;
}

pub struct UnavailableGroupOrderSource;

impl GroupOrderSource for UnavailableGroupOrderSource {
    fn read_group_order(&self, _user_id: &str) -> Vec<String> {
        Vec::new()
    }
}

/// 把宿主注入的 [`GroupOrderSource`] 适配成第二通道的分组顺序端口。
///
/// 两类账号共用同一个来源（同一份注册表 / 配置），按各自 user id 读取：
/// 内部会话账号由主通道 tick 使用，其余账号由第二通道轮询使用。
pub struct SharedSecondaryGroupOrderSource {
    source: Arc<dyn GroupOrderSource>,
}

impl SharedSecondaryGroupOrderSource {
    pub fn new(source: Arc<dyn GroupOrderSource>) -> Self {
        Self { source }
    }
}

impl vrcx_0_application::accounts::SecondaryGroupOrderSource for SharedSecondaryGroupOrderSource {
    fn group_order(&self, user_id: &str) -> Vec<String> {
        self.source.read_group_order(user_id)
    }
}
