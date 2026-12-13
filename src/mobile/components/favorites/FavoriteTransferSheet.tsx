import { useTranslation } from 'react-i18next';

import { BottomSheet } from '../feed/BottomSheet';
import {
    isMobileFavoriteMoveTargetOverCapacity,
    type MobileFavoriteGroupView
} from './favoritesModel';

/**
 * 「移动 / 复制到」目标分组面板（单条与批量共用）。
 *
 * 桌面是下拉子菜单（远端 / 本地分两段，满容量的目标禁用）；手机端落到这块底部面板，
 * 口径逐条照桌面：满容量的目标禁用、超出容量的目标不选。
 */
export function FavoriteTransferSheet({
    open,
    mode,
    targets,
    selectedCount,
    busy = false,
    onSelect,
    onClose
}: {
    open: boolean;
    mode: 'move' | 'copy';
    targets: readonly MobileFavoriteGroupView[];
    selectedCount: number;
    busy?: boolean;
    onSelect: (target: MobileFavoriteGroupView) => void;
    onClose: () => void;
}) {
    const { t } = useTranslation('mobile');
    const remoteTargets = targets.filter(
        (target) => target.source === 'remote'
    );
    const localTargets = targets.filter((target) => target.source === 'local');

    const renderSection = (
        title: string,
        items: readonly MobileFavoriteGroupView[]
    ) => {
        if (!items.length) {
            return null;
        }
        return (
            <section className="flex flex-col">
                <h3 className="text-muted-foreground px-2 pb-1 text-xs font-medium">
                    {title}
                </h3>
                <div className="border-border bg-card overflow-hidden rounded-xl border">
                    {items.map((target) => {
                        const overCapacity =
                            isMobileFavoriteMoveTargetOverCapacity(
                                target,
                                selectedCount
                            );
                        const count = Number(target.count ?? 0);
                        const capacity = Number(target.capacity ?? 0);
                        return (
                            <button
                                key={`${target.source}:${target.key}`}
                                type="button"
                                disabled={busy || overCapacity}
                                onClick={() => onSelect(target)}
                                className="border-border flex min-h-13 w-full items-center justify-between gap-3 border-b px-4 py-2 text-left last:border-b-0 active:bg-[var(--state-pressed-surface)] disabled:opacity-40"
                            >
                                <span className="min-w-0 truncate text-sm">
                                    {target.label}
                                </span>
                                <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                                    {capacity > 0
                                        ? `${count}/${capacity}`
                                        : `${count}`}
                                </span>
                            </button>
                        );
                    })}
                </div>
            </section>
        );
    };

    return (
        <BottomSheet
            open={open}
            title={t(
                mode === 'copy'
                    ? 'favorites.transfer.title_copy'
                    : 'favorites.transfer.title_move'
            )}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-4 px-2 pb-2">
                {targets.length ? (
                    <>
                        {renderSection(
                            t('favorites.group.remote_section'),
                            remoteTargets
                        )}
                        {renderSection(
                            t('favorites.group.local_section'),
                            localTargets
                        )}
                    </>
                ) : (
                    <p className="text-muted-foreground px-2 py-6 text-center text-sm">
                        {t('favorites.transfer.empty')}
                    </p>
                )}
            </div>
        </BottomSheet>
    );
}
