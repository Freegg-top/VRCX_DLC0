import { ExternalLinkIcon, ServerOffIcon, XIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { useShallow } from 'zustand/react/shallow';

import { cn } from '@/lib/utils';
import { Progress, ProgressLabel, ProgressValue } from '@/ui/shadcn/progress';

import { SettingsFailure } from '../components/settings/SettingsPrimitives';
import {
    buildMobileFavoriteImportGroupOptions,
    cancelMobileFavoriteImport,
    clearMobileFavoriteImportErrors,
    clearMobileFavoriteImportRows,
    closeMobileFavoriteImport,
    countDetectedMobileFavoriteImportIds,
    describeMobileFavoriteImportRow,
    hydrateMobileFavoriteImportStatus,
    importMobileFavoriteImportRows,
    normalizeMobileFavoriteImportKind,
    openMobileFavoriteImport,
    processMobileFavoriteImportList,
    removeMobileFavoriteImportRow,
    setMobileFavoriteImportInput,
    setMobileFavoriteImportLocalGroup,
    setMobileFavoriteImportRemoteGroup
} from '../runtime/mobileFavoriteImportController';
import { loadMobileFavorites } from '../runtime/mobileFavoritesController';
import { useMobileFavoriteImportStore } from '../state/mobileFavoriteImportStore';
import { useMobileFavoritesStore } from '../state/mobileFavoritesStore';

/**
 * 收藏导入页（粘贴列表 → 处理 → 导入到 VRChat / 本地分组）。
 *
 * 桌面是「左粘贴框 + 右表格 + 底部目标选择」的整页；手机端按触屏重排成单列：
 * 粘贴框 → 处理 / 取消 + 进度 → 错误区 → 已解析的条目卡片 → 目标（VRChat / 本地 + 分组胶囊）
 * → 清空表格 / 导入。
 *
 * 流程与桌面逐条一致：解析（hydrate）→ 表格行 → 选目标 → 导入（import）→ 成功的行移除；
 * 取消 / 关闭都会取消在途的后台运行。聚合态整页锁定（外壳接线），控制器不发命令。
 */
function RowThumb({ url }: { url: string }) {
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        setFailed(false);
    }, [url]);

    if (!url || failed) {
        // 行上已经有名字，缩略图占位对读屏是纯装饰。
        return (
            <span
                aria-hidden="true"
                className="bg-muted border-border flex size-12 shrink-0 items-center justify-center rounded-md border"
            />
        );
    }
    return (
        <span className="bg-muted border-border flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md border">
            <img
                src={url}
                alt=""
                referrerPolicy="no-referrer"
                loading="lazy"
                decoding="async"
                onError={() => setFailed(true)}
                className="size-full object-cover"
            />
        </span>
    );
}

