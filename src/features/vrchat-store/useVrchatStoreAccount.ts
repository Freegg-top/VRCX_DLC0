import { useActingUserId } from '@/features/tools/useActingUserId';
import { useOwnerDataScope } from '@/state/ownerDataScope';
import {
    useRuntimeStore,
    type CurrentUserSnapshotState
} from '@/state/runtimeStore';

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
    /**
     * 会话账号快照里的 VRC+ 标记；`null` = **未知**（快照与会话账号对不上）。
     * 未知时 `useVrchatStore` 走「未知禁止购买」那条既有防线。
     */
    sessionVrcPlus: boolean | null;
    /** 视角账号是否就是会话账号（是 → VRC+ 直接读快照）。 */
    isSessionAccount: boolean;
};

function normalizeUserId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * 会话账号的 VRC+（读实时快照），带身份一致性校验。
 *
 * `auth.currentUserId` 与 `auth.currentUserSnapshot` 是两份数据：会话轮换 /
 * 重新登录的瞬间，账号 id 可能已经换成新会话账号、快照却还是旧账号的那一份。
 * 这时快照里的 VRC+ 属于**另一个账号**，按它展示 / 提交就是按错价下单
 * （应用后端不校验 `totalPrice`，提交什么价由前端说了算）。
 *
 * 所以快照 id 对不上会话账号 id（含快照没有 id、根本无从核对）时一律返回
 * `null`（未知），让 `useVrchatStore` 走「未知禁止购买」那条既有防线，直到
 * 快照与账号对齐；这里只负责把不可信的值变成未知，不改三态逻辑本身。
 */
function resolveSessionVrcPlus(
    snapshot: CurrentUserSnapshotState | null,
    sessionUserId: string
): boolean | null {
    if (!sessionUserId || normalizeUserId(snapshot?.id) !== sessionUserId) {
        return null;
    }
    return Boolean(
        snapshot?.$isVRCPlus ||
        snapshot?.tags?.includes?.('system_supporter') ||
        // 快照若是资料形状（无 tags），读 hasVrcPlus（与 profileHasVrcPlus 同口径）。
        snapshot?.hasVrcPlus === true ||
        globalThis.$debug?.debugVrcPlus
    );
}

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
    const sessionVrcPlus = resolveSessionVrcPlus(
        currentUserSnapshot,
        sessionUserId
    );

    return {
        userId,
        actingUserId: actingUserId ?? null,
        sessionVrcPlus,
        isSessionAccount: !actingUserId
    };
}
