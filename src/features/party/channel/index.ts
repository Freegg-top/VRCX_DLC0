// 「频道」模块的对外入口：控制器单例、接口层、同步引擎与图片工具。

export {
    backoffDelayMs,
    channelController,
    createChannelController,
    readChannelIdentity,
    renewalDelayMs
} from './channelController';
export type {
    ChannelClock,
    ChannelControllerDeps,
    ChannelNotifier,
    ChannelToastAction,
    ChannelToastOptions
} from './channelController';
export {
    channelApi,
    channelApiErrorCode,
    channelApiErrorKind,
    ChannelApiError,
    CHANNEL_LONG_POLL_WAIT_SECONDS,
    createChannelApi,
    hasChannelLicense
} from './channelApi';
export type {
    ChannelAcceptInviteChannelResult,
    ChannelAcceptInviteLegacyResult,
    ChannelAcceptInviteResponse,
    ChannelApi,
    ChannelApiDeps,
    ChannelTransport,
    ChannelTransportRequest,
    ChannelTransportResponse
} from './channelApi';
export {
    base64ToBytes,
    channelImageDataUrl,
    CHANNEL_IMAGE_CACHE_LIMIT,
    clearChannelImageCache,
    compressChannelImage,
    loadCachedChannelImage
} from './channelImageCache';
export type {
    CompressedChannelImage,
    ChannelImageLoader
} from './channelImageCache';
export {
    createListenStageSync,
    createStageSync,
    createWatchStageSync,
    STAGE_CONTROL_EVENT_TYPES,
    STAGE_DRIFT_CORRECT_MS,
    STAGE_DRIFT_INTERVAL_MS,
    STAGE_LOCAL_PRIORITY_MS,
    STAGE_REPORT_INTERVAL_MS,
    STAGE_SEEK_THRESHOLD_MS,
    STAGE_STATE_MAX_BYTES,
    STAGE_STATUS_TOLERANCE_MS,
    STAGE_TICK_INTERVAL_MS,
    stageStateJsonBytes
} from './stageSync';
export type {
    StageControlEventType,
    StageSnapshotOptions,
    StageSyncEngine,
    StageSyncEngineDeps
} from './stageSync';
export {
    createListenStageAdapter,
    createWatchStageAdapter
} from './stageSyncPorts';
export type {
    ListenPlayerLike,
    StageQueueItem,
    StageRemoteTarget,
    StageSyncAdapter
} from './stageSyncPorts';
export {
    CHANNEL_ROUTE,
    CHANNEL_STORAGE_KEYS,
    CINEMA_ROUTE,
    useChannelStore
} from './channelStore';
export type {
    ChannelChatMessage,
    ChannelErrorCode,
    ChannelJoinOutcome,
    ChannelResult,
    ChannelStageSyncView,
    RecentChannel
} from './channelStore';
export type {
    ChannelControllerApi,
    ChannelInviteOutcome,
    SendMessageOptions
} from './channelControllerApi';
export type { ChannelControllerApi as ChannelController } from './channelControllerApi';
