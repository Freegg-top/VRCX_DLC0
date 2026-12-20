// `groupChannelController` 对外的方法签名。
//
// 界面只通过这里的方法发起操作、通过 `useGroupChannelStore` 读状态；
// 实现在 `groupChannelController.ts`。把签名单独放一个文件，是为了界面与客户端核心
// 可以并行开发（约定文档 `group-channel-contract.md` §5）。
//
// **失败一律抛 `GroupChannelApiError`**（`kind` / `code` 就是 `GroupChannelErrorCode`，
// 界面用 `groupChannelApiErrorCode(error)` 或直接读 `error.code` 翻译成一句话）。
// 创建 / 加入失败时，错误码同时写进 `store.joining.error`，界面可以在状态卡里直接读。

import type {
    GroupChannelApiError,
    GroupChannelStageResponse,
    GroupChannelUpdateInput
} from './groupChannelApi';
import type {
    ChannelStageKind,
    GroupCard,
    GroupChannelControlDraft,
    GroupChannelMessage,
    GroupChannelProfile,
    GroupChannelReportInput,
    GroupChannelSnapshot,
    LookupEntry,
    WatchItem
} from './groupChannelProtocol';

export type GroupChannelSendOptions = {
    /** 引用哪一条消息的 seq。 */
    replyTo?: number | null;
    /** @ 了哪些成员。 */
    mentions?: string[];
};

export type GroupChannelControllerApi = {
    /** 应用启动时调用一次（开始订阅收件箱里的核实请求）；`dispose` 在卸载时调用。 */
    init(): void;
    dispose(): void;
    /** 切换 VRChat 账号后调用：停掉轮询并清空会话状态。 */
    handleIdentityChange(): void;

    /** 重新拉「我已核实加入的群组频道」。 */
    refreshList(): Promise<void>;
    /**
     * 批量查询这些群有没有频道（结果同时写进 store 的 `lookup`）。
     * 这是界面后台查询，失败只记日志并返回空对象，不抛异常。
     */
    lookup(groupIds: readonly string[]): Promise<Record<string, LookupEntry>>;

    /**
     * 创建频道。**先向 VRChat 核对当前登录账号是群主**，不是则失败
     * `creator_not_owner`。成功后不会自动打开频道，界面再调 `open(groupId)`。
     */
    create(
        groupId: string,
        profile?: GroupChannelProfile
    ): Promise<GroupChannelSnapshot>;
    /**
     * 加入频道。**先核对频道创建者就是群主**，不是则失败 `creator_not_owner`；
     * 需要核实时服务器会找在线的已核实成员代为核实，进度与失败原因通过
     * `store.joining` 暴露（`status` / `error`）。
     */
    join(
        groupId: string,
        profile?: GroupChannelProfile
    ): Promise<GroupChannelSnapshot>;
    /** 打开频道：取快照并开始事件长轮询与在线心跳。 */
    open(groupId: string): Promise<GroupChannelSnapshot>;
    /** 关闭频道：停掉轮询并清掉 `active`。 */
    close(): void;
    /** 顶部「加载更早的消息」。 */
    loadOlder(): Promise<void>;

    sendMessage(text: string, options?: GroupChannelSendOptions): Promise<void>;
    sendImage(file: Blob): Promise<void>;
    /**
     * 取一张聊天图片，返回可以直接放进 `<img src>` 的地址（object URL）。
     * 同一张图在会话内复用同一个地址；调用方**不要**自己 `URL.revokeObjectURL`。
     */
    loadImage(imageId: string): Promise<string | null>;
    /** 表情回应；`on` 省略时按当前状态取反。 */
    toggleReaction(seq: number, emoji: string, on?: boolean): Promise<void>;
    /** 撤回自己的消息（`recalled`）或删除任何人的消息（`deleted`），由服务器判断。 */
    deleteMessage(seq: number): Promise<void>;
    /** 举报群组里发生的事（公告 / 开房 / 活动卡片）。 */
    reportCard(card: GroupCard): Promise<void>;
    /** 把已读位置推到 `seq`（省略时用本地最新一条消息）。 */
    markRead(seq?: number): Promise<void>;

    /** 置顶消息（owner / manager；最多 5 条，新的在前）。 */
    setPinned(seqs: number[]): Promise<void>;
    /** 改频道设置（仅 owner）。 */
    updateChannel(input: GroupChannelUpdateInput): Promise<void>;
    mute(userId: string, minutes: number): Promise<void>;
    unmute(userId: string): Promise<void>;
    ban(userId: string, reason?: string): Promise<void>;
    unban(userId: string): Promise<void>;

    /** 备份：分页取完全部消息（含已撤回 / 删除的标记）。 */
    exportAll(): Promise<GroupChannelMessage[]>;

    // ── 邀请进入频道（约定 §9） ──

    /**
     * 邀请对方进入频道（`POST /{groupId}/invites`）。不要求当前正开着这个频道的会话。
     *
     * 失败不抛异常，返回 `{ ok: false, error }`（`error.code` 是界面要翻译的错误码：
     * `target_offline` / `target_outdated` / `target_banned` / `forbidden` / `muted` /
     * `rate_limited` / `busy` / `presence_disabled` …）。
     */
    inviteToChannel(
        groupId: string,
        userId: string
    ): Promise<{ ok: true } | { ok: false; error: GroupChannelApiError }>;

    // ── 一起听 / 放映厅（约定 §7） ──

    /**
     * 进入 / 退出活动（`null` = 只待在频道里，不参加任何活动）。
     *
     * 进入前会先退出临时频道的活动（同一个人同一时间只参加一个活动）；成功后在
     * `store.active.me.stage` 里能看到我参加的活动，并自动开始 5 秒一次的上报。
     * 失败抛 `GroupChannelApiError`（`busy` = 活动人数已满、`banned` / `muted` …）。
     */
    setStage(
        groupId: string,
        stage: ChannelStageKind | null
    ): Promise<GroupChannelStageResponse>;
    /**
     * 发一条控制事件（`queue_replace` / `queue_add` / `track` / `play` / `pause` /
     * `seek` / `tick`）。同一个人发的事件在频道内串行发送，`clientSeq` 由控制器分配。
     * 服务器确认后才 resolve；失败抛 `GroupChannelApiError`（`host_only` / `not_in_stage` /
     * `too_large` / `rate_limited` …）。
     */
    sendControl(
        groupId: string,
        event: GroupChannelControlDraft
    ): Promise<void>;
    /** 进度上报一次（参加者由控制器每 5 秒自动上报；这里给界面 / 引擎手动补报用）。 */
    report(groupId: string, report: GroupChannelReportInput): Promise<void>;

    /** 放映厅：把视频加到待播清单末尾；`playNow` 为 true 时加完立刻播放第一条新加的。 */
    enqueueWatchItems(items: WatchItem[], playNow: boolean): Promise<void>;
    removeWatchItem(uid: string): Promise<void>;
    /** 调整待播清单顺序：把 `uid` 移到 `overUid` 的位置。 */
    moveWatchItem(uid: string, overUid: string): Promise<void>;
    /** 放映厅：立刻播放待播清单里的某一条（必须在放映厅里，否则 `not_in_stage`）。 */
    playWatchItem(uid: string): Promise<void>;
    /** 一起听：把我本机的播放列表设成频道的播放清单（一条整份替换的 `queue_replace`）。 */
    shareLocalQueueToChannel(): Promise<void>;
    /** 「仅群主 / 管理员可控制」（走 `updateChannel`，仅 owner）。 */
    setHostOnlyControls(next: boolean): Promise<void>;
};
