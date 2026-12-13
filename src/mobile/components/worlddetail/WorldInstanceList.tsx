import type { TFunction } from 'i18next';
import { ChevronRightIcon, Loader2Icon, RefreshCwIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import type { MobileWorldInstanceSource } from '../../state/mobileWorldDetailStore';
import { SettingsFailure } from '../settings/SettingsPrimitives';
import {
    instanceCreatorLabel,
    isBlockedInstanceRow,
    mobileAccessTypeLabelKey,
    mobileRegionLabelKey,
    type MobileInstanceRow
} from './worldDetailModel';
import { WorldChip, WorldSectionCard } from './WorldDetailParts';

function occupancyText(row: MobileInstanceRow, t: TFunction<'mobile'>): string {
    if (row.occupants === null) {
        return '';
    }
    return row.capacity
        ? t('worlddetail.instance_occupancy', {
              count: row.occupants,
              capacity: row.capacity
          })
        : t('worlddetail.instance_occupancy_unknown_capacity', {
              count: row.occupants
          });
}

/** 房间行的主标题：显示名称 → 房间名 → 房间 id。 */
function rowTitle(row: MobileInstanceRow, t: TFunction<'mobile'>): string {
    if (row.displayName) {
        return row.displayName;
    }
    if (row.instanceName) {
        return row.instanceName;
    }
    return row.instanceId.split('~')[0] || t('worlddetail.instance_unknown');
}

function rowMeta(row: MobileInstanceRow, t: TFunction<'mobile'>): string {
    const parts: string[] = [];
    const accessKey = mobileAccessTypeLabelKey(row.accessTypeName);
    if (accessKey) {
        parts.push(t(accessKey));
    }
    const regionKey = mobileRegionLabelKey(row.region);
    if (regionKey) {
        parts.push(t(regionKey));
    }
    const creator = instanceCreatorLabel(row);
    if (creator) {
        parts.push(creator);
    }
    return parts.join(' · ');
}

/** 桌面 `WorldInstanceRow` 的手机版：整行可点进房间详情。 */
export function WorldInstanceRow({
    row,
    onOpen
}: {
    row: MobileInstanceRow;
    onOpen: (location: string) => void;
}) {
    const { t } = useTranslation('mobile');
    const meta = rowMeta(row, t);
    const occupancy = occupancyText(row, t);
    const isFull = Boolean(
        row.capacity && row.occupants !== null && row.occupants >= row.capacity
    );

    return (
        <button
            type="button"
            aria-label={t('worlddetail.instance_open')}
            onClick={() => onOpen(row.location)}
            className={cn(
                'mobile-pressable border-border flex min-h-14 w-full items-center gap-3 border-b px-4 py-2.5 text-left last:border-b-0',
                isBlockedInstanceRow(row) && 'opacity-60'
            )}
        >
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="truncate text-sm font-medium">
                        {rowTitle(row, t)}
                    </span>
                    {row.isCurrent ? (
                        <WorldChip tone="primary">
                            {t('worlddetail.instance_current')}
                        </WorldChip>
                    ) : null}
                    {row.isClosed ? (
                        <WorldChip>
                            {t('worlddetail.instance_closed')}
                        </WorldChip>
                    ) : null}
                    {isFull ? (
                        <WorldChip>{t('worlddetail.instance_full')}</WorldChip>
                    ) : null}
                    {row.ageGate ? (
                        <WorldChip>
                            {t('worlddetail.instance_age_gate')}
                        </WorldChip>
                    ) : null}
                </span>
                {meta ? (
                    <span className="text-muted-foreground truncate text-xs">
                        {meta}
                    </span>
                ) : null}
                {row.description ? (
                    <span className="text-muted-foreground truncate text-xs">
                        {row.description}
                    </span>
                ) : null}
            </span>
            {occupancy ? (
                <span className="shrink-0 text-sm tabular-nums">
                    {occupancy}
                </span>
            ) : null}
            <ChevronRightIcon className="text-muted-foreground size-4 shrink-0" />
        </button>
    );
}

/**
 * 该世界的房间列表。
 *
 * 两个来源（桌面只有前者，这里多给一个「活跃房间」入口，对应任务里的
 * `app__vrchat_instances_active_get`）：
 * - 「世界内房间」：世界资料里的 `slimInstances` / `instances`（桌面 `resolveInstanceRows`）；
 * - 「活跃房间」：`app__vrchat_instances_active_get` 按 worldId 过滤。
 *
 * 分页照移动端统一口径：客户端分页 + 「加载更多」，不做无限滚动。
 */
export function WorldInstanceList({
    source,
    onSourceChange,
    rows,
    visibleCount,
    onShowMore,
    onOpenInstance,
    activeStatus,
    activeError,
    onRetryActive,
    onRefreshActive,
    refreshingActive = false
}: {
    source: MobileWorldInstanceSource;
    onSourceChange: (source: MobileWorldInstanceSource) => void;
    rows: readonly MobileInstanceRow[];
    visibleCount: number;
    onShowMore: () => void;
    onOpenInstance: (location: string) => void;
    /** 「活跃房间」来源的加载状态（「世界内房间」直接由世界资料派生）。 */
    activeStatus: 'idle' | 'loading' | 'ready' | 'error' | 'host-unavailable';
    activeError: string | null;
    onRetryActive: () => void;
    onRefreshActive: () => void;
    refreshingActive?: boolean;
}) {
    const { t } = useTranslation('mobile');
    const visibleRows = rows.slice(0, visibleCount);
    const hasMore = rows.length > visibleCount;
    const isActive = source === 'active';

    return (
        <div className="flex flex-col gap-2 px-4 pb-3">
            <WorldSectionCard
                title={t('worlddetail.instances_title')}
                action={
                    isActive ? (
                        <button
                            type="button"
                            aria-label={t('worlddetail.refresh')}
                            disabled={
                                refreshingActive || activeStatus === 'loading'
                            }
                            onClick={onRefreshActive}
                            className="text-muted-foreground flex size-11 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                        >
                            {refreshingActive || activeStatus === 'loading' ? (
                                <Loader2Icon className="size-4 animate-spin" />
                            ) : (
                                <RefreshCwIcon className="size-4" />
                            )}
                        </button>
                    ) : null
                }
            >
                <div className="border-border flex gap-2 border-b px-4 py-2">
                    {(['world', 'active'] as const).map((entry) => (
                        <button
                            key={entry}
                            type="button"
                            aria-pressed={source === entry}
                            onClick={() => onSourceChange(entry)}
                            className={cn(
                                'min-h-11 flex-1 rounded-full border px-3 text-sm',
                                source === entry
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-border text-foreground'
                            )}
                        >
                            {t(
                                entry === 'world'
                                    ? 'worlddetail.instances_source_world'
                                    : 'worlddetail.instances_source_active'
                            )}
                        </button>
                    ))}
                </div>

                {isActive && activeStatus === 'host-unavailable' ? (
                    <p className="text-muted-foreground px-4 py-6 text-center text-sm">
                        {t('worlddetail.host_unavailable')}
                    </p>
                ) : isActive && activeStatus === 'loading' && !rows.length ? (
                    <p className="text-muted-foreground flex items-center justify-center gap-2 px-4 py-6 text-sm">
                        <Loader2Icon className="size-4 animate-spin" />
                        {t('worlddetail.instances_loading')}
                    </p>
                ) : isActive && activeStatus === 'error' && !rows.length ? (
                    <div className="flex flex-col gap-2 px-4 py-4">
                        <SettingsFailure
                            message={t('worlddetail.instances_load_failed')}
                            detail={activeError}
                        />
                        <button
                            type="button"
                            onClick={onRetryActive}
                            className="border-border min-h-11 self-start rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                        >
                            {t('common.retry')}
                        </button>
                    </div>
                ) : !visibleRows.length ? (
                    <div className="flex flex-col items-center gap-1 px-4 py-6 text-center">
                        <p className="text-sm">
                            {t(
                                isActive
                                    ? 'worlddetail.instances_active_empty'
                                    : 'worlddetail.instances_empty'
                            )}
                        </p>
                        {isActive ? null : (
                            <p className="text-muted-foreground text-xs leading-relaxed">
                                {t('worlddetail.instances_empty_hint')}
                            </p>
                        )}
                    </div>
                ) : (
                    <>
                        {isActive && activeStatus === 'error' ? (
                            <div className="border-border border-b px-4 py-2">
                                <SettingsFailure
                                    message={t(
                                        'worlddetail.instances_load_failed'
                                    )}
                                    detail={activeError}
                                />
                            </div>
                        ) : null}
                        {visibleRows.map((row) => (
                            <WorldInstanceRow
                                key={row.key}
                                row={row}
                                onOpen={onOpenInstance}
                            />
                        ))}
                    </>
                )}
            </WorldSectionCard>

            {rows.length ? (
                <div className="flex items-center justify-between gap-2 px-1">
                    <span className="text-muted-foreground text-xs">
                        {t('worlddetail.instances_count', {
                            count: rows.length
                        })}
                    </span>
                    {hasMore ? (
                        <button
                            type="button"
                            onClick={onShowMore}
                            className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                        >
                            {t('worlddetail.instances_show_more')}
                        </button>
                    ) : (
                        <span className="text-muted-foreground text-xs">
                            {t('worlddetail.instances_all_loaded')}
                        </span>
                    )}
                </div>
            ) : null}
        </div>
    );
}
