// 私人FM：一整页的沉浸式界面。
//
// 用 `fetchPersonalFm` 取约 3 首歌作为 FM 队列并开始播放；本页持有的 FM 队列里剩余不足 2 首时
// 自动再取一批，用 `queueAppend` 接到播放队列末尾。
//
// 「丢弃这首歌」只是跳过并把它从播放队列里移除，不调用任何会改动账号的接口（FM 队列完全在本页
// 和播放核心之间流转）。只有当前播放的歌属于本页拿到的 FM 队列时才显示 FM 界面，否则显示
// 「开始收听私人FM」入口。

import {
    MessageSquareIcon,
    PauseIcon,
    PlayIcon,
    RadioIcon,
    SkipForwardIcon,
    Trash2Icon
} from 'lucide-react';
import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';
import { Skeleton } from '@/ui/shadcn/skeleton';

import { fetchPersonalFm, isNotLoggedInError } from '../client/neteaseClient';
import type { NeteaseTrack } from '../client/types';
import { useNeteasePlayer } from '../player';
import { TrackArtists, trackTitle } from '../player/TrackSummary';
import {
    CoverImage,
    errorMessage,
    LoginRequired,
    PageEmpty,
    PageError,
    type PageActions
} from './shared';

/** FM 队列里剩下的歌少于这么多首就去取下一批。 */
const FM_REFILL_THRESHOLD = 2;

/** 页面的几种状态：还没开始 / 正在取第一批 / 失败 / 没有可推荐的歌 / 需要登录 / 已经在放。 */
type FmStatus = 'idle' | 'loading' | 'error' | 'empty' | 'login' | 'ready';

// 封面播放时轻微上下浮动；暂停时停在当前位置
const FLOAT_STYLE = `
.ne-fm-float {
    animation: ne-fm-float 4.2s ease-in-out infinite;
}
@keyframes ne-fm-float {
    0%, 100% { transform: translateY(0); }
    50% { transform: translateY(-8px); }
}
`;

const ROUND_BUTTON_CLASS =
    'flex size-11 items-center justify-center rounded-full text-(--ne-text-2) transition-colors hover:bg-(--ne-card-hover) hover:text-(--ne-text) disabled:pointer-events-none disabled:opacity-40';

function FmRoundButton({
    label,
    testId,
    onClick,
    children
}: {
    label: string;
    testId: string;
    onClick: () => void;
    children: ReactNode;
}) {
    return (
        <button
            type="button"
            className={ROUND_BUTTON_CLASS}
            title={label}
            aria-label={label}
            data-testid={testId}
            onClick={onClick}
        >
            {children}
        </button>
    );
}

function FmSkeleton() {
    return (
        <div
            className="flex h-full min-h-[440px] flex-col items-center justify-center gap-6 px-6 py-8"
            data-testid="ne-fm-skeleton"
            aria-hidden="true"
        >
            <Skeleton className="size-[260px] shrink-0 rounded-[16px]" />
            <div className="flex flex-col items-center gap-2">
                <Skeleton className="h-6 w-48" />
                <Skeleton className="h-3.5 w-28" />
            </div>
            <div className="flex items-center gap-5">
                <Skeleton className="size-11 rounded-full" />
                <Skeleton className="size-14 rounded-full" />
                <Skeleton className="size-11 rounded-full" />
            </div>
        </div>
    );
}

