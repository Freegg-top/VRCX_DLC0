// 页面之间共用的小部件与类型。
//
// 页面本身不直接依赖播放 store，全部通过 `PageActions` 里的回调与外界联系。
// 每个数据页都要有加载骨架屏、空数据、加载失败 + 重试、未登录提示这几种状态，这里统一放一份。

import {
    InboxIcon,
    MusicIcon,
    TriangleAlertIcon,
    UserIcon
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';
import { Skeleton } from '@/ui/shadcn/skeleton';

import { coverUrl } from '../client/neteaseClient';
import type { NeteaseTrack } from '../client/types';

// ---------------------------------------------------------------------------
// 页面与外壳的约定
// ---------------------------------------------------------------------------

/** 页面与外界（外壳、播放核心）之间的全部联系。 */
export type PageActions = {
    /** 打开歌单页 */
    onOpenPlaylist: (id: number) => void;
    /** 打开歌手页 */
    onOpenArtist: (id: number) => void;
    /** 打开专辑页 */
    onOpenAlbum: (id: number) => void;
    /** 用关键词打开搜索结果页 */
    onOpenSearch: (keyword: string) => void;
    /** 播放（追加到当前播放列表末尾并立刻播放）：行内按钮 / 双击行只传被点的那一首 */
    onPlay: (tracks: NeteaseTrack[], index: number) => void;
    /**
     * 把整个列表作为新的播放队列，从第一首开始播放（页头的「播放全部」）。
     * 没提供时页面退回 `onPlay(tracks, 0)`。
     */
    onPlayAll?: (tracks: NeteaseTrack[]) => void;
    /** 下一首播放（插到当前歌曲后面） */
    onPlayNext: (tracks: NeteaseTrack[]) => void;
    /** 打开现有的「生成 VRChat 播放链接」对话框 */
    onVrchatLink: (tracks: NeteaseTrack[]) => void;
    /**
     * 按歌单生成 VRChat 播放链接（现有的生成链接需要歌单 id）。
     * 没提供时歌单页退回用整批歌曲调用 `onVrchatLink`。
     */
    onVrchatPlaylistLink?: (playlistId: number, name: string) => void;
    /** 查看一首歌的评论 */
    onOpenComments: (track: NeteaseTrack) => void;
    /** 正在播放的歌曲 id，用于高亮 */
    currentTrackId: number | null;
    /** 是否正在播放，用于跳动图标 */
    playing: boolean;
    loggedIn: boolean;
    /** 打开登录对话框 */
    onLogin: () => void;
    /**
     * 进入「每日推荐」页（外壳没提供时，发现页的入口横幅只展示信息）。
     * 这一项是可选的：外壳按约定传前几项就能用。
     */
    onOpenDaily?: () => void;
};

/** 页面根容器：内容区自己滚动，所以页面只管上下内边距和区块间距。 */
export const PAGE_CLASS = 'flex min-w-0 flex-col gap-6 px-6 py-5';

/** 页面的加载状态：加载中 / 就绪 / 失败 / 需要登录。 */
export type PageStatus = 'loading' | 'ready' | 'error' | 'login';

/** 把命令抛出的错误转成一句能显示的说明。 */
export function errorMessage(error: unknown): string {
    if (error instanceof Error) {
        return error.message;
    }
    if (typeof error === 'string') {
        return error;
    }
    return '';
}

/** 毫秒时间戳 → `YYYY-MM-DD`；未知（0）时给空字符串。 */
export function formatDate(ms: number): string {
    if (!Number.isFinite(ms) || ms <= 0) {
        return '';
    }
    const date = new Date(ms);
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// ---------------------------------------------------------------------------
// 封面
// ---------------------------------------------------------------------------

/**
 * 封面图：统一带 `no-referrer`、懒加载；地址为空或加载失败时退化成一块占位底色。
 * 同一个组件换封面时不会沿用上一次「加载失败」的状态。
 */
export function CoverImage({
    cover,
    size,
    alt,
    className
}: {
    cover: string;
    /** 向图床要多大尺寸的小图 */
    size: number;
    alt: string;
    className?: string;
}) {
    const src = coverUrl(cover, size);
    const [failedSrc, setFailedSrc] = useState('');
    if (src === '' || failedSrc === src) {
        return (
            <div
                className={cn(
                    'flex items-center justify-center bg-(--ne-card)',
                    className
                )}
                aria-hidden="true"
            >
                <MusicIcon className="size-1/3 text-(--ne-text-3)" />
            </div>
        );
    }
    return (
        <img
            src={src}
            alt={alt}
            referrerPolicy="no-referrer"
            loading="lazy"
            decoding="async"
            className={className}
            onError={() => setFailedSrc(src)}
        />
    );
}

// ---------------------------------------------------------------------------
// 控件
// ---------------------------------------------------------------------------

export type SegmentedOption<T extends string> = { value: T; label: string };

/** 胶囊分段控件（地区切换、热门 / 最新、搜索页签都用它）。 */
export function SegmentedControl<T extends string>({
    value,
    options,
    onChange,
    ariaLabel
}: {
    value: T;
    options: readonly SegmentedOption<T>[];
    onChange: (value: T) => void;
    ariaLabel?: string;
}) {
    return (
        <div
            role="tablist"
            aria-label={ariaLabel}
            className="inline-flex shrink-0 items-center gap-0.5 rounded-(--ne-radius-pill) bg-(--ne-card) p-0.5"
        >
            {options.map((option) => {
                const selected = option.value === value;
                return (
                    <button
                        key={option.value}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        data-testid={`ne-segment-${option.value}`}
                        className={cn(
                            'h-7 rounded-(--ne-radius-pill) px-3 text-xs transition-colors',
                            selected
                                ? 'bg-(--ne-accent) font-medium text-white'
                                : 'text-(--ne-text-2) hover:text-(--ne-text)'
                        )}
                        onClick={() => onChange(option.value)}
                    >
                        {option.label}
                    </button>
                );
            })}
        </div>
    );
}

/** 区块标题：17px 加粗，右边可以放切换控件。 */
export function SectionHeader({
    title,
    action
}: {
    title: string;
    action?: ReactNode;
}) {
    return (
        <div className="flex min-w-0 items-center justify-between gap-3">
            <h2 className="truncate text-[17px] font-bold text-(--ne-text)">
                {title}
            </h2>
            {action}
        </div>
    );
}

// ---------------------------------------------------------------------------
// 骨架屏
// ---------------------------------------------------------------------------

/** 歌曲列表的骨架屏。 */
export function TrackListSkeleton({ rows = 8 }: { rows?: number }) {
    return (
        <div
            className="flex flex-col gap-1"
            data-testid="ne-skeleton-tracks"
            aria-hidden="true"
        >
            {Array.from({ length: rows }, (_, index) => (
                <div key={index} className="flex h-12 items-center gap-3 px-2">
                    <Skeleton className="size-4 shrink-0" />
                    <Skeleton className="h-3.5 w-1/3" />
                    <Skeleton className="h-3 w-1/5" />
                    <Skeleton className="h-3 w-1/6" />
                    <Skeleton className="ml-auto h-3 w-10" />
                </div>
            ))}
        </div>
    );
}

/** 卡片网格的骨架屏。 */
export function CardGridSkeleton({ count = 6 }: { count?: number }) {
    return (
        <div
            className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-4"
            data-testid="ne-skeleton-cards"
            aria-hidden="true"
        >
            {Array.from({ length: count }, (_, index) => (
                <div key={index} className="flex min-w-0 flex-col gap-2">
                    <Skeleton className="aspect-square w-full rounded-(--ne-radius-card)" />
                    <Skeleton className="h-3.5 w-4/5" />
                    <Skeleton className="h-3 w-3/5" />
                </div>
            ))}
        </div>
    );
}

/** 横排卡片的骨架屏。 */
export function CardRowSkeleton({ count = 6 }: { count?: number }) {
    return (
        <div
            className="flex gap-4 overflow-hidden"
            data-testid="ne-skeleton-row"
            aria-hidden="true"
        >
            {Array.from({ length: count }, (_, index) => (
                <div
                    key={index}
                    className="flex w-[150px] shrink-0 flex-col gap-2"
                >
                    <Skeleton className="aspect-square w-full rounded-(--ne-radius-card)" />
                    <Skeleton className="h-3.5 w-4/5" />
                    <Skeleton className="h-3 w-3/5" />
                </div>
            ))}
        </div>
    );
}

/** 详情页顶部（大封面 + 信息 + 操作行）的骨架屏。 */
export function DetailHeaderSkeleton() {
    return (
        <div
            className="flex gap-6"
            data-testid="ne-skeleton-detail"
            aria-hidden="true"
        >
            <Skeleton className="size-[180px] shrink-0 rounded-(--ne-radius-card)" />
            <div className="flex min-w-0 flex-1 flex-col gap-3 py-2">
                <Skeleton className="h-6 w-1/3" />
                <Skeleton className="h-3.5 w-1/4" />
                <Skeleton className="h-3.5 w-1/2" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-4/5" />
                <div className="flex gap-2 pt-2">
                    <Skeleton className="h-9 w-28 rounded-(--ne-radius-control)" />
                    <Skeleton className="h-9 w-28 rounded-(--ne-radius-control)" />
                    <Skeleton className="h-9 w-28 rounded-(--ne-radius-control)" />
                </div>
            </div>
        </div>
    );
}

// ---------------------------------------------------------------------------
// 空数据 / 失败 / 未登录
// ---------------------------------------------------------------------------

const STATE_BOX_CLASS =
    'flex flex-col items-center justify-center gap-3 rounded-(--ne-radius-card) border border-dashed border-(--ne-border) px-6 py-10 text-center';

/** 空数据：一句说明 + 可点的下一步。 */
export function PageEmpty({
    message,
    action
}: {
    message: string;
    action?: { label: string; onClick: () => void };
}) {
    return (
        <div className={STATE_BOX_CLASS} data-testid="ne-empty">
            <InboxIcon className="size-8 text-(--ne-text-3)" />
            <p className="text-sm text-(--ne-text-2)">{message}</p>
            {action ? (
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="rounded-(--ne-radius-control) border-(--ne-border)"
                    data-testid="ne-empty-action"
                    onClick={action.onClick}
                >
                    {action.label}
                </Button>
            ) : null}
        </div>
    );
}

/** 加载失败：说明 + 重试按钮。 */
export function PageError({
    message,
    onRetry
}: {
    message: string;
    onRetry: () => void;
}) {
    const { t } = useTranslation();
    return (
        <div className={STATE_BOX_CLASS} role="alert" data-testid="ne-error">
            <TriangleAlertIcon className="size-8 text-(--ne-accent)" />
            <p className="text-sm text-(--ne-text)">
                {t('view.netease_client.load_failed')}
            </p>
            {message ? (
                <p className="max-w-md text-xs break-words text-(--ne-text-2)">
                    {message}
                </p>
            ) : null}
            <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-(--ne-radius-control) border-(--ne-border)"
                data-testid="ne-retry"
                onClick={onRetry}
            >
                {t('view.freegg_music.retry')}
            </Button>
        </div>
    );
}

/** 需要登录：说明 + 登录按钮。 */
export function LoginRequired({ onLogin }: { onLogin: () => void }) {
    const { t } = useTranslation();
    return (
        <div className={STATE_BOX_CLASS} data-testid="ne-login-required">
            <UserIcon className="size-8 text-(--ne-text-3)" />
            <p className="text-sm text-(--ne-text-2)">
                {t('view.netease_music.login_required')}
            </p>
            <Button
                type="button"
                size="sm"
                className="rounded-(--ne-radius-control) bg-(--ne-accent) text-white hover:bg-(--ne-accent-strong)"
                data-testid="ne-login"
                onClick={onLogin}
            >
                {t('view.netease_music.login_action')}
            </Button>
        </div>
    );
}

/**
 * 一块数据区按状态渲染：骨架屏 / 未登录 / 失败重试 / 空数据 / 内容。
 * 页面的每个区块都套一层，就不用到处写五遍条件。
 */
export function SectionBody({
    status,
    error,
    isEmpty,
    emptyMessage,
    emptyAction,
    skeleton,
    onRetry,
    onLogin,
    children
}: {
    status: PageStatus;
    error: string;
    isEmpty: boolean;
    emptyMessage: string;
    emptyAction?: { label: string; onClick: () => void };
    skeleton: ReactNode;
    onRetry: () => void;
    onLogin: () => void;
    children: ReactNode;
}) {
    if (status === 'loading') {
        return <>{skeleton}</>;
    }
    if (status === 'login') {
        return <LoginRequired onLogin={onLogin} />;
    }
    if (status === 'error') {
        return <PageError message={error} onRetry={onRetry} />;
    }
    if (isEmpty) {
        return <PageEmpty message={emptyMessage} action={emptyAction} />;
    }
    return <>{children}</>;
}
