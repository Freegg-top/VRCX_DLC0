import {
    ArrowDownToLineIcon,
    ArrowUpToLineIcon,
    ExternalLinkIcon,
    MoveRightIcon,
    Trash2Icon
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { BottomSheet } from '../feed/BottomSheet';
import type { MobileFavoriteItem } from './favoritesModel';

/**
 * 条目动作面板（跳详情 / 移到别的分组 / 移出 / 自定义顺序置顶置底）。
 *
 * 桌面的条目菜单还带「启动实例 / 邀请 / Boop / 换模型」等一票社交动作；手机端这一波
 * 只保留收藏本身的动作（跳详情、移到别的分组、移出、顺序），社交动作留给各自页面。
 * 模型没有详情页，所以只展示信息，不给跳转按钮。
 */
function ActionRow({
    icon,
    label,
    destructive = false,
    disabled = false,
    onClick
}: {
    icon: ReactNode;
    label: string;
    destructive?: boolean;
    disabled?: boolean;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            disabled={disabled}
            onClick={onClick}
            className={`border-border flex min-h-13 w-full items-center gap-3 border-b px-4 py-2 text-left last:border-b-0 active:bg-[var(--state-pressed-surface)] disabled:opacity-40 ${
                destructive ? 'text-destructive' : ''
            }`}
        >
            {icon}
            <span className="min-w-0 truncate text-sm">{label}</span>
        </button>
    );
}

export function FavoriteItemActionSheet({
    open,
    item,
    canOpenDetail,
    canMove,
    canReorder,
    busy = false,
    onClose,
    onOpenDetail,
    onMove,
    onRemove,
    onMoveToEdge
}: {
    open: boolean;
    item: MobileFavoriteItem | null;
    /** 世界 / 好友有详情页；模型没有（只展示信息）。 */
    canOpenDetail: boolean;
    canMove: boolean;
    /** 本地分组 + 自定义排序时才有顺序动作。 */
    canReorder: boolean;
    busy?: boolean;
    onClose: () => void;
    onOpenDetail: (item: MobileFavoriteItem) => void;
    onMove: (item: MobileFavoriteItem) => void;
    onRemove: (item: MobileFavoriteItem) => void;
    onMoveToEdge: (item: MobileFavoriteItem, edge: 'top' | 'bottom') => void;
}) {
    const { t } = useTranslation('mobile');
    if (!item) {
        return null;
    }
    const title = item.title?.trim() || item.id;
    const isHistory = item.source === 'history';

    return (
        <BottomSheet
            open={open}
            title={title}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-3 px-2 pb-2">
                {item.subtitle ? (
                    <p className="text-muted-foreground px-2 text-xs leading-relaxed">
                        {item.subtitle}
                    </p>
                ) : null}
                {item.description ? (
                    <p className="text-muted-foreground line-clamp-3 px-2 text-xs leading-relaxed">
                        {item.description}
                    </p>
                ) : null}
                <p className="text-muted-foreground px-2 font-mono text-[11px] break-all">
                    {item.id}
                </p>

                <div className="border-border bg-card overflow-hidden rounded-xl border">
                    {canOpenDetail ? (
                        <ActionRow
                            icon={
                                <ExternalLinkIcon className="size-4 shrink-0" />
                            }
                            label={t('favorites.item.open_detail')}
                            onClick={() => onOpenDetail(item)}
                        />
                    ) : null}
                    {!isHistory ? (
                        <>
                            <ActionRow
                                icon={
                                    <MoveRightIcon className="size-4 shrink-0" />
                                }
                                label={t('favorites.item.move')}
                                disabled={busy || !canMove}
                                onClick={() => onMove(item)}
                            />
                            {canReorder ? (
                                <>
                                    <ActionRow
                                        icon={
                                            <ArrowUpToLineIcon className="size-4 shrink-0" />
                                        }
                                        label={t('favorites.item.move_to_top')}
                                        disabled={busy}
                                        onClick={() =>
                                            onMoveToEdge(item, 'top')
                                        }
                                    />
                                    <ActionRow
                                        icon={
                                            <ArrowDownToLineIcon className="size-4 shrink-0" />
                                        }
                                        label={t(
                                            'favorites.item.move_to_bottom'
                                        )}
                                        disabled={busy}
                                        onClick={() =>
                                            onMoveToEdge(item, 'bottom')
                                        }
                                    />
                                </>
                            ) : null}
                            <ActionRow
                                icon={
                                    <Trash2Icon className="size-4 shrink-0" />
                                }
                                label={t('favorites.item.remove')}
                                destructive
                                disabled={busy}
                                onClick={() => onRemove(item)}
                            />
                        </>
                    ) : null}
                </div>
            </div>
        </BottomSheet>
    );
}
