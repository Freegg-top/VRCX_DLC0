// 消息分区：回复我的 / 收到的赞 / @我的 / 系统通知四个页签 + 私信入口。
//
// 只读：页签里只展示消息，不提供回复、已读、删除任何入口；
// 私信不在软件内展示，「私信」按钮只是在浏览器里打开 B 站的私信页。

import {
    BellIcon,
    MessageCircleIcon,
    PlayIcon,
    TriangleAlertIcon,
    UserIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { openExternalLink } from '@/services/entityMediaService';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    BiliSegmentBadge,
    BiliTabs,
    BiliTabsList,
    BiliTabsPanel,
    BiliTabsTab
} from './BiliSegmented';
import { BILI_CARD_CLASS } from './biliTheme';
import { ListFooter } from './ListFooter';
import {
    BILI_WHISPER_URL,
    formatDateTime,
    isBiliMessageCategory,
    MINI_BILI_MESSAGE_CATEGORIES,
    MINI_BILI_MESSAGE_TAB_LABEL_KEYS,
    normalizeImageUrl,
    type BiliMessageCategory
} from './miniBiliModel';
import type { BiliMessageItem } from './miniBiliRepository';
import type { MiniBiliListState, MiniBiliMessagesState } from './useMiniBili';

function MessageRow({
    item,
    onOpenVideo
}: {
    item: BiliMessageItem;
    onOpenVideo: (bvid: string) => void;
}) {
    const { t, i18n } = useTranslation();
    const time = formatDateTime(item.timestamp, i18n.language);
    const avatar = normalizeImageUrl(item.actor?.avatar);
    const actorName = item.actor?.name || t('view.mini_bili.unknown_user');
    const target = item.target;

    return (
        <li
            className={cn(
                'flex min-w-0 items-start gap-3 p-3',
                BILI_CARD_CLASS
            )}
            data-testid="mini-bili-message-item"
        >
            <Avatar className="size-9 shrink-0">
                {avatar ? (
                    <AvatarImage
                        src={avatar}
                        alt={actorName}
                        referrerPolicy="no-referrer"
                    />
                ) : null}
                <AvatarFallback>
                    {item.actor ? (
                        <UserIcon className="size-4" />
                    ) : (
                        <BellIcon className="size-4" />
                    )}
                </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-sm font-medium">
                        {actorName}
                    </span>
                    {time ? (
                        <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                            {time}
                        </span>
                    ) : null}
                    {item.count !== null && item.count > 0 ? (
                        <span
                            className="ml-auto shrink-0 rounded-full bg-(--bili-accent-20) px-2 text-[11px] leading-4 text-(--bili-accent) tabular-nums"
                            data-testid="mini-bili-message-count"
                        >
                            {t('view.mini_bili.message_count_badge', {
                                count: item.count
                            })}
                        </span>
                    ) : null}
                </div>

                {item.text ? (
                    <p className="text-sm leading-5 break-words whitespace-pre-line">
                        {item.text}
                    </p>
                ) : null}

                {target?.title ? (
                    target.bvid ? (
                        <button
                            type="button"
                            className="focus-visible:ring-ring flex min-w-0 items-center gap-1.5 rounded-xs text-left text-xs outline-none hover:text-(--bili-accent) focus-visible:ring-2"
                            data-testid="mini-bili-message-target"
                            onClick={() => {
                                if (target.bvid) {
                                    onOpenVideo(target.bvid);
                                }
                            }}
                        >
                            <PlayIcon className="size-3.5 shrink-0" />
                            <span className="line-clamp-1 min-w-0 break-words">
                                {target.title}
                            </span>
                        </button>
                    ) : (
                        <span className="text-muted-foreground line-clamp-1 min-w-0 text-xs break-words">
                            {target.title}
                        </span>
                    )
                ) : null}
            </div>
        </li>
    );
}