export function FavoriteImportPage() {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const kind = normalizeMobileFavoriteImportKind(searchParams.get('kind'));

    const {
        input,
        rows,
        loading,
        progress,
        progressTotal,
        importProgress,
        importProgressTotal,
        errors,
        remoteGroupName,
        localGroupId
    } = useMobileFavoriteImportStore(
        useShallow((state) => ({
            input: state.input,
            rows: state.rows,
            loading: state.loading,
            progress: state.progress,
            progressTotal: state.progressTotal,
            importProgress: state.importProgress,
            importProgressTotal: state.importProgressTotal,
            errors: state.errors,
            remoteGroupName: state.remoteGroupName,
            localGroupId: state.localGroupId
        }))
    );
    const favoritesStatus = useMobileFavoritesStore((state) => state.status);
    const [location, setLocation] = useState<'remote' | 'local'>('remote');

    const activeKind = kind ?? 'world';

    useEffect(() => {
        if (!kind) {
            return undefined;
        }
        openMobileFavoriteImport(kind);
        // 目标分组要现读一份收藏基线（导入页不依赖收藏页的镜像）。
        void loadMobileFavorites({ kind });
        void hydrateMobileFavoriteImportStatus();
        return () => {
            closeMobileFavoriteImport();
        };
    }, [kind]);

    const detectedCount = useMemo(
        () => countDetectedMobileFavoriteImportIds(activeKind, input, rows),
        [activeKind, input, rows]
    );

    const groupOptions = useMemo(
        () => buildMobileFavoriteImportGroupOptions(activeKind, location),
        // 收藏基线变化（刷新 / 导入完成）时要重算分组选项。
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [activeKind, location, favoritesStatus, rows.length]
    );

    if (!kind) {
        return <Navigate to="/favorites" replace />;
    }

    const activeTotal = progressTotal || importProgressTotal;
    const activeDone = progressTotal ? progress : importProgress;
    const progressLabel = progressTotal
        ? t('favorites.import.status_processing')
        : t('favorites.import.status_importing');
    const progressValue =
        activeTotal > 0 ? Math.round((activeDone / activeTotal) * 100) : null;
    const selectedGroup =
        location === 'remote' ? remoteGroupName : localGroupId;

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="mobile-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3">
                <p className="text-muted-foreground text-xs leading-relaxed">
                    {t('favorites.import.description')}
                </p>

                <textarea
                    value={input}
                    onChange={(event) =>
                        setMobileFavoriteImportInput(event.target.value)
                    }
                    placeholder={t('favorites.import.placeholder')}
                    aria-label={t('favorites.import.placeholder')}
                    rows={6}
                    className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 min-h-32 w-full rounded-xl border p-3 font-mono text-xs outline-none focus-visible:ring-3"
                />

                <div className="flex items-center justify-between gap-3">
                    <span className="text-muted-foreground text-sm tabular-nums">
                        {loading
                            ? null
                            : t('favorites.import.detected_count', {
                                  count: detectedCount
                              })}
                    </span>
                    {loading ? (
                        <button
                            type="button"
                            onClick={cancelMobileFavoriteImport}
                            className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                        >
                            {t('common.cancel')}
                        </button>
                    ) : (
                        <button
                            type="button"
                            disabled={detectedCount === 0}
                            onClick={() =>
                                void processMobileFavoriteImportList()
                            }
                            className="bg-primary text-primary-foreground min-h-11 rounded-full px-5 text-sm disabled:opacity-50"
                        >
                            {t('favorites.import.process')}
                        </button>
                    )}
                </div>

                {loading ? (
                    <Progress value={progressValue}>
                        <ProgressLabel className="text-muted-foreground text-sm font-normal">
                            {progressLabel}
                        </ProgressLabel>
                        <ProgressValue>
                            {() => `${activeDone} / ${activeTotal}`}
                        </ProgressValue>
                    </Progress>
                ) : null}

                {favoritesStatus === 'host-unavailable' ? (
                    <div className="text-muted-foreground flex flex-col items-center gap-2 px-6 py-6 text-center">
                        <ServerOffIcon className="size-7" />
                        <p className="text-foreground text-base font-medium">
                            {t('favorites.host_unavailable')}
                        </p>
                        <p className="max-w-sm text-sm leading-relaxed">
                            {t('favorites.host_unavailable_hint')}
                        </p>
                    </div>
                ) : null}

                {errors ? (
                    <div className="flex flex-col gap-1">
                        <button
                            type="button"
                            onClick={clearMobileFavoriteImportErrors}
                            className="border-border min-h-11 self-start rounded-full border px-4 text-xs active:bg-[var(--state-pressed-surface)]"
                        >
                            {t('favorites.import.clear_errors')}
                        </button>
                        <SettingsFailure
                            message={t('favorites.import.errors')}
                            detail={errors}
                        />
                    </div>
                ) : null}

                <div className="flex flex-col gap-2">
                    {rows.length ? (
                        rows.map((row) => {
                            const described = describeMobileFavoriteImportRow(
                                activeKind,
                                row
                            );
                            return (
                                <div
                                    key={row.id}
                                    className="border-border bg-card flex items-center gap-3 rounded-xl border px-3 py-2"
                                >
                                    <RowThumb url={described.imageUrl} />
                                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                                        <span className="truncate text-sm font-medium">
                                            {described.name}
                                        </span>
                                        {described.detail ? (
                                            <span className="text-muted-foreground truncate text-xs">
                                                {described.detail}
                                            </span>
                                        ) : null}
                                        <span className="text-muted-foreground truncate font-mono text-[11px]">
                                            {row.id}
                                        </span>
                                    </div>
                                    {activeKind === 'world' ||
                                    activeKind === 'friend' ? (
                                        <button
                                            type="button"
                                            aria-label={t(
                                                'favorites.import.open'
                                            )}
                                            onClick={() =>
                                                navigate(
                                                    activeKind === 'world'
                                                        ? `/worlds/${row.id}`
                                                        : `/friend/${row.id}`
                                                )
                                            }
                                            className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
                                        >
                                            <ExternalLinkIcon className="size-4" />
                                        </button>
                                    ) : null}
                                    <button
                                        type="button"
                                        aria-label={t(
                                            'favorites.import.exclude'
                                        )}
                                        onClick={() =>
                                            removeMobileFavoriteImportRow(
                                                row.id
                                            )
                                        }
                                        className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
                                    >
                                        <XIcon className="size-4" />
                                    </button>
                                </div>
                            );
                        })
                    ) : (
                        <p className="text-muted-foreground px-2 py-6 text-center text-sm">
                            {t(`favorites.import.empty.${activeKind}`)}
                        </p>
                    )}
                </div>
            </div>

            <div
                className="border-border bg-background flex shrink-0 flex-col gap-2 border-t px-3 pt-2"
                style={{ paddingBottom: 'var(--mobile-safe-bottom)' }}
            >
                <div className="flex items-center gap-2">
                    <span className="text-muted-foreground shrink-0 text-sm">
                        {t('favorites.import.import_to')}
                    </span>
                    <div className="flex gap-1">
                        {(['remote', 'local'] as const).map((entry) => (
                            <button
                                key={entry}
                                type="button"
                                aria-pressed={location === entry}
                                onClick={() => {
                                    setLocation(entry);
                                    if (entry === 'remote') {
                                        setMobileFavoriteImportRemoteGroup('');
                                    } else {
                                        setMobileFavoriteImportLocalGroup('');
                                    }
                                }}
                                className={cn(
                                    'min-h-11 rounded-full border px-4 text-sm',
                                    location === entry
                                        ? 'border-primary bg-primary text-primary-foreground'
                                        : 'border-border text-foreground'
                                )}
                            >
                                {entry === 'remote'
                                    ? t('favorites.import.vrchat')
                                    : t('favorites.import.local')}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="mobile-scroll flex items-center gap-2 overflow-x-auto">
                    {groupOptions.length ? (
                        groupOptions.map((option) => (
                            <button
                                key={option.key}
                                type="button"
                                aria-pressed={selectedGroup === option.value}
                                disabled={option.disabled}
                                onClick={() => {
                                    if (location === 'remote') {
                                        setMobileFavoriteImportRemoteGroup(
                                            option.value
                                        );
                                    } else {
                                        setMobileFavoriteImportLocalGroup(
                                            option.value
                                        );
                                    }
                                }}
                                className={cn(
                                    'min-h-11 shrink-0 rounded-full border px-3.5 text-sm disabled:opacity-40',
                                    selectedGroup === option.value
                                        ? 'border-primary bg-primary text-primary-foreground'
                                        : 'border-border text-foreground'
                                )}
                            >
                                {option.label}
                            </button>
                        ))
                    ) : (
                        <span className="text-muted-foreground text-xs">
                            {t('favorites.import.no_groups')}
                        </span>
                    )}
                </div>

                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        disabled={rows.length === 0}
                        onClick={clearMobileFavoriteImportRows}
                        className="border-border min-h-11 flex-1 rounded-full border text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        {t('favorites.import.clear_table')}
                    </button>
                    <button
                        type="button"
                        disabled={
                            rows.length === 0 || loading || !selectedGroup
                        }
                        onClick={() => void importMobileFavoriteImportRows()}
                        className="bg-primary text-primary-foreground min-h-11 flex-1 rounded-full text-sm disabled:opacity-50"
                    >
                        {t('favorites.import.import')}
                    </button>
                </div>
            </div>
        </div>
    );
}
