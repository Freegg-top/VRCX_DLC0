// 每日推荐页：今天的大日号 +「每日推荐」+ 日期 +「播放全部」，下面是歌曲列表。
//
// 需要登录：未登录（`actions.loggedIn` 为 false）或命令抛出未登录错误时整页显示登录提示。
// 命令返回的是旧的扁平形状（歌手、专辑都是字符串），由下面的纯函数转成 `NeteaseTrack`。

import { PlayIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { commands } from '@/platform/tauri/bindings';
import { Button } from '@/ui/shadcn/button';
import { Skeleton } from '@/ui/shadcn/skeleton';

import { NeteaseNotLoggedInError, type NeteaseTrack } from '../client/types';
import { usePageResource } from './hooks/usePageResource';
import {
    LoginRequired,
    PAGE_CLASS,
    PageEmpty,
    PageError,
    TrackListSkeleton,
    type PageActions
} from './shared';
import { TrackTable } from './TrackTable';

// ---------------------------------------------------------------------------
// 数据转换（纯函数）
// ---------------------------------------------------------------------------

/** 命令返回的每日推荐里的一首歌（旧形状：歌手、专辑都是字符串）。 */
export type DailyRecommendSong = {
    id: number;
    name: string;
    artists: string[];
    album: string;
    picUrl: string;
    durationMs: number;
};

export type DailyRecommend = {
    /** `YYYY-MM-DD`；命令没给时是空字符串 */
    date: string;
    tracks: NeteaseTrack[];
};

function object(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function array(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function number(value: unknown, fallback = 0): number {
    const parsed =
        typeof value === 'number'
            ? value
            : typeof value === 'string' && value.trim() !== ''
              ? Number(value)
              : Number.NaN;
    return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * 一首每日推荐 → `NeteaseTrack`。
 *
 * 旧形状里歌手和专辑只有名字、没有 id，所以两者的 id 都置 0（列表里就不会显示成可点的链接）；
 * 封面用 `picUrl`；收费、MV、热度这些字段命令都没给，按「未知」处理。
 */
export function toDailyTrack(song: DailyRecommendSong): NeteaseTrack {
    return {
        id: song.id,
        name: song.name,
        alias: [],
        artists: song.artists.map((name) => ({ id: 0, name })),
        album: { id: 0, name: song.album },
        cover: song.picUrl,
        durationMs: song.durationMs,
        fee: -1,
        mvId: 0,
        pop: 0
    };
}

/**
 * 命令返回的原始 JSON → 日期 + 歌曲列表。
 * 解析是防御式的：字段缺失或类型不对时给默认值，没有有效 id 的歌直接丢掉。
 */
export function parseDailyRecommend(value: unknown): DailyRecommend {
    const record = object(value);
    const tracks: NeteaseTrack[] = [];
    for (const item of array(record?.songs)) {
        const song = object(item);
        const id = number(song?.id);
        if (id <= 0) {
            continue;
        }
        tracks.push(
            toDailyTrack({
                id,
                name: text(song?.name),
                artists: array(song?.artists)
                    .map(text)
                    .filter((name) => name !== ''),
                album: text(song?.album),
                picUrl: text(song?.picUrl),
                durationMs: Math.max(0, number(song?.durationMs))
            })
        );
    }
    return { date: text(record?.date), tracks };
}

/** `YYYY-MM-DD` → 日号与月份；格式不对时退回今天。 */
export function dailyDayParts(date: string): { day: number; month: number } {
    const matched = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(date.trim());
    if (matched) {
        return { day: Number(matched[3]), month: Number(matched[2]) };
    }
    const now = new Date();
    return { day: now.getDate(), month: now.getMonth() + 1 };
}

// ---------------------------------------------------------------------------
// 界面
// ---------------------------------------------------------------------------

function DailyHeader({
    date,
    count,
    onPlayAll
}: {
    date: string;
    count: number;
    onPlayAll: () => void;
}) {
    const { t } = useTranslation();
    const { day, month } = dailyDayParts(date);

    return (
        <header
            className="flex min-w-0 items-center gap-6"
            data-testid="ne-daily-header"
        >
            <div className="flex size-24 shrink-0 flex-col items-center justify-center rounded-(--ne-radius-card) bg-(--ne-accent) text-white shadow-(--ne-shadow-card)">
                <span
                    className="text-[40px] leading-none font-bold tabular-nums"
                    data-testid="ne-daily-day"
                >
                    {day}
                </span>
                <span className="mt-1.5 text-xs leading-none opacity-90">
                    {t('view.netease_client.daily_month', { month })}
                </span>
            </div>

            <div className="flex min-w-0 flex-1 flex-col gap-2">
                <h1
                    className="truncate text-2xl font-bold text-(--ne-text)"
                    data-testid="ne-daily-title"
                >
                    {t('view.netease_client.daily_title')}
                </h1>
                <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-(--ne-text-2)">
                    {date ? (
                        <>
                            <span
                                className="tabular-nums"
                                data-testid="ne-daily-date"
                            >
                                {date}
                            </span>
                            <span aria-hidden="true">·</span>
                        </>
                    ) : null}
                    <span>{t('view.netease_client.daily_hint')}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums" data-testid="ne-daily-count">
                        {t('view.netease_client.daily_count', { count })}
                    </span>
                </p>
                <div className="pt-1">
                    <Button
                        type="button"
                        size="lg"
                        className="rounded-(--ne-radius-control) bg-(--ne-accent) text-white hover:bg-(--ne-accent-strong)"
                        disabled={count === 0}
                        data-testid="ne-play-all"
                        onClick={onPlayAll}
                    >
                        <PlayIcon
                            data-icon="inline-start"
                            className="fill-current"
                        />
                        {t('view.netease_client.play_all')}
                    </Button>
                </div>
            </div>
        </header>
    );
}

function DailyHeaderSkeleton() {
    return (
        <div
            className="flex min-w-0 items-center gap-6"
            data-testid="ne-skeleton-daily"
            aria-hidden="true"
        >
            <Skeleton className="size-24 shrink-0 rounded-(--ne-radius-card)" />
            <div className="flex min-w-0 flex-1 flex-col gap-3">
                <Skeleton className="h-6 w-40" />
                <Skeleton className="h-3.5 w-64" />
                <Skeleton className="h-9 w-28 rounded-(--ne-radius-control)" />
            </div>
        </div>
    );
}

export function DailyPage({ actions }: { actions: PageActions }) {
    const { t } = useTranslation();
    // 未登录时不去请求命令，直接按「需要登录」处理；登录后 key 变了会自动重新加载
    const daily = usePageResource<DailyRecommend>(
        actions.loggedIn ? 'daily' : 'daily:login',
        async () => {
            if (!actions.loggedIn) {
                throw new NeteaseNotLoggedInError();
            }
            return parseDailyRecommend(await commands.neteaseDailyRecommend());
        }
    );

    if (daily.status === 'login') {
        return (
            <div
                className="flex h-full min-h-[360px] items-center justify-center px-6 py-10"
                data-testid="ne-daily-login"
            >
                <LoginRequired onLogin={actions.onLogin} />
            </div>
        );
    }

    if (daily.status === 'loading') {
        return (
            <div className={PAGE_CLASS}>
                <DailyHeaderSkeleton />
                <TrackListSkeleton rows={10} />
            </div>
        );
    }

    if (daily.status === 'error') {
        return (
            <div className={PAGE_CLASS}>
                <PageError message={daily.error} onRetry={daily.reload} />
            </div>
        );
    }

    const tracks = daily.data?.tracks ?? [];
    const date = daily.data?.date ?? '';

    return (
        <div className={PAGE_CLASS}>
            <DailyHeader
                date={date}
                count={tracks.length}
                onPlayAll={() => {
                    if (actions.onPlayAll) {
                        actions.onPlayAll(tracks);
                    } else {
                        actions.onPlay(tracks, 0);
                    }
                }}
            />
            {tracks.length === 0 ? (
                <PageEmpty message={t('view.netease_client.daily_empty')} />
            ) : (
                <TrackTable
                    tracks={tracks}
                    currentTrackId={actions.currentTrackId}
                    playing={actions.playing}
                    onPlay={(index) => {
                        const track = tracks[index];
                        if (track) {
                            actions.onPlay([track], 0);
                        }
                    }}
                    onPlayNext={actions.onPlayNext}
                    onVrchatLink={actions.onVrchatLink}
                    onOpenArtist={actions.onOpenArtist}
                    onOpenAlbum={actions.onOpenAlbum}
                    onOpenComments={actions.onOpenComments}
                />
            )}
        </div>
    );
}
