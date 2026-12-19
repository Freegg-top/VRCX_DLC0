// 群组频道放映厅的路由。
//
// 约定文档 §7.3：`/channel/group/:groupId`（聊天）、`/channel/group/:groupId/cinema`
// （放映厅）。核心模块（`groupChannelProtocol.ts`）只导出聊天那条路由，放映厅这条
// 先放在这里；核心补上同名导出后改从这里转出去即可。

import {
    GROUP_CHANNEL_ROUTE_PREFIX,
    buildGroupChannelRoute
} from '../groupChannelProtocol';

/** 群组频道放映厅的路由（只能从群组频道里进入，左侧导航不注册）。 */
export const GROUP_CHANNEL_CINEMA_ROUTE = `${GROUP_CHANNEL_ROUTE_PREFIX}/:groupId/cinema`;

/** 某个群组的放映厅地址。 */
export function buildGroupChannelCinemaRoute(groupId: string): string {
    return `${buildGroupChannelRoute(groupId)}/cinema`;
}
