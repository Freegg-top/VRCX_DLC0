import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { MobileStoreListStatus } from '../../state/mobileStoreStore';
import { SettingsFailure } from '../settings/SettingsPrimitives';
import { StoreStateBlock } from './StoreStateBlock';

/**
 * 记录类页签（购买记录 / 交易 / 已授权模型）的外壳：状态 + 列表 + 「加载更多」。
 *
 * 失败口径照移动端：刷新失败**保留已加载的行**并在列表上方给一行失败提示
 * （可展开原始详情）；只有首次加载就失败才整块落到失败态。
 */
export function StoreListShell({
    status,
    error,
    rowCount,
    emptyIcon,
    emptyTitle,
    errorTitle,
    onRetry,
    hasMore,
    onShowMore,
    children
}: {
    status: MobileStoreListStatus;
    error: string | null;
    rowCount: number;
    emptyIcon: LucideIcon;
    emptyTitle: string;
    errorTitle: string;
    onRetry: () => void;
    hasMore: boolean;
    onShowMore: () => void;
    children: ReactNode;
}) {
    const { t } = useTranslation('mobile');

    if (status === 'loading' && rowCount === 0) {
        return <StoreStateBlock busy title={t('store.loading')} />;
    }
    if (status === 'error' && rowCount === 0) {
        return (
            <StoreStateBlock
                icon={emptyIcon}
                title={errorTitle}
                action={
                    <button
                        type="button"
                        onClick={onRetry}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                }
            />
        );
    }
    if (rowCount === 0) {
        return <StoreStateBlock icon={emptyIcon} title={emptyTitle} />;
    }

    return (
        <div className="mobile-scroll flex min-h-0 flex-1 flex-col">
            {status === 'error' ? (
                <div className="border-border shrink-0 border-b px-3 py-1">
                    <SettingsFailure message={errorTitle} detail={error} />
                </div>
            ) : null}
            <ul className="divide-border divide-y">{children}</ul>
            <div className="flex shrink-0 items-center justify-center px-4 py-4">
                {hasMore ? (
                    <button
                        type="button"
                        onClick={onShowMore}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('store.show_more')}
                    </button>
                ) : (
                    <span className="text-muted-foreground text-xs">
                        {t('store.all_loaded')}
                    </span>
                )}
            </div>
        </div>
    );
}
