import { RefreshCwIcon, SearchIcon, XIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Spinner } from '@/ui/shadcn/spinner';

import { SettingsFailure } from '../settings/SettingsPrimitives';

/**
 * 候选池卡片：候选对象数量 + 反查进度 + 开始 / 取消 / 强制重新查询。
 *
 * 桌面这一块是「遇到过的玩家」日志池（加载 / 刷新带二次确认）；手机端按用户定规
 * 砍掉日志来源，候选池只保留**实例房主信号**（从名册现算，不落库），所以这里
 * 没有「加载日志」这一步，按钮直接对应反查：开始（读已保存结果 + 入队整池）、
 * 取消（停队列、保留已得结果）、强制重新查询（绕过 14 天保鲜集）。
 */
export function FriendNetworkPoolCard({
    analysis,
    loadError,
    loaded,
    loading,
    onCancel,
    onRefresh,
    onStart,
    persistenceUnavailable,
    poolCount,
    rosterReady
}: {
    analysis: { done: number; running: boolean; total: number };
    /** 读取已保存结果失败的原始文案（只给「查看详情」用）。 */
    loadError: string | null;
    loaded: boolean;
    loading: boolean;
    onCancel: () => void;
    onRefresh: () => void;
    onStart: () => void;
    persistenceUnavailable: boolean;
    poolCount: number;
    rosterReady: boolean;
}) {
    const { t } = useTranslation('mobile');
    const progressPercent =
        analysis.total > 0
            ? Math.min(100, Math.round((analysis.done / analysis.total) * 100))
            : 0;

    return (
        <section className="border-border flex flex-col gap-2 border-b px-3 py-2">
            <div className="flex flex-col gap-0.5">
                <h2 className="text-sm font-semibold">
                    {t('friendnetwork.pool_title')}
                </h2>
                <p className="text-muted-foreground text-xs leading-relaxed">
                    {t('friendnetwork.pool_description')}
                </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
                {!loaded ? (
                    <button
                        type="button"
                        disabled={loading || !rosterReady}
                        onClick={onStart}
                        className="bg-primary text-primary-foreground flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm disabled:opacity-50"
                    >
                        {loading ? (
                            <Spinner className="size-4" />
                        ) : (
                            <SearchIcon className="size-4" />
                        )}
                        <span>
                            {loading
                                ? t('friendnetwork.starting')
                                : t('friendnetwork.start')}
                        </span>
                    </button>
                ) : analysis.running ? (
                    <button
                        type="button"
                        onClick={onCancel}
                        className="border-border flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        <XIcon className="size-4" />
                        <span>{t('friendnetwork.cancel')}</span>
                    </button>
                ) : (
                    <button
                        type="button"
                        disabled={loading}
                        onClick={onRefresh}
                        className="border-border flex min-h-11 items-center gap-1.5 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        <RefreshCwIcon className="size-4" />
                        <span>{t('friendnetwork.refresh')}</span>
                    </button>
                )}
            </div>

            {!rosterReady ? (
                <p className="text-muted-foreground text-xs leading-relaxed">
                    {t('friendnetwork.pool_need_roster')}
                </p>
            ) : null}

            {loadError ? (
                <SettingsFailure
                    message={t('friendnetwork.load_failed')}
                    detail={loadError}
                />
            ) : null}

            {persistenceUnavailable ? (
                <p className="text-muted-foreground text-xs leading-relaxed">
                    {t('friendnetwork.persist_failed')}
                </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="text-sm">
                    {t('friendnetwork.pool_count', { count: poolCount })}
                </span>
                {analysis.total > 0 ? (
                    <span className="text-muted-foreground text-xs tabular-nums">
                        {t('friendnetwork.analyzed', {
                            done: analysis.done,
                            total: analysis.total
                        })}
                    </span>
                ) : null}
            </div>

            {analysis.running && analysis.total > 0 ? (
                <div className="flex flex-col gap-1">
                    <p className="text-muted-foreground text-xs">
                        {t('friendnetwork.progress', {
                            done: analysis.done,
                            total: analysis.total
                        })}
                    </p>
                    <div className="bg-muted h-1.5 w-full overflow-hidden rounded-full">
                        <div
                            className="bg-primary h-full rounded-full"
                            style={{ width: `${progressPercent}%` }}
                        />
                    </div>
                </div>
            ) : null}

            {poolCount === 0 ? (
                <div className="flex flex-col gap-1">
                    <p className="text-sm">{t('friendnetwork.pool_empty')}</p>
                    <p className="text-muted-foreground text-xs leading-relaxed">
                        {t('friendnetwork.pool_empty_hint')}
                    </p>
                </div>
            ) : null}
        </section>
    );
}
