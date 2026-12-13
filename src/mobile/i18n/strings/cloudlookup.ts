/**
 * 云端 DLCX 查询页文案（第 5 波）。
 *
 * 键与桌面 `view.feed.cloud_lookup.*` 一一对应（少数手机端新增键：整页失败 / 宿主不可用 /
 * 重复添加 / 隔离目标提示 / 二次确认的按钮文案）。中英两份的键必须一一对应
 * （`mobileStrings.ts` 按中文那份做类型，漏键 / 多键都会在类型检查时暴露）。
 *
 * 插值用**单花括号** `{name}`（共用的 i18next 实例把插值定成单花括号）。
 */
export const cloudlookupZhCN = {
    cloudlookup: {
        title: '云端查询',
        description:
            '独立保存查询目标，只读查看云端历史，并在明确确认后执行历史回溯。',
        loading: '正在读取查询目标…',
        load_failed: '读取查询目标失败',
        host_unavailable: '未连接宿主',
        host_unavailable_hint:
            '云端查询要走宿主代发请求；在安卓宿主内运行后即可使用。',

        // 卡密门（卡密 / 接口地址的落点在设置页「云端 DLCX」）
        license_required_title: '需要 DLCX 授权',
        license_required_description:
            '请先配置有效的 DLCX 卡密，再查询云端历史。',
        license_status_missing: '还没有填写卡密。',
        probe_invalid: '卡密无效，请检查后重试。',
        probe_expired: '卡密已吊销或过期。',
        probe_offline: '无法连接云端服务，请检查网络或 API 根地址。',
        configure_license: '前往 DLCX 设置',
        probe_again: '重新检测',

        // 目标输入
        input_label: '玩家名称、用户 ID 或资料链接',
        input_placeholder: '玩家名称、usr_... ID 或 VRChat 资料链接',
        input_hint: '回车、添加目标和选择候选仅添加目标，绝不会创建云端搜索。',
        input_self: '仅支持查询其他玩家。',
        input_not_found:
            '未找到匹配的玩家，请改用 usr_... ID 或 VRChat 资料链接。',
        input_ambiguous: '该名称匹配到多个玩家，请改用 usr_... ID 或资料链接。',
        add_target: '添加目标',
        added: '已添加云端查询目标',
        target_duplicate: '该玩家已在查询目标里。',
        target_invalid: '目标 ID 无效，请使用 usr_... 形式的用户 ID。',
        add_failed: '添加查询目标失败',

        // 目标列表
        targets_empty_title: '暂无查询目标',
        targets_empty_description:
            '添加玩家后可在此独立查看其云端历史，不会加入关注名单。',
        open_profile: '打开 {name} 的资料',
        remove_target: '从云端查询移除 {name}',
        remove_confirm_title: '移除云端查询目标',
        remove_confirm_description:
            '确定移除对 {name} 的云端查询吗？移除后不再显示其云端活动与同行数据。本地云端观测数据不受影响。',
        remove_confirm_action: '移除',
        removed: '已移除 {name} 的云端查询',
        remove_failed: '移除查询目标失败',

        // 云端历史回溯（轻量搜索）
        backfill: '云端历史回溯',
        backfill_confirm_title: '开始云端历史回溯？',
        backfill_confirm_description:
            '这将为 {name} 消耗一次搜索额度，开始前有 {count} 次剩余额度。',
        search_pending: '正在进行云端历史回溯',
        cancel: '取消',
        search_cancelled: '云端历史回溯已在本地停止。',
        continue_query: '继续查询',
        no_quota: '云端搜索额度已用完，未创建搜索。',
        quota_unavailable: '额度状态暂不可用，请稍后重试。未创建搜索。',
        backfill_quota: '云端因剩余额度不足拒绝了本次回溯。未重复创建搜索。',
        backfill_busy:
            '该目标已有进行中的云端搜索。请从记录区继续使用现有搜索，不要重复创建。',
        backfill_failed: '云端未能开始本次历史回溯。',
        search_failed: '云端搜索在检查历史时报告失败。',
        poll_failed: '多次重试后仍无法查询搜索状态。',
        search_unknown_status: '搜索返回未知终态，已停止轮询。',
        isolated_target: '该玩家已被云端隔离，无法查询其云端数据。',

        // 通用错误
        network_error: '无法连接云端服务，请检查网络后重试。',
        authorization_error:
            '云端授权缺失、无效或已过期，请检查 DLCX 设置后重试。',
        query_error: '云端历史加载失败，已有记录会保留，可重试。',

        // 历史区块
        recent_activity: '最近云端活动',
        history_loading: '正在加载最近历史…',
        history_loading_more: '正在加载更多…',
        history_loaded: '已加载 {count} 条',
        history_empty: '暂无该玩家的云端活动记录。',
        segment_observations: '{count} 次观测',
        previous_names_title: '观测到的曾用名',
        previous_names_description:
            '以下区间为观测到该昵称的大致时间，并非精确的改名时间。',
        previous_name_observations: '观测到 {count} 次',
        unknown_location: '未知位置',
        instance: '实例',
        access_region: '接入区域',
        recorded: '最新实际记录时间',
        client: '客户端',
        details: '详情',
        detail_nickname: '昵称',
        detail_statusDescription: '状态描述',
        detail_inVR: '是否在 VR 中',
        detail_avatarId: '模型 ID',
        detail_iconUrl: '图标 URL',
        detail_tags: '标签',
        detail_userId: '用户 ID',
        yes: '是',
        no: '否',
        archive_offline: '冷归档当前离线，仍展示已获取的记录。',
        load_more: '加载更多',
        show_more: '显示更多',

        // 全量回溯工单
        lookup_title: '全量回溯',
        lookup_submit: '发起全量回溯',
        lookup_confirm_title: '开始全量历史回溯？',
        lookup_confirm_description:
            '将为 {name} 提交一份全量回溯工单，完成后结果会出现在云端历史区块。',
        lookup_running: '全量回溯进行中',
        lookup_progress: '进度：{scanned} / {total}',
        lookup_done: '全量回溯完成，正在刷新云端历史…',
        lookup_busy: '该目标已有进行中的回溯工单。',
        lookup_failed: '云端未能受理本次回溯工单。',
        lookup_unknown_status: '回溯工单返回未知状态，已停止轮询。',

        // 高频同行
        companions_title: '高频同行玩家',
        companions_co_seen: '同处 {count} 次',
        companions_last_seen: '最后同处 {time}',
        companions_first_seen: '首次同处 {time}',
        companions_loading: '加载中…',
        companions_empty: '暂无云端同行数据',
        companions_error: '同行数据加载失败，可重试。',
        isolation_unavailable: '隔离名单暂不可用，云端同行与名册数据保持隐藏。',

        // 实例名册
        roster_title: '实例名册',
        roster_input_label: '实例 location',
        roster_input_placeholder: 'wrld_...:12345',
        roster_input_invalid: '请输入完整 location，例如 wrld_...:12345。',
        roster_query: '查询',
        roster_loading: '正在加载名册…',
        roster_empty: '该实例暂无观测记录。',
        roster_error: '名册加载失败，可重试。'
    }
};