export function PersonalFmPage({ actions }: { actions: PageActions }) {
    const { t } = useTranslation();
    // 只订阅界面要显示的两项；动作在回调里现取，避免闭包里拿到旧状态
    const current = useNeteasePlayer((state) => state.current);
    const playing = useNeteasePlayer((state) => state.playing);

    const [status, setStatus] = useState<FmStatus>('idle');
    /** 失败说明；空串表示没有。 */
    const [error, setError] = useState('');
    /** 本页拿到的 FM 歌曲 id，按取到的顺序。 */
    const [fmIds, setFmIds] = useState<number[]>([]);
    const [refilling, setRefilling] = useState(false);
    /** 本页已经取到过的 id：同一首不再重复补进队列（被丢弃的歌也不会马上回来）。 */
    const seenRef = useRef<Set<number>>(new Set());
    /** 这一首已经试过补充、但没拿到新歌：换歌之前不再重试，免得空转。 */
    const emptyRefillRef = useRef<number | null>(null);

    const currentId = current?.id ?? null;
    const position = currentId === null ? -1 : fmIds.indexOf(currentId);
    /** 当前播放的是不是本页的 FM 队列里的歌。 */
    const inFm = position >= 0;
    const remaining = inFm ? fmIds.length - position - 1 : fmIds.length;

    /** 取一批新的 FM 歌并从头开始播放。 */
    const startFm = useCallback(async () => {
        setStatus('loading');
        setError('');
        try {
            const fm = await fetchPersonalFm();
            if (fm.tracks.length === 0) {
                seenRef.current = new Set();
                setFmIds([]);
                setStatus('empty');
                return;
            }
            seenRef.current = new Set(fm.tracks.map((track) => track.id));
            emptyRefillRef.current = null;
            setFmIds(fm.tracks.map((track) => track.id));
            useNeteasePlayer.getState().playTracks(fm.tracks, 0);
            setStatus('ready');
        } catch (caught) {
            setError(errorMessage(caught));
            setStatus(isNotLoggedInError(caught) ? 'login' : 'error');
        }
    }, []);

    // 队列里剩下的歌不足 2 首：再取一批接到播放队列末尾
    useEffect(() => {
        if (!inFm || refilling || !actions.loggedIn) {
            return;
        }
        if (remaining >= FM_REFILL_THRESHOLD) {
            return;
        }
        if (emptyRefillRef.current === currentId) {
            return;
        }
        setRefilling(true);
        fetchPersonalFm()
            .then((fm) => {
                const fresh = fm.tracks.filter(
                    (track) => !seenRef.current.has(track.id)
                );
                if (fresh.length === 0) {
                    emptyRefillRef.current = currentId;
                    return;
                }
                for (const track of fresh) {
                    seenRef.current.add(track.id);
                }
                setFmIds((previous) => [
                    ...previous,
                    ...fresh.map((track) => track.id)
                ]);
                useNeteasePlayer.getState().queueAppend(fresh);
            })
            .catch(() => {
                // 补充失败不影响正在播放的这一首；换歌之后再试
                emptyRefillRef.current = currentId;
            })
            .finally(() => {
                setRefilling(false);
            });
    }, [actions.loggedIn, currentId, inFm, refilling, remaining]);

    /** 丢弃这首歌：跳过并从播放队列里移除，不调用任何写接口。 */
    const discard = useCallback(() => {
        const player = useNeteasePlayer.getState();
        const id = player.current?.id ?? null;
        const index = player.index;
        if (id === null || index < 0) {
            return;
        }
        // 正在播（或正在取这一首的地址）时，queueRemove 会自己跳到下一首并接着播
        const wasPlaying = player.playing || player.loading;
        setFmIds((previous) => previous.filter((item) => item !== id));
        player.queueRemove(index);

        const after = useNeteasePlayer.getState();
        if (after.queue.length === 0) {
            // 队列里只剩这一首：重新取一批接着播
            void startFm();
            return;
        }
        if (after.current?.id === id) {
            // 删掉当前这首后还停在同一首：手动跳到下一首
            after.playNext();
            return;
        }
        if (!wasPlaying) {
            // 暂停中：queueRemove 只切换过去，不会自动播，这里直接开始播
            after.play();
        }
    }, [startFm]);

    if (!actions.loggedIn || status === 'login') {
        return (
            <div
                className="flex h-full min-h-[360px] items-center justify-center px-6 py-10"
                data-testid="ne-fm-login"
            >
                <LoginRequired onLogin={actions.onLogin} />
            </div>
        );
    }

    if (inFm && current) {
        return (
            <FmNowPlaying
                actions={actions}
                track={current}
                playing={playing}
                onDiscard={discard}
                onToggle={() => useNeteasePlayer.getState().togglePlay()}
                onNext={() => useNeteasePlayer.getState().playNext()}
            />
        );
    }

    if (status === 'loading') {
        return <FmSkeleton />;
    }

    if (status === 'error') {
        return (
            <div
                className="flex h-full min-h-[360px] items-center justify-center px-6 py-10"
                data-testid="ne-fm-error"
            >
                <PageError message={error} onRetry={() => void startFm()} />
            </div>
        );
    }

    if (status === 'empty') {
        return (
            <div
                className="flex h-full min-h-[360px] items-center justify-center px-6 py-10"
                data-testid="ne-fm-empty"
            >
                <PageEmpty
                    message={t('view.netease_client.fm_empty')}
                    action={{
                        label: t('view.netease_client.retry'),
                        onClick: () => void startFm()
                    }}
                />
            </div>
        );
    }

    // 还没开始，或者正在播的歌不是本页 FM 队列里的：给一个入口
    return (
        <div
            className="flex h-full min-h-[440px] flex-col items-center justify-center gap-4 px-6 py-8 text-center"
            data-testid="ne-fm-entry"
        >
            <RadioIcon className="size-10 text-(--ne-text-3)" />
            <h1 className="text-2xl font-bold text-(--ne-text)">
                {t('view.netease_client.nav_fm')}
            </h1>
            <p className="max-w-sm text-[13px] text-(--ne-text-2)">
                {t('view.netease_client.fm_hint')}
            </p>
            <Button
                type="button"
                size="lg"
                className="rounded-(--ne-radius-control) bg-(--ne-accent) text-white hover:bg-(--ne-accent-strong)"
                data-testid="ne-fm-start"
                onClick={() => void startFm()}
            >
                <PlayIcon data-icon="inline-start" className="fill-current" />
                {t('view.netease_client.fm_start')}
            </Button>
        </div>
    );
}

