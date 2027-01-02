import { LockIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { EmptyState } from '@/components/layout/PageScaffold';
import { cn } from '@/lib/utils';
import { AGGREGATE_ACTIONS_LOCKED_I18N_KEY } from '@/shared/accounts/aggregateActionPolicy';
import {
    DEMO_ACCOUNT_BUILD_ENABLED,
    isDemoAccountUserId
} from '@/shared/accounts/demoAccount';
import {
    selectOrderedAccounts,
    useAccountRegistryStore
} from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useAccountBoundActionsLocked } from '@/state/aggregateActionPolicy';
import { Button } from '@/ui/shadcn/button';

import { AccountAvatar } from './AccountAvatar';
import { DemoAccountBadge } from './DemoAccountBadge';

/**
 * 账号绑定页面的「聚合态门」。
 *
 * 用户定案（2026-12-10）：好友名册类页面（好友位置 / 好友列表 / 好友的模型 /
 * 好友的世界 / 群组中的好友 / 仪表板）不是聚合视图 —— 聚合模式下整页不可用，
 * 聚焦某个账号后显示**该账号**的好友。
 *
 * 与 AccountBoundActionLock（按钮 / 菜单项级禁用）的分工：
 * - 这里拦的是整页：锁定时**不渲染 children**，页面主体的 hooks 全部不跑
 *   （不做任何聚合合并计算），改渲染居中的锁定态 + 账号快捷选择；
 * - 单账号 / 已聚焦时原样渲染 children，零变化。
 *
 * 快捷选择：列出注册表里的账号（头像 + 名字），点一下就聚焦该账号，
 * 页面立刻可用 —— 不需要先回侧栏账号区。
 */
export function AccountBoundPageGate({
    children,
    className
}: {
    children: ReactNode;
    className?: string;
}) {
    const locked = useAccountBoundActionsLocked();
    if (!locked) {
        return <>{children}</>;
    }
    return <AccountBoundPageLockedState className={className} />;
}

function AccountBoundPageLockedState({ className }: { className?: string }) {
    const { t } = useTranslation();
    const accounts = useAccountRegistryStore(useShallow(selectOrderedAccounts));
    const identitiesById = useAccountRegistryStore(
        (state) => state.identitiesById
    );
    const setFocusedUserId = useAccountScopeStore(
        (state) => state.setFocusedUserId
    );
    // 示例账号只在内部测试构建里提供：官方构建不出现在快捷选择里。
    const visibleAccounts = DEMO_ACCOUNT_BUILD_ENABLED
        ? accounts
        : accounts.filter((account) => !isDemoAccountUserId(account.userId));

    return (
        <div
            data-account-bound-page-gate=""
            className={cn(
                'flex h-full min-h-0 w-full items-center justify-center overflow-y-auto p-6',
                className
            )}
        >
            <EmptyState
                className="max-w-md"
                icon={LockIcon}
                title={t(AGGREGATE_ACTIONS_LOCKED_I18N_KEY)}
            >
                <div className="flex flex-wrap items-center justify-center gap-2">
                    {visibleAccounts.map((account) => {
                        const name =
                            account.displayName ||
                            account.username ||
                            account.userId;
                        return (
                            <Button
                                key={account.userId}
                                type="button"
                                variant="outline"
                                data-account-bound-page-account={account.userId}
                                onClick={() => setFocusedUserId(account.userId)}
                            >
                                <AccountAvatar
                                    account={account}
                                    identity={identitiesById[account.userId]}
                                    size={20}
                                />
                                <span className="max-w-40 truncate">
                                    {name}
                                </span>
                                {isDemoAccountUserId(account.userId) ? (
                                    <DemoAccountBadge />
                                ) : null}
                            </Button>
                        );
                    })}
                </div>
            </EmptyState>
        </div>
    );
}
