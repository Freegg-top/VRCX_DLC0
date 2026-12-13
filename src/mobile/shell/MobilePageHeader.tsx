import { ChevronLeftIcon } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router';
import { useShallow } from 'zustand/react/shallow';

import { cn } from '@/lib/utils';
import { useFriendRosterStore } from '@/state/friendRosterStore';

import {
    readMobileActivationContext,
    registerMobileActivationNavigator
} from '../runtime/mobileActivationController';
import {
    formatSyncClock,
    pickLaterIso,
    refreshMobileSyncStatus,
    resolveSyncStatusLabelKey
} from '../runtime/mobileSyncStatusController';
import { useMobileSyncStatusStore } from '../state/mobileSyncStatusStore';

/**
 * 系统风格页面标题栏。
 *
 * 手机端不做自绘可拖拽标题栏（桌面 `AppTitleBar` 那套在安卓上无意义），
 * 只保留：安全区留白、居中标题、推入页的返回按钮。
 *
 * 另外承担两件需要「几乎常驻」挂载点的应用级小事：
 * - 标题下方的「上次同步」副标题：后端的前后台补拉时间（`app__mobile_sync_status_get`，
 *   只在挂载与回前台时刷新，不轮询）与前端最近一次成功取到好友名册基线的时间
 *   （`useFriendRosterStore.lastLoadedAt`）取较晚者——冷启动后补拉时间是空的，
 *   只看它会把已经同步过的状态误报成「尚未同步」；
 * - 注册通知点击的路由导航器：系统通知的目标由 `mobileActivationController`
 *   攥着，等这里注册好导航器才真正跳（冷启动时目标会早于外壳就绪）。
 */
export function MobilePageHeader({
    title,
    showBack = false,
    onBack,
    actions,
    className
}: {
    title: string;
    showBack?: boolean;
    onBack?: () => void;
    actions?: ReactNode;
    className?: string;
}) {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    const location = useLocation();
    const syncStatus = useMobileSyncStatusStore(
        useShallow((state) => ({
            ready: state.ready,
            background: state.background,
            lastCatchUpAt: state.lastCatchUpAt
        }))
    );

    useEffect(() => {
        registerMobileActivationNavigator((to) => {
            navigate(to);
        });
        return () => registerMobileActivationNavigator(null);
    }, [navigate]);

    useEffect(() => {
        void refreshMobileSyncStatus();
    }, []);

    // 前端最近一次成功取到好友名册基线的时间（名册是手机端的核心数据，
    // 启动时的第一轮拉取就是「同步」；`error` 态不算）。
    const rosterSyncedAt = useFriendRosterStore((state) =>
        state.loadStatus === 'ready' ? state.lastLoadedAt : null
    );
    const lastSyncAt = pickLaterIso(syncStatus.lastCatchUpAt, rosterSyncedAt);

    const syncLabelKey = resolveSyncStatusLabelKey({
        ...syncStatus,
        lastCatchUpAt: lastSyncAt
    });
    const subtitle = !syncLabelKey
        ? ''
        : syncLabelKey === 'notifications.sync_status.last_sync'
          ? t(syncLabelKey, {
                time: formatSyncClock(lastSyncAt) ?? ''
            })
          : t(syncLabelKey);

    const activationContext = readMobileActivationContext(
        location.pathname,
        location.search
    );

    return (
        <header
            className={cn(
                'bg-background/95 supports-[backdrop-filter]:bg-background/80 border-border sticky top-0 z-20 shrink-0 border-b backdrop-blur',
                className
            )}
            style={{ paddingTop: 'var(--mobile-safe-top)' }}
        >
            <div
                className="flex items-center gap-1 px-1"
                style={{ height: 'var(--mobile-header-height)' }}
            >
                <div className="flex w-12 shrink-0 items-center justify-start">
                    {showBack ? (
                        <button
                            type="button"
                            onClick={onBack}
                            aria-label={t('common.back')}
                            className="text-foreground flex size-11 items-center justify-center rounded-full hover:bg-[var(--state-hover-surface)] active:bg-[var(--state-pressed-surface)]"
                        >
                            <ChevronLeftIcon className="size-6" />
                        </button>
                    ) : null}
                </div>
                <div className="flex min-w-0 flex-1 flex-col items-center justify-center">
                    <h1 className="max-w-full min-w-0 truncate text-center text-base leading-tight font-semibold">
                        {title}
                    </h1>
                    {subtitle ? (
                        <p className="text-muted-foreground max-w-full min-w-0 truncate text-center text-xs leading-tight">
                            {subtitle}
                        </p>
                    ) : null}
                </div>
                <div className="flex w-12 shrink-0 items-center justify-end">
                    {actions}
                </div>
            </div>
            {activationContext ? (
                <p className="text-muted-foreground border-border/60 max-w-full truncate border-t px-4 py-1 text-center text-xs">
                    {activationContext.kind === 'group'
                        ? t('notifications.activation.group', {
                              groupId: activationContext.value
                          })
                        : t('notifications.activation.location', {
                              location: activationContext.value
                          })}
                </p>
            ) : null}
        </header>
    );
}
