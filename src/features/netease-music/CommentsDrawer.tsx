// 评论抽屉（只读）：显示「指定歌曲」的评论；没指定时跟随当前播放的歌曲。
//
// 热门评论在前，最新评论在后；滚到底部加载下一页。
// 只读：没有输入框，不能发评论，不能点赞（点赞数只是一个数字）。
// 版式：`absolute inset-y-0 right-0`，请放在内容区容器里（内容区需要 `relative`）。

import {
    MessageSquareTextIcon,
    MusicIcon,
    ThumbsUpIcon,
    TriangleAlertIcon,
    UserIcon,
    XIcon
} from 'lucide-react';
import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type UIEvent as ReactUIEvent
} from 'react';
import { useTranslation } from 'react-i18next';

import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Skeleton } from '@/ui/shadcn/skeleton';
import { Spinner } from '@/ui/shadcn/spinner';

import { fetchComments } from './client/neteaseClient';
import type { Comment, NeteaseTrack } from './client/types';
import { formatPlayCount } from './neteaseTheme';
import { useNeteasePlayer } from './player';
import { trackArtistsText, trackTitle } from './player/TrackSummary';

const COMMENT_PAGE_SIZE = 20;
/** 滚到离底部这么近时加载下一页。 */
const LOAD_MORE_THRESHOLD_PX = 120;

type CommentsState = {
    songId: number;
    hot: Comment[];
    comments: Comment[];
    total: number;
    more: boolean;
    page: number;
    loading: boolean;
    loadingMore: boolean;
    error: boolean;
    loaded: boolean;
};

function emptyComments(songId: number): CommentsState {
    return {
        songId,
        hot: [],
        comments: [],
        total: 0,
        more: false,
        page: 1,
        loading: false,
        loadingMore: false,
        error: false,
        loaded: false
    };
}

function formatCommentTime(time: number, language: string): string {
    if (!Number.isFinite(time) || time <= 0) {
        return '';
    }
    const date = new Date(time);
    if (Number.isNaN(date.getTime())) {
        return '';
    }
    try {
        return new Intl.DateTimeFormat(language, {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
        }).format(date);
    } catch {
        return date.toISOString().slice(0, 16).replace('T', ' ');
    }
}

function CommentItem({
    comment,
    language
}: {
    comment: Comment;
    language: string;
}) {
    const { t } = useTranslation();
    const time = formatCommentTime(comment.time, language);

    return (
        <article
            className="flex min-w-0 items-start gap-2.5 px-4 py-3"
            data-testid={`netease-comment-${comment.id}`}
        >
            <Avatar className="size-8 shrink-0">
                {comment.user.avatar ? (
                    <AvatarImage
                        src={comment.user.avatar}
                        alt=""
                        referrerPolicy="no-referrer"
                    />
                ) : null}
                <AvatarFallback>
                    <UserIcon className="size-4" />
                </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-xs font-medium text-(--ne-text)">
                        {comment.user.nickname ||
                            t('view.netease_client.comments_anonymous')}
                    </span>
                    {time ? (
                        <span className="shrink-0 text-[11px] text-(--ne-text-3) tabular-nums">
                            {time}
                        </span>
                    ) : null}
                </div>
                {comment.content ? (
                    <p className="text-sm leading-relaxed break-words whitespace-pre-line text-(--ne-text)">
                        {comment.content}
                    </p>
                ) : null}
                {/* 点赞数只显示：不是按钮，点不了 */}
                <span
                    className="flex items-center gap-1 text-[11px] text-(--ne-text-2) tabular-nums"
                    aria-label={t('view.netease_client.comments_likes')}
                >
                    <ThumbsUpIcon className="size-3" />
                    {formatPlayCount(comment.likedCount)}
                </span>
            </div>
        </article>
    );
}

function CommentsSkeleton() {
    return (
        <div
            className="flex flex-col gap-4 px-4 py-4"
            aria-busy="true"
            data-testid="netease-comments-loading"
        >
            {[0, 1, 2, 3].map((index) => (
                <div key={index} className="flex items-start gap-2.5">
                    <Skeleton className="size-8 shrink-0 rounded-full" />
                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                        <Skeleton className="h-3 w-24 rounded-full" />
                        <Skeleton className="h-3 w-full rounded-full" />
                        <Skeleton className="h-3 w-2/3 rounded-full" />
                    </div>
                </div>
            ))}
        </div>
    );
}

function SectionTitle({ children }: { children: string }) {
    return (
        <h3 className="px-4 pt-3 pb-1 text-xs font-bold text-(--ne-text-2)">
            {children}
        </h3>
    );
}

