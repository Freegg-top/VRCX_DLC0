// 群组频道界面与「客户端核心模块」之间的唯一桥。
//
// 核心模块（`groupChannelProtocol.ts` / `groupChannelApi.ts` / `groupChannelStore.ts` /
// `groupChannelController.ts` / `groupChannelControllerApi.ts`）由另一位同事并行实现，
// 界面只从这里取它们，组件测试也只 mock 这一个模块（`vi.mock('./core')`），
// 不必把会话层（长轮询、图片缓存、核实流程）拉进测试进程。
//
// 读取状态走 `useGroupChannelStore`，发起操作走 `runGroupChannelAction`（按需加载控制器，
// 模块图里不静态依赖它 —— 标题栏、起始页这些常驻界面不会因为会话层还没就绪而受影响）。

import type { GroupChannelControllerApi } from '../groupChannelControllerApi';

export {
    GROUP_CHANNEL_ROUTE_PREFIX,
    buildGroupChannelRoute
} from '../groupChannelProtocol';
export type {
    GroupCard,
    GroupCardType,
    GroupChannelErrorCode,
    GroupChannelInfo,
    GroupChannelListItem,
    GroupChannelMe,
    GroupChannelMember,
    GroupChannelMessage,
    GroupChannelPresent,
    GroupChannelRole,
    GroupChannelSender,
    GroupChannelSnapshot,
    GroupImageRef
} from '../groupChannelProtocol';
export { useGroupChannelStore } from '../groupChannelStore';

/** 控制器没加载起来（模块缺失、初始化抛错）时返回 null。 */
export async function loadGroupChannelController(): Promise<GroupChannelControllerApi | null> {
    try {
        const module = await import('../groupChannelController');
        return module.groupChannelController;
    } catch (error: unknown) {
        console.error('[group channel] controller unavailable:', error);
        return null;
    }
}

/** 一次操作的结果：成功带返回值，失败带原始异常（界面据此弹提示）。 */
export type GroupChannelActionOutcome<T> =
    | { ok: true; value: T }
    | { ok: false; error: unknown };

export async function runGroupChannelActionDetailed<T>(
    action: (controller: GroupChannelControllerApi) => Promise<T> | T
): Promise<GroupChannelActionOutcome<T>> {
    try {
        const controller = await loadGroupChannelController();
        if (!controller) {
            return { ok: false, error: new Error('controller unavailable') };
        }
        return { ok: true, value: await action(controller) };
    } catch (error: unknown) {
        console.error('[group channel] action failed:', error);
        return { ok: false, error };
    }
}

/**
 * 发起一次群组频道操作。控制器没加载起来、或动作自己抛了异常时返回 `null`：
 * 加入 / 创建的失败原因由控制器写进 `store.joining.error`（界面在状态卡里显示），
 * 其余动作的失败由调用方用 `runGroupChannelActionDetailed` 弹提示。
 */
export async function runGroupChannelAction<T>(
    action: (controller: GroupChannelControllerApi) => Promise<T> | T
): Promise<T | null> {
    const outcome = await runGroupChannelActionDetailed(action);
    return outcome.ok ? outcome.value : null;
}
