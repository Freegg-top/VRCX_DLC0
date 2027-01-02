import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVerticalIcon } from 'lucide-react';
import {
    useCallback,
    useEffect,
    useRef,
    type CSSProperties,
    type KeyboardEvent
} from 'react';
import { useTranslation } from 'react-i18next';

import { ACCOUNT_ADDED_FADE_CLASS_NAME } from '@/components/accounts/accountAddedFade';
import { AccountAvatar } from '@/components/accounts/AccountAvatar';
import { DemoAccountBadge } from '@/components/accounts/DemoAccountBadge';
import { useAccountRealtimeEnabled } from '@/components/accounts/useAccountRealtimeEnabled';
import { cn } from '@/lib/utils';
import {
    enterDemoAccountWithFeedback,
    exitDemoAccountWithFeedback
} from '@/services/demoAccountService';
import {
    DEMO_ACCOUNT_BUILD_ENABLED,
    isDemoAccountUserId
} from '@/shared/accounts/demoAccount';
import type {
    AccountIdentity,
    AccountRecord
} from '@/shared/accounts/identity';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';
import { Switch } from '@/ui/shadcn/switch';

function formatCount(value: number | null) {
    return value === null ? '—' : String(value);
}

/**
 * 单账号「在线」开关（新规格一等公民功能；复用 appAccountRealtimeSettingsGet/Set）。
 *
 * 状态由 useAccountRealtimeEnabled 统一持有：标题栏头像右键菜单的
 * 「设为在线 / 设为离线」与这里共用同一份 store，任一处切换另一处立即跟随。
 * `reloadToken` 变化（手动刷新账号列表）时重新读一次 Rust 侧配置。
 */
function AccountRealtimeToggle({
    userId,
    reloadToken
}: {
    userId: string;
    reloadToken: number;
}) {
    const { t } = useTranslation();
    const { enabled, saving, setEnabled } = useAccountRealtimeEnabled(
        userId,
        reloadToken
    );
    const controlId = `settings-account-realtime-${userId}`;
    const label = t('accounts.realtime.toggle_label');

    return (
        <div className="flex shrink-0 flex-col items-end gap-0.5">
            <div className="flex items-center gap-2">
                <label
                    htmlFor={controlId}
                    className="text-xs leading-none font-medium"
                >
                    {label}
                </label>
                <Switch
                    id={controlId}
                    data-settings-account-realtime={userId}
                    aria-label={label}
                    checked={enabled === true}
                    disabled={saving}
                    onCheckedChange={setEnabled}
                />
            </div>
        </div>
    );
}

export type SortableAccountRowProps = {
    account: AccountRecord;
    identity: AccountIdentity | null;
    /** 展示名（displayName || username || userId）。 */
    name: string;
    /** 多账号 UI 可见（总开关开 + 账号数 ≥ 2）。 */
    multiAccountUi: boolean;
    /** 是否提供拖拽手柄（单账号 / 总开关关时不提供）。 */
    reorderable: boolean;
    isFocused: boolean;
    /** 刚添加成功的账号播放一次 120ms 淡入。 */
    recentlyAdded: boolean;
    /** 每账号在线开关的重读令牌（手动刷新账号列表时 +1）。 */
    realtimeReloadToken: number;
    /** 键盘移动后把焦点还给手柄（React 重排 DOM 会让浏览器丢焦点）。 */
    focusRequest: { userId: string; token: number } | null;
    /** 键盘上移 / 下移（delta = -1 / +1）。 */
    onMove(userId: string, delta: number): void;
    onFocusAccount(userId: string): void;
    onRestoreMergedView(): void;
};

/**
 * 账号卡的一行：拖拽手柄 + 头像 + 数据量摘要 + 「在线」开关 + 聚焦动作。
 *
 * 手柄同时是键盘入口：
 * - dnd-kit 的 KeyboardSensor：空格 / 回车拿起，方向键移动，空格 / 回车放下，Esc 取消；
 * - 手柄聚焦时直接按 ↑ / ↓ 也能上移 / 下移一行（拖拽进行中交给 dnd-kit，避免双重移动）。
 *
 * 手柄只在 `reorderable` 时渲染 —— 单账号与「多账号模式」总开关关闭时
 * 顺序对全应用没有意义，列表保持既有单账号样式。
 */