export type CommentsDrawerProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /**
     * 要看评论的歌。歌曲行上的「查看评论」传这一首（只读评论，不切歌）；
     * 不给 / 给 null 时跟随当前正在播放的歌（播放条上的评论按钮）。
     */
    track?: NeteaseTrack | null;
};

export function CommentsDrawer({
    open,
    onOpenChange,
    track
}: CommentsDrawerProps) {
    const { t, i18n } = useTranslation();
    const current = useNeteasePlayer((state) => state.current);
    const target = track ?? current;
    const songId = target?.id ?? 0;
    const [state, setState] = useState<CommentsState>(() =>
        emptyComments(songId)
    );
    // 换歌 / 关抽屉时作废在途的请求。
    // 接口层（`commands.neteaseSongComments`）和程序侧命令都不支持取消请求，
    // 所以这里只是「作废结果」：旧请求照样会跑完，回来时令牌对不上就丢掉，
    // 不会盖掉新目标的评论，也不会把旧歌的评论挂到新歌名下。
    const requestRef = useRef(0);

    const load = useCallback(async (id: number, page: number) => {
        const token = (requestRef.current += 1);
        setState((previous) => ({
            ...previous,
            songId: id,
            loading: page === 1,
            loadingMore: page > 1,
            error: false
        }));
        try {
            const result = await fetchComments(id, page, COMMENT_PAGE_SIZE);
            if (token !== requestRef.current) {
                return;
            }
            setState((previous) => ({
                songId: id,
                hot: page === 1 ? result.hot : previous.hot,
                comments:
                    page === 1
                        ? result.comments
                        : [...previous.comments, ...result.comments],
                total: result.total,
                more: result.more,
                page,
                loading: false,
                loadingMore: false,
                error: false,
                loaded: true
            }));
        } catch {
            if (token !== requestRef.current) {
                return;
            }
            setState((previous) => ({
                ...previous,
                loading: false,
                loadingMore: false,
                error: true
            }));
        }
    }, []);

    useEffect(() => {
        if (!open || !songId) {
            requestRef.current += 1;
            return;
        }
        setState(emptyComments(songId));
        void load(songId, 1);
    }, [open, songId, load]);

    if (!open) {
        return null;
    }

    const title = trackTitle(target) || t('view.netease_client.unknown_track');
    const artists = trackArtistsText(target);
    const isEmpty =
        state.loaded &&
        !state.error &&
        state.hot.length === 0 &&
        state.comments.length === 0;

    const handleScroll = (event: ReactUIEvent<HTMLDivElement>) => {
        const element = event.currentTarget;
        if (
            !songId ||
            !state.more ||
            state.loading ||
            state.loadingMore ||
            state.error
        ) {
            return;
        }
        // 没有溢出时没有「滚到底」这回事（内容不够长时靠下面的按钮加载）
        if (element.scrollHeight <= element.clientHeight) {
            return;
        }
        const remaining =
            element.scrollHeight - element.scrollTop - element.clientHeight;
        if (remaining <= LOAD_MORE_THRESHOLD_PX) {
            void load(songId, state.page + 1);
        }
    };

    return (
        <aside
            className="animate-in slide-in-from-right-4 absolute inset-y-0 right-0 z-30 flex w-[400px] max-w-full flex-col border-l border-(--ne-border) bg-(--ne-content) shadow-[-12px_0_24px_-12px_rgb(0_0_0/0.25)] duration-200 ease-out motion-reduce:animate-none"
            aria-label={t('view.netease_client.comments_title')}
            data-testid="netease-comments-drawer"
        >
            <header className="flex shrink-0 items-start justify-between gap-2 border-b border-(--ne-border) px-4 py-3">
                <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex min-w-0 items-baseline gap-2">
                        <h2 className="shrink-0 text-[17px] font-bold text-(--ne-text)">
                            {t('view.netease_client.comments_title')}
                        </h2>
                        {songId && state.total > 0 ? (
                            <span
                                className="truncate text-xs text-(--ne-text-2) tabular-nums"
                                data-testid="netease-comments-total"
                            >
                                {t('view.netease_client.comments_total', {
                                    count: state.total
                                })}
                            </span>
                        ) : null}
                    </div>
                    {songId ? (
                        <p
                            className="flex min-w-0 items-center gap-1 text-xs text-(--ne-text-2)"
                            data-testid="netease-comments-song"
                        >
                            <MusicIcon className="size-3 shrink-0" />
                            {/* 歌名优先占位，歌手在剩下的地方截断 */}
                            <span className="max-w-full min-w-0 shrink-0 truncate">
                                {title}
                            </span>
                            {artists ? (
                                <>
                                    <span
                                        aria-hidden="true"
                                        className="shrink-0 text-(--ne-text-3)"
                                    >
                                        ·
                                    </span>
                                    <span
                                        className="min-w-0 flex-1 truncate text-(--ne-text-3)"
                                        data-testid="netease-comments-song-artist"
                                    >
                                        {artists}
                                    </span>
                                </>
                            ) : null}
                        </p>
                    ) : null}
                </div>
                <button
                    type="button"
                    className="flex size-8 shrink-0 items-center justify-center rounded-full text-(--ne-text-2) transition-colors hover:bg-(--ne-card-hover) hover:text-(--ne-text)"
                    aria-label={t('view.netease_client.comments_close')}
                    data-testid="netease-comments-close"
                    onClick={() => onOpenChange(false)}
                >
                    <XIcon className="size-4" />
                </button>
            </header>

            <div
                className="min-h-0 flex-1 overflow-y-auto"
                data-testid="netease-comments-list"
                onScroll={handleScroll}
            >
                {!songId ? (
                    <div
                        className="flex min-h-full flex-col items-center justify-center gap-2 px-6 text-center"
                        data-testid="netease-comments-no-song"
                    >
                        <MessageSquareTextIcon className="size-8 text-(--ne-text-3)" />
                        <p className="text-sm text-(--ne-text)">
                            {t('view.netease_client.comments_nothing_playing')}
                        </p>
                    </div>
                ) : state.loading ? (
                    <CommentsSkeleton />
                ) : state.error ? (
                    <div
                        className="flex min-h-full flex-col items-center justify-center gap-3 px-6 text-center"
                        data-testid="netease-comments-error"
                    >
                        <TriangleAlertIcon className="size-8 text-(--ne-text-3)" />
                        <p className="text-sm text-(--ne-text)">
                            {t('view.netease_client.comments_load_failed')}
                        </p>
                        <button
                            type="button"
                            className="rounded-(--ne-radius-pill) border border-(--ne-border) px-3 py-1 text-xs text-(--ne-text) transition-colors hover:bg-(--ne-card-hover)"
                            data-testid="netease-comments-retry"
                            onClick={() => void load(songId, 1)}
                        >
                            {t('view.freegg_music.retry')}
                        </button>
                    </div>
                ) : isEmpty ? (
                    <div
                        className="flex min-h-full flex-col items-center justify-center gap-2 px-6 text-center"
                        data-testid="netease-comments-empty"
                    >
                        <MessageSquareTextIcon className="size-8 text-(--ne-text-3)" />
                        <p className="text-sm text-(--ne-text)">
                            {t('view.netease_client.comments_empty')}
                        </p>
                        <p className="text-xs text-(--ne-text-2)">
                            {t('view.netease_client.comments_empty_hint')}
                        </p>
                    </div>
                ) : (
                    <>
                        {state.hot.length > 0 ? (
                            <section data-testid="netease-comments-hot">
                                <SectionTitle>
                                    {t('view.netease_client.comments_hot')}
                                </SectionTitle>
                                {state.hot.map((comment) => (
                                    <CommentItem
                                        key={`hot-${comment.id}`}
                                        comment={comment}
                                        language={i18n.language}
                                    />
                                ))}
                            </section>
                        ) : null}
                        {state.comments.length > 0 ? (
                            <section data-testid="netease-comments-latest">
                                <SectionTitle>
                                    {t('view.netease_client.comments_latest')}
                                </SectionTitle>
                                {state.comments.map((comment) => (
                                    <CommentItem
                                        key={`latest-${comment.id}`}
                                        comment={comment}
                                        language={i18n.language}
                                    />
                                ))}
                            </section>
                        ) : null}
                        {state.more ? (
                            <div className="flex justify-center px-4 py-3">
                                <button
                                    type="button"
                                    className="flex items-center gap-1.5 rounded-(--ne-radius-pill) border border-(--ne-border) px-3 py-1 text-xs text-(--ne-text-2) transition-colors hover:bg-(--ne-card-hover) hover:text-(--ne-text) disabled:pointer-events-none disabled:opacity-50"
                                    disabled={state.loadingMore}
                                    data-testid="netease-comments-more"
                                    onClick={() =>
                                        void load(songId, state.page + 1)
                                    }
                                >
                                    {state.loadingMore ? (
                                        <Spinner className="size-3.5" />
                                    ) : null}
                                    {t(
                                        'view.netease_client.comments_load_more'
                                    )}
                                </button>
                            </div>
                        ) : null}
                    </>
                )}
            </div>
        </aside>
    );
}
