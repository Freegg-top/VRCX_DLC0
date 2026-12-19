// 「群组频道会话」的宿主：决定这个会话现在还要不要开着（挂在 `ChannelHost` 里，不渲染任何东西）。
//
// 页面不再各自 open / close：
//   - 页面只负责「确保打开」（`controller.open(groupId)`），卸载时**不**再调 `close()`；
//   - 会话的寿命由这里按两条规则决定：
//       1. 用户停在群组频道的某一页（聊天页 `/channel/group/:groupId` 或放映厅页
//          `/channel/group/:groupId/cinema`）→ 开着；
//       2. 我还停在某个群组频道的活动里（一起听 / 放映厅）→ 开着 —— 网易云页面上的
//          一起听要靠这个会话继续同步（长轮询 + 进度上报），页头的群组胶囊也读它；
//       3. 两条都不成立 → 关掉（停长轮询 / 心跳 / 进度上报，拆同步引擎）。
//
// 显式退出活动（「退出一起听」/ 放映厅的离开流程）会让第 2 条不再成立：用户不在群组
// 频道页时，会话随之关掉。
//
// 换到另一个群组频道由控制器的 `open()` 自己处理（先退出旧频道的活动，再收掉旧会话）；
// 账号切换 / 应用卸载仍然由控制器自己拆掉一切。

import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';

import { GROUP_CHANNEL_ROUTE_PREFIX } from '../groupChannelProtocol';
import { useGroupChannelStore } from '../groupChannelStore';
import { loadGroupChannelController } from '../ui/core';

/** 当前地址是不是群组频道的某一页；是则返回群 id（解码后），否则返回 null。 */
export function readGroupChannelRouteGroupId(pathname: string): string | null {
    const prefix = `${GROUP_CHANNEL_ROUTE_PREFIX}/`;
    const path = String(pathname ?? '');
    if (!path.startsWith(prefix)) {
        return null;
    }
    const [raw] = path.slice(prefix.length).split('/');
    try {
        return decodeURIComponent(raw ?? '').trim() || null;
    } catch {
        // 非法百分号编码：当成不在群组频道页
        return null;
    }
}

/** 关掉会话（控制器按需加载；加载不起来就算了 —— 会话层没就绪时本来就没有会话）。 */
async function closeGroupChannelSession(): Promise<void> {
    try {
        const controller = await loadGroupChannelController();
        controller?.close();
    } catch (error: unknown) {
        console.debug('[group-channel] closing the session failed:', error);
    }
}

export function GroupChannelSessionHost() {
    const location = useLocation();
    const routeGroupId = readGroupChannelRouteGroupId(location.pathname);
    const active = useGroupChannelStore((state) => state.active);
    // 我还在这个群的活动里（一起听 / 放映厅）→ 会话必须留着
    const stageGroupId = active?.me.stage ? active.groupId : null;
    const held = routeGroupId !== null || stageGroupId !== null;
    const heldRef = useRef(false);

    useEffect(() => {
        if (held) {
            heldRef.current = true;
            return;
        }
        // 两条都不成立：刚才还持有、或者 store 里还开着一个会话 → 关掉。
        // 从来没有过会话就不去加载控制器了 —— 用户没进过群组频道时不该惊动会话层。
        if (!heldRef.current && !active) {
            return;
        }
        heldRef.current = false;
        void closeGroupChannelSession();
    }, [held, active]);

    return null;
}