function MessageList({
    category,
    list,
    onLoadMore,
    onReload,
    onOpenVideo
}: {
    category: BiliMessageCategory;
    list: MiniBiliListState<BiliMessageItem>;
    onLoadMore: () => void;
    onReload: () => void;
    onOpenVideo: (bvid: string) => void;
}) {
    const { t } = useTranslation();

    return (
        <div className="flex min-w-0 flex-col gap-2">
            {list.loading && !list.items.length ? (
                <p
                    className="text-muted-foreground flex items-center gap-2 text-xs"
                    data-testid="mini-bili-messages-loading"
                >
                    <Spinner className="size-3.5" />
                    {t('view.mini_bili.loading')}
                </p>
            ) : null}

            {!list.loading && !list.items.length && list.error === null ? (
                <p
                    className="text-muted-foreground text-xs"
                    data-testid="mini-bili-messages-empty"
                >
                    {t('view.mini_bili.empty_message')}
                </p>
            ) : null}

            {list.error !== null && !list.items.length ? (
                <div
                    className="flex min-w-0 flex-wrap items-center gap-2"
                    data-testid="mini-bili-messages-list-error"
                >
                    <p className="text-destructive flex min-w-0 items-start gap-1.5 text-xs break-words">
                        <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                        <span className="min-w-0">
                            {list.error || t('view.freegg_music.error_generic')}
                        </span>
                    </p>
                    <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        data-testid="mini-bili-messages-retry"
                        onClick={onReload}
                    >
                        {t('view.freegg_music.retry')}
                    </Button>
                </div>
            ) : null}

            {list.items.length ? (
                <ul
                    className="flex min-w-0 flex-col gap-2"
                    data-testid="mini-bili-message-items"
                >
                    {list.items.map((item, index) => (
                        <MessageRow
                            key={
                                item.id || `${item.timestamp ?? index}-${index}`
                            }
                            item={item}
                            onOpenVideo={onOpenVideo}
                        />
                    ))}
                </ul>
            ) : null}

            {list.items.length ? (
                <ListFooter
                    loading={list.loading}
                    loadingMore={list.loadingMore}
                    error={list.error}
                    hasMore={list.hasMore}
                    itemCount={list.items.length}
                    onLoadMore={onLoadMore}
                    testId={`mini-bili-messages-sentinel-${category}`}
                />
            ) : null}
        </div>
    );
}

export function MessagePanel({
    state,
    onSelectCategory,
    onLoadMore,
    onReload,
    onOpenVideo
}: {
    state: MiniBiliMessagesState;
    onSelectCategory: (category: BiliMessageCategory) => void;
    onLoadMore: () => void;
    onReload: () => void;
    onOpenVideo: (bvid: string) => void;
}) {
    const { t } = useTranslation();
    const unread = state.unread;

    return (
        <div
            className="flex min-w-0 flex-col gap-3"
            data-testid="mini-bili-messages"
        >
            <BiliTabs
                className="min-w-0"
                value={state.category}
                onValueChange={(value) => {
                    if (isBiliMessageCategory(value)) {
                        onSelectCategory(value);
                    }
                }}
            >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <BiliTabsList
                        aria-label={t('view.mini_bili.message_tabs_label')}
                    >
                        {MINI_BILI_MESSAGE_CATEGORIES.map((category) => (
                            <BiliTabsTab
                                key={category}
                                value={category}
                                data-testid={`mini-bili-message-tab-${category}`}
                            >
                                {t(MINI_BILI_MESSAGE_TAB_LABEL_KEYS[category])}
                                <BiliSegmentBadge
                                    count={unread ? unread[category] : 0}
                                />
                            </BiliTabsTab>
                        ))}
                    </BiliTabsList>

                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="ml-auto rounded-(--bili-radius-control)"
                        title={t('view.mini_bili.message_whisper_hint')}
                        data-testid="mini-bili-message-whisper"
                        onClick={() => {
                            void openExternalLink(BILI_WHISPER_URL);
                        }}
                    >
                        <MessageCircleIcon data-icon="inline-start" />
                        {t('view.mini_bili.unread_message')}
                        <BiliSegmentBadge count={unread ? unread.message : 0} />
                    </Button>
                </div>

                {state.error !== null ? (
                    <div
                        className="flex min-w-0 flex-wrap items-center gap-2"
                        data-testid="mini-bili-messages-error"
                    >
                        <p className="text-destructive flex min-w-0 items-start gap-1.5 text-xs break-words">
                            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                            <span className="min-w-0">
                                {state.error ||
                                    t('view.freegg_music.error_generic')}
                            </span>
                        </p>
                        <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            data-testid="mini-bili-messages-summary-retry"
                            onClick={onReload}
                        >
                            {t('view.freegg_music.retry')}
                        </Button>
                    </div>
                ) : null}

                {MINI_BILI_MESSAGE_CATEGORIES.map((category) => (
                    <BiliTabsPanel key={category} value={category}>
                        <MessageList
                            category={category}
                            list={state.lists[category]}
                            onLoadMore={onLoadMore}
                            onReload={onReload}
                            onOpenVideo={onOpenVideo}
                        />
                    </BiliTabsPanel>
                ))}
            </BiliTabs>
        </div>
    );
}
