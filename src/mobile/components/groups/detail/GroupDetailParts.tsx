import { ChevronDownIcon, Loader2Icon, ServerOffIcon } from 'lucide-react';
import {
    createContext,
    useCallback,
    useContext,
    useId,
    useMemo,
    useState,
    type ReactNode
} from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { convertFileUrlToImageUrl } from '@/shared/utils/entityMedia';
import { useRuntimeStore } from '@/state/runtimeStore';

import type {
    MobileGroupErrorKind,
    MobileGroupLoadStatus
} from '../../../state/mobileGroupDetailStore';
import { MobileAvatar } from '../../MobileAvatar';
import { SettingsFailure } from '../../settings/SettingsPrimitives';

/**
 * 群组详情页的共用触屏原语。
 *
 * - 页签条 / 列表状态（加载 / 未连接宿主 / 失败 / 空态）/ 用户行 / 「加载更多」；
 * - 二次确认面板（破坏性操作必须先过这一关）；
 * - 动作反馈条（进行中 / 成功 / 失败 + 可展开原始详情）。
 *
 * 触控目标一律 ≥ 44px（按钮 min-h-11）。
 */

/* ------------------------------------------------------------------ */
/* 图片                                                                 */
/* ------------------------------------------------------------------ */

export function useGroupImageUrl(
    url: string | null | undefined,
    resolution: string | number = 256
): string {
    const endpoint = useRuntimeStore((state) => state.auth.currentUserEndpoint);
    return useMemo(
        () => convertFileUrlToImageUrl(url, resolution, endpoint || null),
        [url, resolution, endpoint]
    );
}

/* ------------------------------------------------------------------ */
/* 按钮                                                                 */
/* ------------------------------------------------------------------ */

type GroupButtonProps = {
    children: ReactNode;
    onClick: () => void;
    disabled?: boolean;
    className?: string;
    ariaLabel?: string;
};

export function GroupPrimaryButton({
    children,
    onClick,
    disabled,
    className,
    ariaLabel
}: GroupButtonProps) {
    return (
        <button
            type="button"
            aria-label={ariaLabel}
            disabled={disabled}
            onClick={onClick}
            className={cn(
                'mobile-pressable bg-primary text-primary-foreground min-h-11 rounded-full px-4 text-sm font-medium disabled:opacity-50',
                className
            )}
        >
            {children}
        </button>
    );
}

export function GroupSecondaryButton({
    children,
    onClick,
    disabled,
    className,
    ariaLabel
}: GroupButtonProps) {
    return (
        <button
            type="button"
            aria-label={ariaLabel}
            disabled={disabled}
            onClick={onClick}
            className={cn(
                'mobile-pressable border-border text-foreground min-h-11 rounded-full border px-4 text-sm disabled:opacity-50',
                className
            )}
        >
            {children}
        </button>
    );
}

export function GroupDangerButton({
    children,
    onClick,
    disabled,
    className,
    ariaLabel
}: GroupButtonProps) {
    return (
        <button
            type="button"
            aria-label={ariaLabel}
            disabled={disabled}
            onClick={onClick}
            className={cn(
                'mobile-pressable border-destructive/50 text-destructive min-h-11 rounded-full border px-4 text-sm disabled:opacity-50',
                className
            )}
        >
            {children}
        </button>
    );
}

export function GroupChip({
    children,
    tone = 'muted'
}: {
    children: ReactNode;
    tone?: 'muted' | 'primary' | 'danger';
}) {
    return (
        <span
            className={cn(
                'inline-flex items-center rounded-full border px-2 py-0.5 text-xs',
                tone === 'primary'
                    ? 'border-primary/40 text-primary'
                    : tone === 'danger'
                      ? 'border-destructive/40 text-destructive'
                      : 'border-border text-muted-foreground'
            )}
        >
            {children}
        </span>
    );
}

/* ------------------------------------------------------------------ */
/* 页签条                                                               */
/* ------------------------------------------------------------------ */

