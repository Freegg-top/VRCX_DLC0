// 播放队列面板：从右侧滑入（宽 360px）。
//
// 受控组件：`open` 由外层给；列表、当前曲、清空 / 移除 / 调整顺序都直接走播放核心。
// 拖拽排序用 `@dnd-kit`：每条记录用队列记录 id（`uid`）做 key 和拖拽 id——
// 同一首歌可以在队列里重复出现，位置在排序后也会变，所以这两样都不能当 id。
// 只有拖拽把手能发起拖拽：行内的播放 / 移除按钮不会拖动，键盘可以聚焦把手用空格 + 方向键排序。

import {
    closestCenter,
    DndContext,
    KeyboardSensor,
    PointerSensor,
    useSensor,
    useSensors,
    type DragEndEvent
} from '@dnd-kit/core';
import {
    SortableContext,
    sortableKeyboardCoordinates,
    useSortable,
    verticalListSortingStrategy
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
    GripVerticalIcon,
    ListMusicIcon,
    Trash2Icon,
    XIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import type { NeteaseTrack } from './client/types';
import { NE_ROW_HOVER_CLASS } from './neteaseTheme';
import { useNeteasePlayer, type NeteaseQueueItem } from './player';
import { trackArtistsText, trackTitle } from './player/TrackSummary';

const HEADER_ACTION_CLASS =
    'rounded-(--ne-radius-pill) px-2 py-1 text-xs text-(--ne-text-2) transition-colors hover:bg-(--ne-card-hover) hover:text-(--ne-text) disabled:pointer-events-none disabled:opacity-40';

/** 点「生成播放链接」那一刻的队列：之后队列怎么变都不影响这一次生成。 */
export type QueueGenerateSnapshot = {
    tracks: NeteaseQueueItem[];
    current: NeteaseTrack | null;
};

export type QueuePanelProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** 可选：给当前播放列表（或其中正在播放的那一首）生成 VRChat 播放链接。 */
    onOpenGenerateLink?: (snapshot: QueueGenerateSnapshot) => void;
};

function QueueRow({
    item,
    position,
    current,
    onPlay,
    onRemove
}: {
    item: NeteaseQueueItem;
    position: number;
    current: boolean;
    onPlay: () => void;
    onRemove: () => void;
}) {
    const { t } = useTranslation();
    const {
        attributes,
        listeners,
        setNodeRef,
        setActivatorNodeRef,
        transform,
        transition,
        isDragging
    } = useSortable({ id: item.uid });
    const title = trackTitle(item) || t('view.netease_client.unknown_track');

    return (
        <div
            ref={setNodeRef}
            style={{
                transform: CSS.Translate.toString(transform),
                transition
            }}
            className={cn(
                'group flex h-11 items-center gap-1 rounded-(--ne-radius-control) px-2',
                NE_ROW_HOVER_CLASS,
                isDragging &&
                    'relative z-10 bg-(--ne-sidebar-hover) opacity-70 shadow-lg'
            )}
            data-testid={`netease-queue-row-${position}`}
            data-current={current ? 'true' : 'false'}
        >
            {/* 拖拽把手：监听器只挂在这里，行内其它按钮不会发起拖拽 */}
            <button
                ref={setActivatorNodeRef}
                {...attributes}
                {...listeners}
                type="button"
                className="flex size-6 shrink-0 cursor-grab touch-none items-center justify-center rounded text-(--ne-text-3) opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 active:cursor-grabbing"
                aria-label={`${t('view.netease_client.queue_drag_handle')} ${title}`}
                data-testid={`netease-queue-drag-${position}`}
            >
                <GripVerticalIcon className="size-3.5" />
            </button>
            <button
                type="button"
                className="flex min-w-0 flex-1 flex-col justify-center text-left outline-none"
                aria-current={current ? 'true' : undefined}
                data-testid={`netease-queue-play-${position}`}
                onClick={onPlay}
            >
                <span
                    className={cn(
                        'truncate text-sm',
                        current ? 'text-(--ne-accent-text)' : 'text-(--ne-text)'
                    )}
                >
                    {title}
                </span>
                <span className="truncate text-xs text-(--ne-text-2)">
                    {trackArtistsText(item)}
                </span>
            </button>
            <button
                type="button"
                className="flex size-7 shrink-0 items-center justify-center rounded-full text-(--ne-text-2) opacity-0 transition-opacity group-hover:opacity-100 hover:bg-(--ne-card-hover) hover:text-(--ne-accent-text) focus-visible:opacity-100"
                title={t('view.netease_client.queue_remove')}
                aria-label={`${t('view.netease_client.queue_remove')} ${title}`}
                data-testid={`netease-queue-remove-${position}`}
                onClick={onRemove}
            >
                <Trash2Icon className="size-3.5" />
            </button>
        </div>
    );
}

