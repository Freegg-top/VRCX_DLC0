import { useActingUserId } from '@/features/tools/useActingUserId';
import { useOwnerDataScope } from '@/state/ownerDataScope';
import { useRuntimeStore } from '@/state/runtimeStore';

/**
 * 商城 / 免费物品提示的「视角账号」。
 *
 * - 聚焦某账号 → 该账号（`actingUserId` = 聚焦账号，命令走它的隔离客户端）；
 * - 单账号 / 聚焦的就是会话账号 → 会话账号（`actingUserId = null`，主路径零回归）；
 * - 聚合态（多账号 UI 可见且未聚焦）→ 入口整窗禁用，这里回落会话账号只是兜底，
 *   真正的拦截在 `AccountBoundPageGate` / `useAccountBoundActionLock` /
 *   `throwIfAccountBoundActionLocked`。
 */
export type VrchatStoreAccount = {
    /** 视角账号 id（余额 / 购买记录的 `buyerId`）。 */
    userId: string;
    /** 命令级尾参：`null` = 活跃会话。 */
    actingUserId: string | null;
    /** 会话账号快照里的 VRC+ 标记。 */
    sessionVrcPlus: boolean;
    /** 视角账号是否就是会话账号（是 → VRC+ 直接读快照）。 */
    isSessionAccount: boolean;
};

export function useVrchatStoreAccount(): VrchatStoreAccount {
    const authUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const snapshotUserId = useRuntimeStore(
        (state) => state.auth.currentUserSnapshot?.id
    );
    const currentUserSnapshot = useRuntimeStore(
        (state) => state.auth.currentUserSnapshot
    );
    const ownerScope = useOwnerDataScope();
    const actingUserId = useActingUserId();

    const sessionUserId = authUserId || snapshotUserId || '';
    const userId =
        (ownerScope?.length === 1 ? ownerScope[0] : '') || sessionUserId;
    const sessionVrcPlus = Boolean(
        currentUserSnapshot?.$isVRCPlus ||
        currentUserSnapshot?.tags?.includes?.('system_supporter') ||
        // 快照若是资料形状（无 tags），读 hasVrcPlus（与 profileHasVrcPlus 同口径）。
        currentUserSnapshot?.hasVrcPlus === true ||
        globalThis.$debug?.debugVrcPlus
    );

    return {
        userId,
        actingUserId: actingUserId ?? null,
        sessionVrcPlus,
        isSessionAccount: !actingUserId
    };
}
