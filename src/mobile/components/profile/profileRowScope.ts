import {
    isSecondaryRosterRow,
    type FriendRecord
} from '@/domain/friends/types';
import type { SecondaryFriendRow } from '@/state/secondaryFriendRosterStore';

import {
    resolveMobileRowActionIdentity,
    type MobileAccountRosterSlice,
    type MobileAccountScopeMode
} from '../accounts/mobileAccountScopeModel';

/**
 * 资料页的「行归属账号」解析（纯逻辑，无 React / 无 IPC）。
 *
 * 用户铁律：**行自带账号身份的动作按行执行，owner 缺失即拒绝**。
 * 资料页按账号范围分三种形态：
 *
 * - `single`：不切身份（主会话原路径）；
 * - `focused`：以聚焦账号身份取数（该账号完整的资料页）；
 * - `aggregate`：聚合态**只读** —— 只认这一行属于哪个账号，
 *   拿不到 owner 就拒绝，绝不回退到当前会话账号去猜。
 */

/** 资料页取数该用的身份。 */
export type ProfileDataIdentity =
    | {
          ok: true;
          /** 远端命令的动作身份；null = 主会话。 */
          actingUserId: string | null;
          /** 本机观察数据的账号范围；null = 当前会话。 */
          ownerUserIds: string[] | null;
          /** 按账号读的本地表（简介表等）的 owner。 */
          ownerUserId: string;
          /** 聚合态：只读（不显示写操作入口）。 */
          readOnly: boolean;
      }
    | { ok: false; reason: 'missing-owner' };

export type ResolveProfileRowOwnerInput = {
    friendId: string;
    /** 列表里实际显示的那一行（合流名册给出的显示行）。 */
    displayRow: FriendRecord | undefined;
    activeUserId: string;
    /** 账号显示顺序。 */
    order: readonly string[];
    rostersByOwner: Record<string, MobileAccountRosterSlice>;
    liveRowsByOwner: Record<
        string,
        { rowsById: Record<string, SecondaryFriendRow> }
    >;
};

/**
 * 这一行属于哪个账号。
 *
 * - 显示行来自活跃账号名册（合流里原引用透传）→ 活跃账号；
 * - 显示行是副账号合成的行 → 账号显示顺序里第一个**持有这个人**的副账号
 *   （同一个人被多个账号共有时，名册按 presence 档位决胜出显示行；资料页只需要
 *   一个确定的 owner，这里取顺序优先，不重复实现名册的决胜规则）；
 * - 谁都没有 → null（调用方拒绝，不猜）。
 */
export function resolveProfileRowOwner({
    friendId,
    displayRow,
    activeUserId,
    order,
    rostersByOwner,
    liveRowsByOwner
}: ResolveProfileRowOwnerInput): string | null {
    if (!friendId) {
        return null;
    }
    if (displayRow && !isSecondaryRosterRow(displayRow)) {
        return activeUserId || null;
    }
    for (const owner of order) {
        if (!owner || owner === activeUserId) {
            continue;
        }
        if (
            rostersByOwner[owner]?.rowsById?.[friendId] ||
            liveRowsByOwner[owner]?.rowsById?.[friendId]
        ) {
            return owner;
        }
    }
    return null;
}

export type ResolveProfileDataIdentityInput = {
    mode: MobileAccountScopeMode;
    focusedUserId: string | null | undefined;
    activeUserId: string | null | undefined;
    rowOwnerUserId: string | null | undefined;
};

/**
 * 行归属账号 + 账号范围 → 资料页取数身份。
 *
 * 身份判定直接走账号范围模型里的 `resolveMobileRowActionIdentity`（与通知 / 动态
 * 同一口径），这里只把它的结果翻译成各路数据要用的参数。
 */
export function resolveProfileDataIdentity({
    mode,
    focusedUserId,
    activeUserId,
    rowOwnerUserId
}: ResolveProfileDataIdentityInput): ProfileDataIdentity {
    const active = (activeUserId ?? '').trim();
    const identity = resolveMobileRowActionIdentity({
        mode,
        focusedUserId,
        activeUserId: active,
        rowOwnerUserId
    });
    if (!identity.ok) {
        return { ok: false, reason: 'missing-owner' };
    }
    const actingUserId = identity.actingUserId ?? null;
    const ownerUserId =
        mode === 'single'
            ? active
            : mode === 'focused'
              ? (focusedUserId ?? '').trim() || active
              : (rowOwnerUserId ?? '').trim();
    return {
        ok: true,
        actingUserId,
        ownerUserIds: actingUserId ? [actingUserId] : null,
        ownerUserId: ownerUserId || active,
        readOnly: mode === 'aggregate'
    };
}
