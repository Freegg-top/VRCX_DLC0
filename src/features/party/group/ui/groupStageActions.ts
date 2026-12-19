// 群组频道左栏入口用的小动作：进放映厅 / 参加一起听。
//
// 控制器按需加载（不静态依赖会话层）；失败用群组频道现成的提示函数
// （`toastGroupChannelError`）弹一句话。跳转默认走 `channelNavigate`（由 `ChannelHost`
// 登记），在组件里调用时也可以把自己的 `navigate` 传进来。

import { channelNavigate } from '@/features/party/shell/navigation';
import i18n from '@/services/i18nService';

import { runGroupChannelActionDetailed } from './core';
import { toastGroupChannelError } from './groupChannelFeedback';
import { buildGroupChannelCinemaRoute } from './groupCinemaRoute';

export {
    GROUP_CHANNEL_CINEMA_ROUTE,
    buildGroupChannelCinemaRoute
} from './groupCinemaRoute';

type Navigate = (path: string) => void;

/** 网易云页面的地址（与频道控制器加入一起听后跳的地址一致）。 */
const NETEASE_MUSIC_ROUTE = '/netease-music';

/** 控制器按普通频道的习惯返回 `{ ok: false, code }` 时，也当成错误交给提示函数。 */
function stageFailure(value: unknown): unknown | null {
    if (
        value &&
        typeof value === 'object' &&
        (value as { ok?: unknown }).ok === false
    ) {
        return value;
    }
    return null;
}

/**
 * 参加群组频道的一起听，然后跳到网易云页面（状态胶囊会显示群组频道的一起听）。
 * 成功返回 true；失败弹提示并返回 false。
 */
export async function joinGroupListen(
    groupId: string,
    navigate: Navigate = channelNavigate
): Promise<boolean> {
    const id = String(groupId ?? '').trim();
    if (!id) {
        return false;
    }
    const outcome = await runGroupChannelActionDetailed((controller) =>
        controller.setStage(id, 'listen')
    );
    const failure = outcome.ok ? stageFailure(outcome.value) : outcome.error;
    if (failure !== null) {
        toastGroupChannelError((key) => i18n.t(key), failure);
        return false;
    }
    navigate(NETEASE_MUSIC_ROUTE);
    return true;
}

/**
 * 打开群组频道的放映厅。
 *
 * 只负责跳转：放映厅页面自己会参加放映厅（`setStage(groupId, 'watch')`），
 * 离开页面时退出，所以这里不重复发请求。
 */
export function openGroupCinema(
    groupId: string,
    navigate: Navigate = channelNavigate
): void {
    const id = String(groupId ?? '').trim();
    if (!id) {
        return;
    }
    navigate(buildGroupChannelCinemaRoute(id));
}
