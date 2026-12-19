// 放映厅底部的「待播清单」：点播、播放、移除、调整顺序。
//
// 顺序调整用 `@dnd-kit`：每条记录用清单记录 id（`uid`）做 key 和拖拽 id——
// 同一个视频可以在清单里出现多次，位置在排序后也会变，所以这两样都不能当 id。
// 只有封面（拖拽把手）能发起拖拽：条目上的播放 / 移除 / 左移 / 右移按钮不会拖动；
// 键盘可以聚焦封面用空格 + 方向键排序。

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
    horizontalListSortingStrategy,
    SortableContext,
    sortableKeyboardCoordinates,
    useSortable
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
    ChevronLeftIcon,
    ChevronRightIcon,
    ListVideoIcon,
    LockIcon,
    PlayIcon,
    PlusIcon,
    XIcon
} from 'lucide-react';
import { useEffect, useState, type JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { formatDuration } from '@/features/mini-bili/miniBiliModel';
import type { WatchItem } from '@/features/party/channel/channelProtocol';
import { cn } from '@/lib/utils';

import { CINEMA_OUTLINE_BUTTON_CLASS } from './cinemaTheme';

const CLEAR_CONFIRM_MS = 3000;

const QUEUE_ACTION_CLASS =
    'flex size-5 shrink-0 items-center justify-center rounded-[4px] text-[#a6a6a6] transition-colors outline-none hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/40 disabled:pointer-events-none disabled:opacity-40';

export type CinemaQueueBarProps = {
    items: WatchItem[];
    currentUid: string | null;
    /** 「仅房主可控制」打开且我不是房主：所有操作按钮禁用。 */
    locked: boolean;
    isHost: boolean;
    /** 「X 点播」的显示名；找不到人时回退到 user_id。 */
    nameOf: (userId: string) => string;
    onAdd: () => void;
    onPlay: (uid: string) => void;
    onRemove: (uid: string) => void;
    onMove: (uid: string, overUid: string) => void;
    onClear: () => void;
};

function CinemaQueueItem({
    item,
    index,
    count,
    current,
    next,
    locked,
    addedByText,
    onPlay,
    onRemove,
    onMoveLeft,
    onMoveRight
}: {
    item: WatchItem;
    index: number;
    count: number;
    current: boolean;
    next: boolean;
    locked: boolean;
    addedByText: string;
    onPlay: () => void;
    onRemove: () => void;
    onMoveLeft: () => void;
    onMoveRight: () => void;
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
    } = useSortable({ id: item.uid, disabled: locked });
    const canMoveLeft = index > 0 && !locked;
    const canMoveRight = index < count - 1 && !locked;

    return (
        <div
            ref={setNodeRef}
            style={{
                transform: CSS.Translate.toString(transform),
                transition
            }}
            className={cn(
                'group relative flex w-[200px] shrink-0 items-center gap-2',
                isDragging && 'z-10 opacity-70'
            )}
            data-testid={`cinema-queue-item-${index}`}
            data-uid={item.uid}
            data-current={current ? 'true' : 'false'}
        >
            {/* 拖拽把手：监听器只挂在这里，条目上的其它按钮不会发起拖拽 */}
            <button
                ref={setActivatorNodeRef}
                {...attributes}
                {...listeners}
                type="button"
                disabled={locked}
                aria-label={`${t('view.channel.cinema.queue_drag_handle')} ${item.title}`}
                title={t('view.channel.cinema.queue_drag_handle')}
                className="relative h-10 w-16 shrink-0 cursor-grab overflow-hidden rounded-[4px] bg-white/6 outline-none focus-visible:ring-2 focus-visible:ring-white/50 active:cursor-grabbing disabled:cursor-default"
                data-testid={`cinema-queue-drag-${index}`}
            >
                {item.cover ? (
                    <img
                        src={item.cover}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="size-full object-cover"
                        draggable={false}
                    />
                ) : null}
                {current ? (
                    <span className="pointer-events-none absolute inset-0 ring-1 ring-(--cinema-pink) ring-inset" />
                ) : null}
            </button>
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 text-xs leading-[1.4] whitespace-nowrap">
                    {current || next ? (
                        <PlayIcon
                            className={cn(
                                'size-[11px] shrink-0',
                                current
                                    ? 'text-(--cinema-pink)'
                                    : 'text-(--cinema-text-3)'
                            )}
                        />
                    ) : null}
                    <span
                        className={cn(
                            'truncate',
                            current
                                ? 'text-(--cinema-pink)'
                                : 'text-(--cinema-text)'
                        )}
                    >
                        {item.title}
                    </span>
                </div>
                <div className="truncate text-[11px] leading-[1.4] whitespace-nowrap text-(--cinema-text-3)">
                    {addedByText}
                </div>
            </div>
            <div className="absolute inset-y-0 right-0 flex items-center gap-0.5 rounded-[4px] bg-gradient-to-l from-(--cinema-bar) via-(--cinema-bar) to-transparent pl-4 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                <button
                    type="button"
                    className={QUEUE_ACTION_CLASS}
                    disabled={!canMoveLeft}
                    aria-label={t('view.channel.cinema.queue_move_left')}
                    title={t('view.channel.cinema.queue_move_left')}
                    data-testid={`cinema-queue-left-${index}`}
                    onClick={onMoveLeft}
                >
                    <ChevronLeftIcon className="size-3.5" />
                </button>
                <button
                    type="button"
                    className={QUEUE_ACTION_CLASS}
                    disabled={!canMoveRight}
                    aria-label={t('view.channel.cinema.queue_move_right')}
                    title={t('view.channel.cinema.queue_move_right')}
                    data-testid={`cinema-queue-right-${index}`}
                    onClick={onMoveRight}
                >
                    <ChevronRightIcon className="size-3.5" />
                </button>
                <button
                    type="button"
                    className={QUEUE_ACTION_CLASS}
                    disabled={locked}
                    aria-label={t('view.channel.cinema.queue_play')}
                    title={t('view.channel.cinema.queue_play')}
                    data-testid={`cinema-queue-play-${index}`}
                    onClick={onPlay}
                >
                    <PlayIcon className="size-3.5" />
                </button>
                <button
                    type="button"
                    className={QUEUE_ACTION_CLASS}
                    disabled={locked}
                    aria-label={t('view.channel.cinema.queue_remove')}
                    title={t('view.channel.cinema.queue_remove')}
                    data-testid={`cinema-queue-remove-${index}`}
                    onClick={onRemove}
                >
                    <XIcon className="size-3.5" />
                </button>
            </div>
        </div>
    );
}

export function CinemaQueueBar({
    items,
    currentUid,
    locked,
    isHost,
    nameOf,
    onAdd,
    onPlay,
    onRemove,
    onMove,
    onClear
}: CinemaQueueBarProps): JSX.Element {
    const { t } = useTranslation();
    const [clearArmed, setClearArmed] = useState(false);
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

    // 「清空」要点两次：第一次只是确认，3 秒内没再点就作废。
    useEffect(() => {
        if (!clearArmed) {
            return;
        }
        const timer = window.setTimeout(() => {
            setClearArmed(false);
        }, CLEAR_CONFIRM_MS);
        return () => {
            window.clearTimeout(timer);
        };
    }, [clearArmed]);

    const titleOf = (uid: string) =>
        items.find((item) => item.uid === uid)?.title ?? '';

    const handleDragEnd = ({ active, over }: DragEndEvent) => {
        if (over && active.id !== over.id) {
            onMove(String(active.id), String(over.id));
        }
    };

    const handleClear = () => {
        if (!clearArmed) {
            setClearArmed(true);
            return;
        }
        setClearArmed(false);
        onClear();
    };

    const currentIndex = items.findIndex((item) => item.uid === currentUid);

    return (
        <div
            className="flex h-16 shrink-0 items-center gap-3 border-t border-(--cinema-line) bg-(--cinema-bar) px-3"
            data-testid="cinema-queue-bar"
        >
            <div className="flex shrink-0 items-center gap-1.5 border-r border-(--cinema-line-soft) pr-3 text-xs whitespace-nowrap text-[#e0e0e0]">
                <ListVideoIcon className="size-[15px]" />
                <span>{t('view.channel.cinema.queue_title')}</span>
                <span
                    className="text-(--cinema-text-3)"
                    data-testid="cinema-queue-count"
                >
                    {items.length}
                </span>
                {locked ? (
                    <LockIcon
                        className="size-3 text-(--cinema-amber)"
                        aria-label={t('view.channel.cinema.queue_locked')}
                        data-testid="cinema-queue-lock"
                    />
                ) : null}
            </div>

            <div className="relative flex min-w-0 flex-1 items-center">
                <DndContext
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    accessibility={{
                        screenReaderInstructions: {
                            draggable: t(
                                'view.channel.cinema.queue_drag_instructions'
                            )
                        },
                        announcements: {
                            onDragStart: ({ active }) =>
                                t('view.channel.cinema.queue_drag_start', {
                                    name: titleOf(String(active.id))
                                }),
                            onDragOver: ({ active, over }) =>
                                over
                                    ? t('view.channel.cinema.queue_drag_over', {
                                          name: titleOf(String(active.id)),
                                          over: titleOf(String(over.id))
                                      })
                                    : undefined,
                            onDragEnd: ({ active }) =>
                                t('view.channel.cinema.queue_drag_end', {
                                    name: titleOf(String(active.id))
                                }),
                            onDragCancel: ({ active }) =>
                                t('view.channel.cinema.queue_drag_cancel', {
                                    name: titleOf(String(active.id))
                                })
                        }
                    }}
                    onDragEnd={handleDragEnd}
                >
                    <SortableContext
                        items={items.map((item) => item.uid)}
                        strategy={horizontalListSortingStrategy}
                    >
                        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-2 overflow-x-auto overflow-y-hidden">
                            <button
                                type="button"
                                className="flex h-10 w-[92px] shrink-0 items-center justify-center gap-1 rounded-[6px] border border-dashed border-white/20 text-xs text-(--cinema-text-2) transition-colors outline-none hover:border-white/35 hover:text-white focus-visible:ring-2 focus-visible:ring-white/40 disabled:pointer-events-none disabled:opacity-40"
                                disabled={locked}
                                data-testid="cinema-queue-add"
                                onClick={onAdd}
                            >
                                <PlusIcon className="size-3.5" />
                                {t('view.channel.cinema.queue_add')}
                            </button>
                            {items.map((item, index) => {
                                const duration = formatDuration(
                                    item.durationMs / 1000
                                );
                                return (
                                    <CinemaQueueItem
                                        key={item.uid}
                                        item={item}
                                        index={index}
                                        count={items.length}
                                        current={index === currentIndex}
                                        next={
                                            currentIndex >= 0 &&
                                            index === currentIndex + 1
                                        }
                                        locked={locked}
                                        addedByText={
                                            duration
                                                ? t(
                                                      'view.channel.cinema.queue_added_by',
                                                      {
                                                          name: nameOf(
                                                              item.addedBy
                                                          ),
                                                          duration
                                                      }
                                                  )
                                                : t(
                                                      'view.channel.cinema.queue_added_by_name',
                                                      {
                                                          name: nameOf(
                                                              item.addedBy
                                                          )
                                                      }
                                                  )
                                        }
                                        onPlay={() => onPlay(item.uid)}
                                        onRemove={() => onRemove(item.uid)}
                                        onMoveLeft={() => {
                                            const over = items[index - 1];
                                            if (over) {
                                                onMove(item.uid, over.uid);
                                            }
                                        }}
                                        onMoveRight={() => {
                                            const over = items[index + 1];
                                            if (over) {
                                                onMove(item.uid, over.uid);
                                            }
                                        }}
                                    />
                                );
                            })}
                        </div>
                    </SortableContext>
                </DndContext>
                <div className="pointer-events-none absolute inset-y-0 right-0 w-9 bg-gradient-to-l from-(--cinema-bar) to-transparent" />
            </div>

            {isHost ? (
                <button
                    type="button"
                    className={cn(
                        CINEMA_OUTLINE_BUTTON_CLASS,
                        clearArmed &&
                            'border-(--cinema-pink) text-(--cinema-pink)'
                    )}
                    disabled={locked || items.length === 0}
                    data-testid="cinema-queue-clear"
                    onClick={handleClear}
                >
                    {clearArmed
                        ? t('view.channel.cinema.queue_clear_confirm')
                        : t('view.channel.cinema.queue_clear')}
                </button>
            ) : null}
        </div>
    );
}