export function QueuePanel({
    open,
    onOpenChange,
    onOpenGenerateLink
}: QueuePanelProps) {
    const { t } = useTranslation();
    // 只订阅队列、当前下标与当前歌曲：播放位置每秒变好几次，长队列不该跟着重画
    const queue = useNeteasePlayer((state) => state.queue);
    const index = useNeteasePlayer((state) => state.index);
    const current = useNeteasePlayer((state) => state.current);
    const { playTracks, queueRemove, queueClear, queueMove } =
        useNeteasePlayer.getState();
    const sensors = useSensors(
        useSensor(PointerSensor, {
            activationConstraint: {
                distance: 4
            }
        }),
        useSensor(KeyboardSensor, {
            coordinateGetter: sortableKeyboardCoordinates
        })
    );

    if (!open) {
        return null;
    }

    const titleOf = (uid: string) => {
        const item = queue.find((entry) => entry.uid === uid);
        return item
            ? trackTitle(item) || t('view.netease_client.unknown_track')
            : '';
    };
    const handleDragEnd = ({ active, over }: DragEndEvent) => {
        if (over && active.id !== over.id) {
            queueMove(String(active.id), String(over.id));
        }
    };

    return (
        <aside
            className="animate-in slide-in-from-right-4 absolute inset-y-0 right-0 z-30 flex w-[360px] max-w-full flex-col border-l border-(--ne-border) bg-(--ne-content) shadow-[-12px_0_24px_-12px_rgb(0_0_0/0.25)] duration-200 ease-out motion-reduce:animate-none"
            aria-label={t('view.netease_client.queue_title')}
            data-testid="netease-queue-panel"
        >
            <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-(--ne-border) px-4">
                <div className="flex min-w-0 items-baseline gap-2">
                    <h2 className="truncate text-[17px] font-bold text-(--ne-text)">
                        {t('view.netease_client.queue_title')}
                    </h2>
                    <span
                        className="shrink-0 text-xs text-(--ne-text-2) tabular-nums"
                        data-testid="netease-queue-count"
                    >
                        {t('view.netease_client.queue_count', {
                            count: queue.length
                        })}
                    </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    {onOpenGenerateLink ? (
                        <button
                            type="button"
                            className={HEADER_ACTION_CLASS}
                            disabled={queue.length === 0}
                            title={t('view.netease_client.queue_generate_link')}
                            data-testid="netease-queue-generate-link"
                            onClick={() =>
                                onOpenGenerateLink({
                                    // 快照：拷贝一份，之后队列增删 / 排序都不影响这一次生成
                                    tracks: queue.map((item) => ({ ...item })),
                                    current: current ? { ...current } : null
                                })
                            }
                        >
                            {t('view.netease_client.queue_generate_link')}
                        </button>
                    ) : null}
                    <button
                        type="button"
                        className={HEADER_ACTION_CLASS}
                        disabled={queue.length === 0}
                        data-testid="netease-queue-clear"
                        onClick={queueClear}
                    >
                        {t('view.netease_client.queue_clear')}
                    </button>
                    <button
                        type="button"
                        className="flex size-8 items-center justify-center rounded-full text-(--ne-text-2) transition-colors hover:bg-(--ne-card-hover) hover:text-(--ne-text)"
                        aria-label={t('view.netease_client.queue_close')}
                        data-testid="netease-queue-close"
                        onClick={() => onOpenChange(false)}
                    >
                        <XIcon className="size-4" />
                    </button>
                </div>
            </header>

            {queue.length === 0 ? (
                <div
                    className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center"
                    data-testid="netease-queue-empty"
                >
                    <ListMusicIcon className="size-8 text-(--ne-text-3)" />
                    <p className="text-sm text-(--ne-text)">
                        {t('view.netease_client.queue_empty')}
                    </p>
                    <p className="text-xs text-(--ne-text-2)">
                        {t('view.netease_client.queue_empty_hint')}
                    </p>
                </div>
            ) : (
                <DndContext
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    accessibility={{
                        screenReaderInstructions: {
                            draggable: t(
                                'view.netease_client.queue_drag_instructions'
                            )
                        },
                        announcements: {
                            onDragStart: ({ active }) =>
                                t('view.netease_client.queue_drag_start', {
                                    name: titleOf(String(active.id))
                                }),
                            onDragOver: ({ active, over }) =>
                                over
                                    ? t('view.netease_client.queue_drag_over', {
                                          name: titleOf(String(active.id)),
                                          over: titleOf(String(over.id))
                                      })
                                    : undefined,
                            onDragEnd: ({ active }) =>
                                t('view.netease_client.queue_drag_end', {
                                    name: titleOf(String(active.id))
                                }),
                            onDragCancel: ({ active }) =>
                                t('view.netease_client.queue_drag_cancel', {
                                    name: titleOf(String(active.id))
                                })
                        }
                    }}
                    onDragEnd={handleDragEnd}
                >
                    <SortableContext
                        items={queue.map((item) => item.uid)}
                        strategy={verticalListSortingStrategy}
                    >
                        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
                            {queue.map((item, position) => (
                                <QueueRow
                                    key={item.uid}
                                    item={item}
                                    position={position}
                                    current={position === index}
                                    onPlay={() => playTracks(queue, position)}
                                    onRemove={() => queueRemove(position)}
                                />
                            ))}
                        </div>
                    </SortableContext>
                </DndContext>
            )}
        </aside>
    );
}
