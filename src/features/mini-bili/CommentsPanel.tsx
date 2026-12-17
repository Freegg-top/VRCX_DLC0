// 视频评论区（只读）：热门 / 最新切换、楼中楼预览、「加载更多」。
//
// 只读：没有输入框，不发评论、不点赞。数据由本组件自己按 bvid 拉，
// 命令内部会用 bvid 换 aid；`aid` 只用来在换视频时重置列表。

import {
    MessageSquareIcon,
    ThumbsUpIcon,
    TriangleAlertIcon,
    UserIcon
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import { BiliChip } from './BiliSegmented';
import { BILI_SEGMENT_LIST_CLASS } from './biliTheme';
import { formatCount, formatDateTime, readBiliError } from './miniBiliModel';
import {
    biliComments,
    type BiliComment,
    type BiliCommentsPage
} from './miniBiliRepository';

type CommentSort = 'hot' | 'new';

const COMMENT_SORTS: readonly { value: CommentSort; labelKey: string }[] = [
    { value: 'hot', labelKey: 'view.mini_bili.comments_sort_hot' },
    { value: 'new', labelKey: 'view.mini_bili.comments_sort_new' }
];

type CommentsState = {
    items: BiliComment[];
    count: number;
    loading: boolean;
    loadingMore: boolean;
    error: string | null;
    loaded: boolean;
    hasMore: boolean;
    page: number;
};

function emptyState(): CommentsState {
    return {
        items: [],
        count: 0,
        loading: false,
        loadingMore: false,
        error: null,
        loaded: false,
        hasMore: false,
        page: 1
    };
}

function CommentBody({ comment }: { comment: BiliComment }) {
    const { t, i18n } = useTranslation();
    const time = formatDateTime(comment.ctime, i18n.language);
    const likes = formatCount(comment.likes, i18n.language);

    return (
        <div className="flex min-w-0 items-start gap-2">
            <Avatar className="size-6 shrink-0">
                {comment.avatar ? (
                    <AvatarImage
                        src={comment.avatar}
                        alt={comment.author}
                        referrerPolicy="no-referrer"
                    />
                ) : null}
                <AvatarFallback>
                    <UserIcon className="size-3" />
                </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-col gap-0.5">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="truncate text-xs font-medium">
                        {comment.author || t('view.mini_bili.unknown_user')}
                    </span>
                    {comment.level !== null && comment.level > 0 ? (
                        <Badge variant="outline" className="text-[10px]">
                            Lv.{comment.level}
                        </Badge>
                    ) : null}
                    {time ? (
                        <span className="text-muted-foreground text-[11px] tabular-nums">
                            {time}
                        </span>
                    ) : null}
                </div>
                {comment.content ? (
                    <p className="text-xs break-words whitespace-pre-line">
                        {comment.content}
                    </p>
                ) : null}
                <div className="text-muted-foreground flex items-center gap-2 text-[11px]">
                    <span className="flex items-center gap-1 tabular-nums">
                        <ThumbsUpIcon className="size-3" />
                        {likes || '0'}
                    </span>
                    {comment.replyCount > 0 ? (
                        <span className="flex items-center gap-1 tabular-nums">
                            <MessageSquareIcon className="size-3" />
                            {formatCount(comment.replyCount, i18n.language)}
                        </span>
                    ) : null}
                </div>
            </div>
        </div>
    );
}

export function CommentsPanel({ bvid, aid }: { bvid: string; aid: number }) {
    const { t } = useTranslation();
    const [sort, setSort] = useState<CommentSort>('hot');
    const [state, setState] = useState<CommentsState>(emptyState);
    /** 只认最后一次请求的结果：换排序时在途的旧请求直接作废。 */
    const requestRef = useRef(0);

    const load = useCallback(
        async (page: number, append: boolean, nextSort: CommentSort) => {
            if (!bvid) {
                return;
            }
            const requestId = requestRef.current + 1;
            requestRef.current = requestId;
            setState((current) => ({
                ...current,
                loading: !append,
                loadingMore: append,
                error: null
            }));
            try {
                const result: BiliCommentsPage = await biliComments({
                    bvid,
                    page,
                    sort: nextSort
                });
                if (requestRef.current !== requestId) {
                    return;
                }
                setState((current) => {
                    const items = append ? [...current.items] : [];
                    const seen = new Set(items.map((item) => item.rpid));
                    for (const comment of result.replies) {
                        if (seen.has(comment.rpid)) {
                            continue;
                        }
                        seen.add(comment.rpid);
                        items.push(comment);
                    }
                    return {
                        items,
                        count: result.count,
                        loading: false,
                        loadingMore: false,
                        error: null,
                        loaded: true,
                        hasMore: result.hasMore && result.replies.length > 0,
                        page
                    };
                });
            } catch (error) {
                if (requestRef.current !== requestId) {
                    return;
                }
                setState((current) => ({
                    ...current,
                    loading: false,
                    loadingMore: false,
                    loaded: true,
                    error: readBiliError(error).message ?? ''
                }));
            }
        },
        [bvid]
    );

    // 换视频或换排序：从第一页重新拉
    useEffect(() => {
        setState(emptyState());
        void load(1, false, sort);
        // aid 只是「换了一个视频」的信号：命令按 bvid 查，aid 已经在详情里拿到了
    }, [aid, bvid, load, sort]);

    return (
        <section
            className="flex min-w-0 flex-col gap-2"
            data-testid="mini-bili-comments"
        >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h3 className="text-sm font-medium">
                    {t('view.mini_bili.comments_title')}
                </h3>
                {state.count > 0 ? (
                    <span className="text-muted-foreground text-xs tabular-nums">
                        {t('view.mini_bili.comments_count', {
                            count: state.count
                        })}
                    </span>
                ) : null}
                <div
                    className={`ml-auto ${BILI_SEGMENT_LIST_CLASS}`}
                    role="group"
                    aria-label={t('view.mini_bili.comments_sort_label')}
                >
                    {COMMENT_SORTS.map((item) => (
                        <BiliChip
                            key={item.value}
                            active={sort === item.value}
                            data-testid={`mini-bili-comments-sort-${item.value}`}
                            onClick={() => {
                                setSort(item.value);
                            }}
                        >
                            {t(item.labelKey)}
                        </BiliChip>
                    ))}
                </div>
            </div>

            {state.loading && !state.items.length ? (
                <p
                    className="text-muted-foreground flex items-center gap-2 text-xs"
                    data-testid="mini-bili-comments-loading"
                >
                    <Spinner className="size-3.5" />
                    {t('view.mini_bili.loading')}
                </p>
            ) : null}

            {!state.loading && !state.items.length && state.error === null ? (
                <p
                    className="text-muted-foreground text-xs"
                    data-testid="mini-bili-comments-empty"
                >
                    {t('view.mini_bili.comments_empty')}
                </p>
            ) : null}

            {state.error !== null ? (
                <div
                    className="flex min-w-0 flex-wrap items-center gap-2"
                    data-testid="mini-bili-comments-error"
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
                        data-testid="mini-bili-comments-retry"
                        onClick={() => {
                            void load(state.page, state.items.length > 0, sort);
                        }}
                    >
                        {t('view.freegg_music.retry')}
                    </Button>
                </div>
            ) : null}

            {state.items.length ? (
                <ul
                    className="flex min-w-0 flex-col gap-3"
                    data-testid="mini-bili-comments-list"
                >
                    {state.items.map((comment) => (
                        <li
                            key={comment.rpid}
                            className="flex min-w-0 flex-col gap-2"
                            data-testid="mini-bili-comment"
                        >
                            <CommentBody comment={comment} />
                            {comment.replies.length ? (
                                <ul className="border-border ml-8 flex min-w-0 flex-col gap-2 border-l pl-3">
                                    {comment.replies.map((reply) => (
                                        <li
                                            key={reply.rpid}
                                            data-testid="mini-bili-comment-reply"
                                        >
                                            <CommentBody comment={reply} />
                                        </li>
                                    ))}
                                </ul>
                            ) : null}
                        </li>
                    ))}
                </ul>
            ) : null}

            {state.hasMore ? (
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mx-auto"
                    disabled={state.loadingMore}
                    data-testid="mini-bili-comments-load-more"
                    onClick={() => {
                        void load(state.page + 1, true, sort);
                    }}
                >
                    {state.loadingMore ? (
                        <Spinner data-icon="inline-start" />
                    ) : null}
                    {state.loadingMore
                        ? t('view.mini_bili.loading_more')
                        : t('view.mini_bili.load_more')}
                </Button>
            ) : null}
        </section>
    );
}