export function SortableAccountRow({
    account,
    identity,
    name,
    multiAccountUi,
    reorderable,
    isFocused,
    recentlyAdded,
    realtimeReloadToken,
    focusRequest,
    onMove,
    onFocusAccount,
    onRestoreMergedView
}: SortableAccountRowProps) {
    const { t } = useTranslation();
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const isDemo = isDemoAccountUserId(account.userId);
    const isDemoActive = isDemo && account.userId === currentUserId;
    const {
        attributes,
        listeners,
        setNodeRef,
        setActivatorNodeRef,
        transform,
        transition,
        isDragging
    } = useSortable({
        id: account.userId,
        disabled: !reorderable
    });
    const rowStyle: CSSProperties = {
        transform: CSS.Transform.toString(transform),
        transition
    };

    const handleRef = useRef<HTMLButtonElement | null>(null);
    const setHandleRef = useCallback(
        (node: HTMLButtonElement | null) => {
            handleRef.current = node;
            setActivatorNodeRef(node);
        },
        [setActivatorNodeRef]
    );
    const focusToken =
        focusRequest?.userId === account.userId ? focusRequest.token : 0;
    useEffect(() => {
        if (focusToken > 0) {
            handleRef.current?.focus();
        }
    }, [focusToken]);

    const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
        // dnd-kit 的键盘激活器（空格 / 回车拿起）必须先跑，否则会吞掉拖拽入口。
        const dndKeyDown = listeners?.onKeyDown as
            | ((event: KeyboardEvent<HTMLButtonElement>) => void)
            | undefined;
        dndKeyDown?.(event);
        if (event.defaultPrevented || isDragging) {
            // 键盘拖拽进行中：方向键由 dnd-kit 的 document 监听器处理。
            return;
        }
        if (event.key === 'ArrowUp') {
            event.preventDefault();
            onMove(account.userId, -1);
            return;
        }
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            onMove(account.userId, 1);
        }
    };

    return (
        <div
            ref={setNodeRef}
            style={rowStyle}
            data-settings-account-row={account.userId}
            className={cn(
                'flex items-center gap-3 py-1.5',
                recentlyAdded && ACCOUNT_ADDED_FADE_CLASS_NAME,
                isDragging &&
                    'relative z-10 rounded-md bg-(--state-hover-surface)'
            )}
        >
            {reorderable ? (
                <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="text-muted-foreground shrink-0 cursor-grab touch-none active:cursor-grabbing"
                    aria-label={t('accounts.settings.reorder_handle', {
                        name
                    })}
                    data-settings-account-handle={account.userId}
                    {...attributes}
                    {...listeners}
                    // dnd-kit 默认给英文 roleDescription（draggable），覆盖成本地化文案。
                    aria-roledescription={t('accounts.settings.reorder_role')}
                    ref={setHandleRef}
                    onKeyDown={handleKeyDown}
                >
                    <GripVerticalIcon data-icon="icon" />
                </Button>
            ) : null}
            <AccountAvatar
                account={account}
                identity={identity}
                size={20}
                ringless={!multiAccountUi}
            />
            <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{name}</span>
                    {isDemo ? <DemoAccountBadge /> : null}
                </div>
                <span className="text-muted-foreground truncate text-xs tabular-nums">
                    {t('accounts.summary.friends', {
                        count: formatCount(account.friendCount)
                    })}
                    {' · '}
                    {t('accounts.summary.feed', {
                        count: formatCount(account.feedCount)
                    })}
                    {' · '}
                    {t('accounts.summary.unread', {
                        count: formatCount(account.unreadNotificationCount)
                    })}
                </span>
            </div>
            {/* 示例账号：直接切换 / 退出（不走真实登录流程）；切换入口仅内部构建可见 */}
            {isDemo && (isDemoActive || DEMO_ACCOUNT_BUILD_ENABLED) ? (
                <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    className="h-6 shrink-0 px-2 text-xs"
                    data-settings-account-demo-switch={
                        isDemoActive ? undefined : account.userId
                    }
                    data-settings-account-demo-exit={
                        isDemoActive ? account.userId : undefined
                    }
                    onClick={() =>
                        void (isDemoActive
                            ? exitDemoAccountWithFeedback()
                            : enterDemoAccountWithFeedback())
                    }
                >
                    {isDemoActive
                        ? t('accounts.demo.exit')
                        : t('accounts.demo.switch')}
                </Button>
            ) : null}
            {/* 多账号 UI 可见时所有账号平级给「在线」开关
                （会话账号关掉后由 Rust 轮换自动接管）；示例账号不连真实通道，省略 */}
            {multiAccountUi && !isDemo ? (
                <AccountRealtimeToggle
                    userId={account.userId}
                    reloadToken={realtimeReloadToken}
                />
            ) : null}
            {/* 聚焦 / 恢复合流只在多账号 UI 可见时提供 */}
            {multiAccountUi ? (
                <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="h-6 shrink-0 px-2 text-xs"
                    aria-pressed={isFocused}
                    onClick={() =>
                        isFocused
                            ? onRestoreMergedView()
                            : onFocusAccount(account.userId)
                    }
                >
                    {isFocused
                        ? t('accounts.restore_merged')
                        : t('accounts.focus_account', { name })}
                </Button>
            ) : null}
        </div>
    );
}
