import { useMemo } from 'react';

import {
    resolveMobileAccountBoundOwner,
    type MobileAccountBoundOwner
} from '../accounts/mobileAccountBoundOwner';
import { useMobileAccountScope } from '../accounts/useMobileAccountScope';

export type MobileWorldDetailAccount = {
    owner: MobileAccountBoundOwner;
    /** 当前取数账号的显示名（自我邀请确认文案里用）。 */
    displayName: string;
};

/**
 * 世界详情 / 房间详情页的「取数账号」（响应式版本）。
 *
 * 与控制器里的 `readMobileAccountBoundOwner()` 是同一份纯函数、同一份口径：
 * 聚合态 `locked`（页面整页锁定、控制器不发命令）；聚焦态总是显式指向聚焦账号；
 * 单账号走主会话原路径。这里不需要好友名册，所以不经过 `useMobileAccountBoundRoster`。
 */
export function useMobileWorldDetailOwner(): MobileWorldDetailAccount {
    const {
        mode,
        focusedUserId,
        activeUserId,
        focusedAccount,
        activeAccount,
        accounts
    } = useMobileAccountScope();

    const owner = useMemo(
        () =>
            resolveMobileAccountBoundOwner({
                mode,
                focusedUserId,
                activeUserId
            }),
        [activeUserId, focusedUserId, mode]
    );

    const displayName = useMemo(() => {
        const byId = accounts.find(
            (account) => account.userId === owner.ownerUserId
        );
        return (
            byId?.displayName ||
            focusedAccount?.displayName ||
            activeAccount?.displayName ||
            ''
        );
    }, [accounts, activeAccount, focusedAccount, owner.ownerUserId]);

    return { owner, displayName };
}
