// `channelController` 对外的方法签名。
//
// 界面只通过这里的-method 发起操作、通过 `useChannelStore` 读状态；
// 实现在 `channelController.ts`。把签名单独放一个文件，是为了界面、同步引擎、
// 云端三条线可以并行开发。

import type { ChannelReactionKind, WatchItem } from './channelProtocol';
import type {
    ChannelErrorCode,
    ChannelJoinOutcome,
    ChannelResult
} from './channelStore';

export type SendMessageOptions = {
    /** 引用哪一条消息的 seq。 */
    replyTo?: number | null;
    /** @ 了哪些成员。 */
    mentions?: string[];
};

export type ChannelInviteOutcome =
    | { ok: true }
    | { ok: false; code: ChannelErrorCode };

export type ChannelControllerApi = {
    /** 应用启动时调用一次；`dispose` 在卸载时调用。 */
    init(): void;
    dispose(): void;
    /** 切换 VRChat 账号后调用。 */
    handleIdentityChange(): void;
    /** 云端 Token / 卡密变化后调用。 */
    refreshConfig(): void;
    /** 宿主把路由的跳转函数交进来（控制器需要在加入活动时跳页面）。 */
    setNavigate(navigate: ((path: string) => void) | null): void;

    /**
     * 给别的模块（群组频道）用的 `party_token`：一份当前有效的在线登记凭证。
     *
     * 已经登记过就直接给；没有就按现有的登记路径登记一次。「允许好友找到我」没打开、
     * 没登录、没配卡密或控制器已卸载时返回 null（不产生登记之外的任何副作用）。
     */
    getPartyCredential(): Promise<string | null>;

    /** 「允许同样使用 VRCX_DLC0 的好友找到我」。 */
    setEnabled(next: boolean): void;
    /** 重新查询「在线且开启了此功能」的好友。 */
    refreshOnlineFriends(): Promise<void>;

    createChannel(title?: string): Promise<ChannelJoinOutcome>;
    joinByCode(code: string): Promise<ChannelJoinOutcome>;
    /** 接受收件箱里的频道邀请；旧版房间邀请会返回 `target_outdated`。 */
    acceptInvite(inviteId: string): Promise<ChannelJoinOutcome>;
    declineInvite(inviteId: string): Promise<void>;
    leaveChannel(): Promise<void>;
    invite(userId: string): Promise<ChannelInviteOutcome>;

    /**
     * 参加 / 退出一个活动（`null` = 只待在频道里，不参加任何活动）。
     * 参加成功后控制器自己跳到对应页面：一起听 → `/netease-music`，放映厅 → `/channel/cinema`。
     * 一个人同一时间只参加一个活动，服务端会自动把人从另一个活动里移出。
     */
    setStage(stage: 'listen' | 'watch' | null): Promise<ChannelResult>;

    /** 我在聊天页读到了最新一条消息时调用。 */
    markRead(): void;

    sendMessage(text: string, options?: SendMessageOptions): Promise<void>;
    /** 重发没发出去的消息。 */
    retryMessage(localId: string): void;
    sendImage(file: Blob): Promise<void>;
    toggleReaction(seq: number, kind: ChannelReactionKind): Promise<void>;
    /** 撤回自己发的消息。 */
    recallMessage(seq: number): Promise<void>;
    /** 房主删除任何人的消息。 */
    deleteMessage(seq: number): Promise<void>;
    /** 戳一戳。 */
    sendNudge(userId: string): Promise<void>;
    /** 我正在输入（控制器自己限频）。 */
    notifyTyping(): void;
    /**
     * 取一张聊天图片，返回可以直接放进 `<img src>` 的地址（object URL）。
     * 同一张图在会话内复用同一个地址，由控制器在退出频道 / 切换账号时统一释放；
     * 调用方**不要**自己 `URL.revokeObjectURL`（否则滚动回去时图片会失效）。
     */
    loadImage(imageId: string): Promise<string | null>;

    renameChannel(title: string): Promise<ChannelResult>;
    setHostOnlyControls(next: boolean): Promise<ChannelResult>;
    /** 设置 VIP 专属歌曲的处理方式（仅房主）：`skip` 自动跳过（默认）/ `trial` 试听后暂停。 */
    setVipSongPolicy(policy: 'skip' | 'trial'): Promise<ChannelResult>;
    /**
     * 置顶 / 取消置顶一条消息（已置顶的再点一次就是取消）；
     * `seq` 为 null 表示取消全部置顶。
     */
    setPinnedMessage(seq: number | null): Promise<ChannelResult>;
    kickMember(userId: string): Promise<ChannelResult>;
    transferHost(userId: string): Promise<ChannelResult>;
    dissolveChannel(): Promise<void>;

    /** 放映厅：把视频加到待播清单末尾；`playNow` 为 true 时加完立刻播放第一条新加的。 */
    enqueueWatchItems(
        items: WatchItem[],
        playNow: boolean
    ): Promise<ChannelResult>;
    removeWatchItem(uid: string): Promise<ChannelResult>;
    /** 调整待播清单顺序：把 `uid` 移到 `overUid` 的位置。 */
    moveWatchItem(uid: string, overUid: string): Promise<ChannelResult>;
    /** 放映厅：立刻播放待播清单里的某一条。 */
    playWatchItem(uid: string): Promise<ChannelResult>;
    /** 一起听：把我本机的播放列表设成频道的播放清单（整份替换）。 */
    shareLocalQueueToChannel(): Promise<ChannelResult>;
};

export type { ChannelErrorCode, ChannelJoinOutcome, ChannelResult };
