// 「频道」模块的对外入口。
//
// 界面读状态用 `useChannelStore`，发起操作用 `channelController`；
// 顶栏胶囊 `TitleBarChannelCapsule` 由标题栏动作区挂载，全局宿主 `ChannelHost`
// 挂在 `GlobalHosts`。
//
// 旧的「一起听 / 一起看」（`partyService.ts` 等）不再从这里导出，整合阶段统一删除。

export { ChannelHost } from './ChannelHost';
export { TitleBarChannelCapsule } from './TitleBarChannelCapsule';
export { channelController } from './channel/channelController';
export type { ChannelControllerApi } from './channel/channelControllerApi';
export type {
    ChannelMember,
    ChannelSnapshot,
    ChannelStageKind,
    CinemaPlayerHandle,
    WatchItem
} from './channel/channelProtocol';
export {
    CHANNEL_ROUTE,
    CINEMA_ROUTE,
    useChannelStore
} from './channel/channelStore';
export {
    getCinemaPlayer,
    registerCinemaPlayer,
    subscribeCinemaPlayer
} from './channel/cinemaPlayerRegistry';
