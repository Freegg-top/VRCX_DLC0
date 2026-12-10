import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { AGGREGATE_ACTIONS_LOCKED_I18N_KEY } from '@/shared/accounts/aggregateActionPolicy';
import { useAccountBoundActionsLocked } from '@/state/aggregateActionPolicy';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

/**
 * 账号绑定动作的「聚合态锁定」展示件。
 *
 * 用户定案：聚合模式 = 纯只读聚合视图。聚合态下必须绑定账号身份的动作
 * （邀请 / 戳一戳 / 删好友 / 屏蔽 / 关注 / 收藏 …）一律**可见但禁用**，
 * 并提示「聚焦账号后可用」；聚焦某账号后全部放开（以该账号身份执行）。
 *
 * 入口分两类：
 * - 菜单项：disabled 的菜单项不接收指针事件，浏览器原生 title 不会弹，
 *   所以在菜单里渲染一行提示（AccountBoundActionsHint）；
 * - 按钮：用 AccountBoundActionTooltip 包一层 span 承载 tooltip
 *   （disabled 按钮自身不派发鼠标事件）。
 *
 * 未锁定时两个组件都**不产生任何额外 DOM**，单账号 / 聚焦态零变化。
 */

export type AccountBoundActionLock = {
    /** 聚合态锁定。 */
    locked: boolean;
    /** 锁定提示文案（未锁定时为空串）。 */
    lockHint: string;
};

export function useAccountBoundActionLock(): AccountBoundActionLock {
    const { t } = useTranslation();
    const locked = useAccountBoundActionsLocked();
    return {
        locked,
        lockHint: locked ? t(AGGREGATE_ACTIONS_LOCKED_I18N_KEY) : ''
    };
}

/** 菜单内的锁定提示行（未锁定时不渲染）。 */
export function AccountBoundActionsHint({
    locked,
    className
}: {
    locked: boolean;
    className?: string;
}) {
    const { t } = useTranslation();
    if (!locked) {
        return null;
    }
    return (
        <div
            data-account-bound-actions-hint=""
            className={cn(
                'text-muted-foreground px-1.5 py-1 text-xs',
                className
            )}
        >
            {t(AGGREGATE_ACTIONS_LOCKED_I18N_KEY)}
        </div>
    );
}

/**
 * 按钮的锁定 tooltip：锁定时把子节点包进 span 承载 tooltip，未锁定时原样返回。
 */
export function AccountBoundActionTooltip({
    locked,
    children
}: {
    locked: boolean;
    children: ReactElement;
}): ReactNode {
    const { t } = useTranslation();
    if (!locked) {
        return children;
    }
    return (
        <Tooltip>
            <TooltipTrigger
                render={<span className="inline-flex">{children}</span>}
            />
            <TooltipContent>
                {t(AGGREGATE_ACTIONS_LOCKED_I18N_KEY)}
            </TooltipContent>
        </Tooltip>
    );
}