export const cloudlookupEn = {
    cloudlookup: {
        title: 'Cloud Lookup',
        description:
            'Keep an independent list of players for read-only cloud history and explicitly confirmed backfills.',
        loading: 'Loading lookup targets…',
        load_failed: 'Failed to load lookup targets',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'Cloud lookup requests are proxied by the host. Run the app inside the Android host to use it.',

        // License gate (the key / endpoint live in Settings > Cloud DLCX)
        license_required_title: 'DLCX authorization required',
        license_required_description:
            'Configure a valid DLCX license before querying cloud history.',
        license_status_missing: 'No license key has been entered yet.',
        probe_invalid: 'License rejected. Check the key and retry.',
        probe_expired: 'License is revoked or expired.',
        probe_offline:
            'Cloud service unreachable. Check your connection or the API base URL.',
        configure_license: 'Open DLCX Settings',
        probe_again: 'Check again',

        // Target input
        input_label: 'Player name, user ID, or profile link',
        input_placeholder: 'Player name, usr_... ID, or VRChat profile link',
        input_hint:
            'Enter, Add Target, and candidate selection only add a target. They never create a cloud search.',
        input_self: 'You can only look up other players.',
        input_not_found:
            'No matching player found. Enter a usr_... ID or a VRChat profile link instead.',
        input_ambiguous:
            'Multiple players share this name. Enter a usr_... ID or a profile link instead.',
        add_target: 'Add Target',
        added: 'Cloud lookup target added',
        target_duplicate: 'This player is already a lookup target.',
        target_invalid: 'Invalid target ID. Use a usr_... user ID.',
        add_failed: 'Failed to add the lookup target',

        // Target list
        targets_empty_title: 'No lookup targets',
        targets_empty_description:
            'Add a player to keep their cloud history lookup here independently of the Watch List.',
        open_profile: "Open {name}'s profile",
        remove_target: 'Remove {name} from Cloud Lookup',
        remove_confirm_title: 'Remove cloud lookup target?',
        remove_confirm_description:
            'Remove cloud lookup for {name}? Their cloud activity and companion data will no longer be shown here. Local cloud observation data is unaffected.',
        remove_confirm_action: 'Remove',
        removed: 'Removed cloud lookup for {name}',
        remove_failed: 'Failed to remove the lookup target',

        // Cloud history backfill (lightweight search)
        backfill: 'Cloud history backfill',
        backfill_confirm_title: 'Start cloud history backfill?',
        backfill_confirm_description:
            'This consumes one search for {name}. {count} searches remain before starting.',
        search_pending: 'Cloud history backfill is running',
        cancel: 'Cancel',
        search_cancelled: 'Cloud history backfill was stopped locally.',
        continue_query: 'Continue query',
        no_quota: 'No cloud searches remain. No search was created.',
        quota_unavailable:
            'Quota status is temporarily unavailable. Please retry later; no search was created.',
        backfill_quota:
            'The cloud rejected this backfill because no searches remain. No new search was created.',
        backfill_busy:
            'This target already has an active cloud search. Reuse it from the record area instead of creating another.',
        backfill_failed: 'The cloud could not start this history backfill.',
        search_failed:
            'The cloud search reported a failure while checking history.',
        poll_failed:
            'Search status could not be checked after several retries.',
        search_unknown_status:
            'The search returned an unknown final state and has stopped polling.',
        isolated_target:
            'This player is isolated by the cloud service; their cloud data cannot be queried.',

        // Shared errors
        network_error:
            'The cloud service could not be reached. Check your connection and retry.',
        authorization_error:
            'Cloud authorization is missing, invalid, or expired. Check DLCX settings and retry.',
        query_error:
            'Cloud history could not be loaded. Existing records are preserved; you can retry.',

        // History section
        recent_activity: 'Recent cloud activity',
        history_loading: 'Loading the latest history…',
        history_loading_more: 'Loading more…',
        history_loaded: 'Loaded {count} records',
        history_empty: 'No cloud activity recorded for this player.',
        segment_observations: '{count} observations',
        previous_names_title: 'Observed previous names',
        previous_names_description:
            'Date ranges show when each name was observed, not the exact time it changed.',
        previous_name_observations: '{count} observations',
        unknown_location: 'Unknown location',
        instance: 'Instance',
        access_region: 'Access region',
        recorded: 'Latest actual record',
        client: 'Client',
        details: 'Details',
        detail_nickname: 'Nickname',
        detail_statusDescription: 'Status description',
        detail_inVR: 'In VR',
        detail_avatarId: 'Avatar ID',
        detail_iconUrl: 'Icon URL',
        detail_tags: 'Tags',
        detail_userId: 'User ID',
        yes: 'Yes',
        no: 'No',
        archive_offline:
            'The cold archive is offline; currently available records are still shown.',
        load_more: 'Load more',
        show_more: 'Show more',

        // Full backfill job
        lookup_title: 'Full backfill',
        lookup_submit: 'Start full backfill',
        lookup_confirm_title: 'Start full history backfill?',
        lookup_confirm_description:
            'Submit a full backfill job for {name}. Results appear in the cloud history section once it completes.',
        lookup_running: 'Full backfill is running',
        lookup_progress: 'Progress: {scanned} / {total}',
        lookup_done: 'Full backfill finished. Refreshing cloud history…',
        lookup_busy: 'This target already has an active backfill job.',
        lookup_failed: 'The cloud could not accept this backfill job.',
        lookup_unknown_status:
            'The backfill job returned an unknown state and has stopped polling.',

        // Frequent companions
        companions_title: 'Frequent companions',
        companions_co_seen: 'Co-seen {count} times',
        companions_last_seen: 'Last seen together {time}',
        companions_first_seen: 'First seen together {time}',
        companions_loading: 'Loading companions…',
        companions_empty: 'No cloud companion data yet.',
        companions_error: 'Companions could not be loaded. You can retry.',
        isolation_unavailable:
            'The isolated-user list is unavailable, so cloud companion and roster data stays hidden.',

        // Instance roster
        roster_title: 'Instance roster',
        roster_input_label: 'Instance location',
        roster_input_placeholder: 'wrld_...:12345',
        roster_input_invalid: 'Enter a full location such as wrld_...:12345.',
        roster_query: 'Query',
        roster_loading: 'Loading roster…',
        roster_empty: 'No observations recorded for this instance.',
        roster_error: 'The roster could not be loaded. You can retry.'
    }
};
