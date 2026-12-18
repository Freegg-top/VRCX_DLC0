// 「一起听 / 一起看」模块的对外入口。
//
// 小B站只需要从这里取适配器注册接口：
//   `registerWatchPlayerAdapter(adapter)` / `registerWatchPlayerAdapter(null)`。

export { PartyHost } from './PartyHost';
export { partyController } from './partyService';
export { usePartyStore } from './partyStore';
export type {
    ListenSharedState,
    PartyKind,
    PartySharedState,
    WatchPlayerAdapter,
    WatchSharedState,
    WatchState
} from './partyTypes';
export {
    getWatchPlayerAdapter,
    registerWatchPlayerAdapter,
    subscribeWatchPlayerAdapter
} from './watchPlayerAdapter';