function FmNowPlaying({
    actions,
    track,
    playing,
    onDiscard,
    onToggle,
    onNext
}: {
    actions: PageActions;
    track: NeteaseTrack;
    playing: boolean;
    onDiscard: () => void;
    onToggle: () => void;
    onNext: () => void;
}) {
    const { t } = useTranslation();
    const title = trackTitle(track) || t('view.netease_client.unknown_track');

    return (
        <div
            className="flex h-full min-h-[440px] flex-col items-center justify-center gap-6 px-6 py-8"
            data-testid="ne-fm-page"
        >
            <style>{FLOAT_STYLE}</style>

            <div
                className="ne-fm-float size-[260px] shrink-0 overflow-hidden rounded-[16px] bg-black/80 shadow-(--ne-shadow-card) motion-reduce:animate-none"
                style={{
                    animationPlayState: playing ? 'running' : 'paused'
                }}
                data-testid="ne-fm-cover"
                data-floating={playing ? 'true' : 'false'}
            >
                <CoverImage
                    cover={track.cover}
                    size={520}
                    alt={title}
                    className="size-full object-cover"
                />
            </div>

            <div className="flex max-w-full min-w-0 flex-col items-center gap-1.5 text-center">
                <h1
                    className="max-w-full truncate text-[24px] font-bold text-(--ne-text)"
                    data-testid="ne-fm-title"
                >
                    {title}
                </h1>
                <TrackArtists
                    track={track}
                    onOpenArtist={actions.onOpenArtist}
                    className="justify-center text-sm"
                />
            </div>

            <div className="flex items-center gap-5">
                <FmRoundButton
                    label={t('view.netease_client.fm_discard')}
                    testId="ne-fm-discard"
                    onClick={onDiscard}
                >
                    <Trash2Icon className="size-5" />
                </FmRoundButton>
                <button
                    type="button"
                    className="flex size-14 items-center justify-center rounded-full border border-(--ne-accent) text-(--ne-accent) transition-colors hover:bg-(--ne-accent) hover:text-white"
                    title={
                        playing
                            ? t('view.netease_client.player_pause')
                            : t('view.netease_client.player_play')
                    }
                    aria-label={
                        playing
                            ? t('view.netease_client.player_pause')
                            : t('view.netease_client.player_play')
                    }
                    data-testid="ne-fm-toggle"
                    onClick={onToggle}
                >
                    {playing ? (
                        <PauseIcon className="size-6 fill-current" />
                    ) : (
                        <PlayIcon className="size-6 fill-current" />
                    )}
                </button>
                <FmRoundButton
                    label={t('view.netease_client.player_next')}
                    testId="ne-fm-next"
                    onClick={onNext}
                >
                    <SkipForwardIcon className="size-5" />
                </FmRoundButton>
            </div>

            <button
                type="button"
                className="flex items-center gap-1.5 rounded-(--ne-radius-pill) px-3 py-1.5 text-xs text-(--ne-text-2) transition-colors hover:bg-(--ne-card-hover) hover:text-(--ne-text)"
                data-testid="ne-fm-comments"
                onClick={() => actions.onOpenComments(track)}
            >
                <MessageSquareIcon className="size-3.5" />
                {t('view.netease_client.comments')}
            </button>
        </div>
    );
}