export type GroupDetailTabId =
    | 'members'
    | 'bans'
    | 'invites'
    | 'announcement'
    | 'roles'
    | 'transfer';

export const GROUP_DETAIL_TAB_LABEL_KEYS: Record<GroupDetailTabId, string> = {
    members: 'groupdetail.tab_members',
    bans: 'groupdetail.tab_bans',
    invites: 'groupdetail.tab_invites',
    announcement: 'groupdetail.tab_announcement',
    roles: 'groupdetail.tab_roles',
    transfer: 'groupdetail.tab_transfer'
};

export function GroupDetailTabBar({
    tabs,
    activeTab,
    onChange
}: {
    tabs: readonly GroupDetailTabId[];
    activeTab: GroupDetailTabId;
    onChange: (tab: GroupDetailTabId) => void;
}) {
    const { t } = useTranslation('mobile');

    return (
        <div
            role="tablist"
            aria-label={t('groupdetail.tabs_label')}
            className="border-border bg-background sticky top-0 z-10 flex shrink-0 [scrollbar-width:none] gap-1 overflow-x-auto border-b px-2 [&::-webkit-scrollbar]:hidden"
        >
            {tabs.map((tab) => {
                const selected = tab === activeTab;
                return (
                    <button
                        key={tab}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => onChange(tab)}
                        className={cn(
                            'flex min-h-11 shrink-0 items-center border-b-2 px-3 text-sm whitespace-nowrap',
                            selected
                                ? 'border-primary text-foreground font-medium'
                                : 'text-muted-foreground border-transparent'
                        )}
                    >
                        {t(GROUP_DETAIL_TAB_LABEL_KEYS[tab])}
                    </button>
                );
            })}
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* 列表状态                                                             */
/* ------------------------------------------------------------------ */

export function GroupHostUnavailable({ hintKey }: { hintKey: string }) {
    const { t } = useTranslation('mobile');
    return (
        <div className="text-muted-foreground flex flex-col items-center gap-2 px-6 py-10 text-center">
            <ServerOffIcon className="size-6" />
            <p className="text-foreground text-sm font-medium">
                {t('groupdetail.host_unavailable')}
            </p>
            <p className="max-w-sm text-xs leading-relaxed">{t(hintKey)}</p>
        </div>
    );
}

export function GroupLoading({ labelKey }: { labelKey?: string }) {
    const { t } = useTranslation('mobile');
    return (
        <div className="text-muted-foreground flex items-center justify-center gap-2 px-6 py-10">
            <Loader2Icon className="size-4 animate-spin" />
            <p className="text-sm">{t(labelKey ?? 'groupdetail.loading')}</p>
        </div>
    );
}

/**
 * 页签内容的加载 / 未连接宿主 / 失败 / 空态。
 *
 * 失败永远内联（`SettingsFailure`：本地化主文案 + 可展开原始详情）+ 重试，
 * 不把整页打成错误页。
 */
export function GroupListStateView({
    status,
    error,
    errorKind,
    failureKey,
    emptyKey,
    isEmpty,
    onRetry,
    children
}: {
    status: MobileGroupLoadStatus;
    error: string | null;
    errorKind: MobileGroupErrorKind;
    failureKey: string;
    emptyKey: string;
    isEmpty: boolean;
    onRetry: () => void;
    children: ReactNode;
}) {
    const { t } = useTranslation('mobile');

    if (status === 'error') {
        if (errorKind === 'host-unavailable') {
            return (
                <GroupHostUnavailable hintKey="groupdetail.host_unavailable_hint" />
            );
        }
        return (
            <div className="flex flex-col gap-2 px-4 py-6">
                <SettingsFailure message={t(failureKey)} detail={error} />
                <button
                    type="button"
                    onClick={onRetry}
                    className="border-border min-h-11 self-start rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                >
                    {t('common.retry')}
                </button>
            </div>
        );
    }

    if (status === 'idle' || status === 'loading') {
        return <GroupLoading />;
    }

    if (isEmpty) {
        return (
            <div className="text-muted-foreground flex items-center justify-center px-6 py-10 text-center">
                <p className="text-sm">{t(emptyKey)}</p>
            </div>
        );
    }

    return <>{children}</>;
}

/** 列表页脚：还有下一页就给「加载更多」，失败给重试。 */
export function GroupLoadMore({
    hasMore,
    loadingMore,
    error,
    onLoadMore
}: {
    hasMore: boolean;
    loadingMore: boolean;
    error: string | null;
    onLoadMore: () => void;
}) {
    const { t } = useTranslation('mobile');

    if (!hasMore && !error) {
        return null;
    }

    return (
        <div className="flex flex-col gap-2 px-4 py-3">
            {error ? (
                <SettingsFailure
                    message={t('groupdetail.action_failed')}
                    detail={error}
                />
            ) : null}
            {hasMore ? (
                <button
                    type="button"
                    disabled={loadingMore}
                    onClick={onLoadMore}
                    className="border-border min-h-11 self-start rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                >
                    {loadingMore ? (
                        <span className="flex items-center gap-2">
                            <Loader2Icon className="size-4 animate-spin" />
                            {t('groupdetail.members_loading_more')}
                        </span>
                    ) : (
                        t('groupdetail.members_load_more')
                    )}
                </button>
            ) : null}
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* 用户行                                                               */
/* ------------------------------------------------------------------ */

export function GroupUserRow({
    displayName,
    iconUrl,
    meta,
    trailing,
    onClick,
    actionLabel
}: {
    displayName: string;
    iconUrl: string;
    meta?: ReactNode;
    trailing?: ReactNode;
    onClick?: () => void;
    actionLabel?: string;
}) {
    const imageUrl = useGroupImageUrl(iconUrl, 128);
    const body = (
        <>
            <MobileAvatar imageUrl={imageUrl} name={displayName} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-sm font-medium">
                    {displayName}
                </span>
                {meta ? (
                    <span className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-1 text-xs">
                        {meta}
                    </span>
                ) : null}
            </span>
            {trailing ? (
                <span className="shrink-0">{trailing}</span>
            ) : onClick ? (
                <ChevronDownIcon
                    aria-hidden="true"
                    className="text-muted-foreground size-4 shrink-0 -rotate-90"
                />
            ) : null}
        </>
    );

    const className =
        'border-border flex min-h-14 w-full items-center gap-3 border-b px-4 py-2 text-left last:border-b-0';

    if (onClick) {
        return (
            <button
                type="button"
                aria-label={actionLabel}
                onClick={onClick}
                className={cn('mobile-pressable', className)}
            >
                {body}
            </button>
        );
    }
    return <div className={className}>{body}</div>;
}

/* ------------------------------------------------------------------ */
/* 二次确认                                                             */
/* ------------------------------------------------------------------ */

export type GroupConfirmRequest = {
    title: string;
    description: string;
    confirmLabel: string;
    destructive?: boolean;
    /** 用户点「确定」之后才执行。 */
    run: () => void;
};

type GroupConfirmContextValue = {
    request: (request: GroupConfirmRequest) => void;
};

const GroupConfirmContext = createContext<GroupConfirmContextValue | null>(
    null
);

/** 二次确认的发起入口（页签 / 头部用）。 */
export function useGroupConfirm(): GroupConfirmContextValue {
    const context = useContext(GroupConfirmContext);
    if (!context) {
        throw new Error(
            'useGroupConfirm must be used inside GroupConfirmProvider'
        );
    }
    return context;
}

/**
 * 二次确认面板（整页只有一个）。
 *
 * 破坏性操作（踢人 / 封禁 / 转让 / 退出 / 删除群组）必须先在这里确认，
 * 确认之前一条命令都不会发。
 */
export function GroupConfirmProvider({ children }: { children: ReactNode }) {
    const { t } = useTranslation('mobile');
    const [pending, setPending] = useState<GroupConfirmRequest | null>(null);
    const titleId = useId();
    const descriptionId = useId();

    const request = useCallback((next: GroupConfirmRequest) => {
        setPending(next);
    }, []);
    const cancel = useCallback(() => setPending(null), []);
    const confirm = useCallback(() => {
        const current = pending;
        setPending(null);
        current?.run();
    }, [pending]);

    const value = useMemo(() => ({ request }), [request]);

    return (
        <GroupConfirmContext.Provider value={value}>
            {children}
            {pending ? (
                <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby={titleId}
                    aria-describedby={descriptionId}
                    className="fixed inset-0 z-50 flex flex-col justify-end"
                >
                    <button
                        type="button"
                        aria-label={t('common.cancel')}
                        onClick={cancel}
                        className="absolute inset-0 bg-black/40"
                    />
                    <div
                        className="bg-background border-border relative z-10 flex flex-col gap-3 rounded-t-2xl border-t px-4 pt-4 shadow-lg"
                        style={{
                            paddingBottom:
                                'calc(var(--mobile-safe-bottom) + 1rem)'
                        }}
                    >
                        <h2 id={titleId} className="text-base font-semibold">
                            {pending.title}
                        </h2>
                        <p
                            id={descriptionId}
                            className="text-muted-foreground text-sm leading-relaxed"
                        >
                            {pending.description}
                        </p>
                        <div className="flex flex-col gap-2">
                            <button
                                type="button"
                                onClick={confirm}
                                className={cn(
                                    'mobile-pressable min-h-11 rounded-full px-4 text-sm font-medium',
                                    pending.destructive
                                        ? 'bg-destructive text-destructive-foreground'
                                        : 'bg-primary text-primary-foreground'
                                )}
                            >
                                {pending.confirmLabel}
                            </button>
                            <button
                                type="button"
                                onClick={cancel}
                                className="border-border min-h-11 rounded-full border px-4 text-sm"
                            >
                                {t('common.cancel')}
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}
        </GroupConfirmContext.Provider>
    );
}

/* ------------------------------------------------------------------ */
/* 动作反馈                                                             */
/* ------------------------------------------------------------------ */

/** 进行中 / 成功 / 失败（失败带可展开的原始详情）。 */
export function GroupActionStatus({
    running,
    successKey,
    error
}: {
    running: string | null;
    successKey: string | null;
    error: string | null;
}) {
    const { t } = useTranslation('mobile');

    if (running) {
        return (
            <p
                role="status"
                className="text-muted-foreground border-border flex items-center gap-2 border-b px-4 py-2 text-xs"
            >
                <Loader2Icon className="size-3.5 animate-spin" />
                {t('groupdetail.action_running')}
            </p>
        );
    }
    if (error) {
        return (
            <div className="border-border border-b px-4 py-2">
                <SettingsFailure
                    message={t('groupdetail.action_failed')}
                    detail={error}
                />
            </div>
        );
    }
    if (successKey) {
        return (
            <p
                role="status"
                className="border-border border-b px-4 py-2 text-xs text-emerald-600 dark:text-emerald-400"
            >
                {t(successKey)}
            </p>
        );
    }
    return null;
}

/** 页签内的小标题。 */
export function GroupSectionTitle({ children }: { children: ReactNode }) {
    return (
        <h3 className="text-muted-foreground px-4 pt-3 pb-1 text-xs font-medium">
            {children}
        </h3>
    );
}

/** 底部弹出面板里的动作行（≥ 44px）。 */
export function GroupSheetAction({
    children,
    onClick,
    destructive = false,
    disabled = false
}: {
    children: ReactNode;
    onClick: () => void;
    destructive?: boolean;
    disabled?: boolean;
}) {
    return (
        <button
            type="button"
            disabled={disabled}
            onClick={onClick}
            className={cn(
                'mobile-pressable flex min-h-12 w-full items-center gap-2 rounded-xl px-3 text-left text-sm disabled:opacity-50',
                destructive ? 'text-destructive' : 'text-foreground'
            )}
        >
            {children}
        </button>
    );
}
