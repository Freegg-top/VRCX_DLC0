import {
    normalizeAccountScopeUserId,
    resolveAccountScopeMode
} from '@/shared/accounts/accountScopePolicy';
import type {
    AccountIdentity,
    AccountRecord
} from '@/shared/accounts/identity';
import { isMultiAccountUiVisible } from '@/shared/accounts/multiAccountMode';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { useAnnualRecapStore } from './annualRecapStore';

/**
 * 年度回顾的数据归属账号。
 *
 * 回顾是「某个账号自己的一年」，后端按传入的 `ownerUserId` 读本地分表，
 * 所以前端取错 owner 就会把别人的一年拿给用户看（曾经的老 bug：聚焦 A
 * 却预热了会话账号 B）。三态判定同源于 `accountScopePolicy`：
 *
 * - `focused`：聚焦账号 —— 聚焦态看的就是聚焦账号的回顾；
 * - `single`：多账号 UI 不可见 —— 会话账号（与旧的单账号路径逐字节一致）；
 * - `aggregate`：多账号合流 —— **没有归属账号**（返回空串）：活动页本身
 *   已被账号绑定门拦住，这里连预热与就绪提示都不做，避免在合流态弹出
 *   「某账号的回顾已准备好」这种说不清是谁的提示。
 */
export type AnnualRecapOwnerFacts = {
    /** 多账号 UI 是否可见（总开关开 + 账号数 ≥ 2）。 */
    multiAccountUi: boolean;
    /** 聚焦账号（未聚焦 = null）。 */
    focusedUserId: string | null | undefined;
    /** 会话账号（未登录 = null）。 */
    sessionUserId: string | null | undefined;
};

/** 归属账号 userId；合流 / 未登录时为空串（不预热、不提示）。 */
export function resolveAnnualRecapOwnerUserId({
    multiAccountUi,
    focusedUserId,
    sessionUserId
}: AnnualRecapOwnerFacts): string {
    const mode = resolveAccountScopeMode({ multiAccountUi, focusedUserId });
    if (mode === 'focused') {
        return normalizeAccountScopeUserId(focusedUserId);
    }
    if (mode === 'aggregate') {
        return '';
    }
    return normalizeAccountScopeUserId(sessionUserId);
}

/** 当前该预热哪个账号的回顾（聚焦切换 / 账号增减时自动变化）。 */
export function useAnnualRecapOwnerUserId(): string {
    const multiAccountEnabled = useMultiAccountStore((state) => state.enabled);
    const accountCount = useAccountRegistryStore(
        (state) => state.accounts.length
    );
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
    const sessionUserId = useRuntimeStore((state) => state.auth.currentUserId);
    return resolveAnnualRecapOwnerUserId({
        multiAccountUi: isMultiAccountUiVisible(
            multiAccountEnabled,
            accountCount
        ),
        focusedUserId,
        sessionUserId
    });
}

/** 归属账号的展示资料（回顾界面标出「这是谁的回顾」用）。 */
export type AnnualRecapOwnerProfile = {
    userId: string;
    displayName: string;
    /** 头像原图地址（未解析成可直接加载的地址；空串 = 没有头像）。 */
    avatarUrl: string;
    account: AccountRecord | null;
    identity: AccountIdentity | null;
};

/**
 * 已加载数据所属账号的展示资料。
 *
 * 账号取自 store 里**跟着数据一起盖章**的 `ownerUserId`（预热时写入、
 * 切换聚焦时随 `reset()` 清空），而不是现算的聚焦态 —— 标签与数据同源，
 * 不可能出现「数据显示 A、标签写 B」。
 */
export function useAnnualRecapOwnerProfile(): AnnualRecapOwnerProfile {
    const ownerUserId = useAnnualRecapStore((state) => state.ownerUserId);
    const sessionUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const sessionDisplayName = useRuntimeStore(
        (state) => state.auth.currentUserDisplayName
    );
    const snapshot = useRuntimeStore((state) => state.auth.currentUserSnapshot);
    const account = useAccountRegistryStore((state) =>
        ownerUserId ? (state.accountsById[ownerUserId] ?? null) : null
    );
    const identity = useAccountRegistryStore((state) =>
        ownerUserId ? (state.identitiesById[ownerUserId] ?? null) : null
    );

    const isSession = Boolean(ownerUserId) && ownerUserId === sessionUserId;
    const displayName = isSession
        ? snapshot?.displayName ||
          sessionDisplayName ||
          account?.displayName ||
          ownerUserId
        : account?.displayName || account?.username || ownerUserId;
    const avatarUrl = isSession
        ? snapshot?.iconUrl ||
          snapshot?.userIcon ||
          snapshot?.currentAvatarThumbnailImageUrl ||
          account?.avatarUrl ||
          ''
        : (account?.avatarUrl ?? '');

    return { userId: ownerUserId, displayName, avatarUrl, account, identity };
}
