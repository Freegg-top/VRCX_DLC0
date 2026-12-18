// 歌词页：盖住内容区的全屏层（点播放条封面或「歌词」按钮打开）。
//
// 背景是当前封面放大并高斯模糊，上面盖一层随明暗主题的半透明遮罩保证文字清楚；
// 左边是封面做成的黑胶唱片（播放时缓慢旋转，一圈 20 秒），右边是歌名、歌手和歌词。
// 歌词逐行跟随播放位置滚动到中间，点一行跳到那一行；有翻译时在原词下方用小一号字显示；
// 有逐字歌词时当前行内按字高亮。
//
// 版式：`absolute inset-0`，请放在内容区容器里（内容区需要 `relative`），这样底部播放条不被盖住。

import { ChevronDownIcon, Disc3Icon, MusicIcon } from 'lucide-react';
import {
    useEffect,
    useMemo,
    useRef,
    type CSSProperties,
    type ReactNode
} from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Skeleton } from '@/ui/shadcn/skeleton';

import { coverUrl } from './client/neteaseClient';
import type { LyricLine } from './client/types';
import { useLyricsHint } from './lyricsHint';
import { useNeteasePlayer } from './player';
import { TrackArtists, trackTitle } from './player/TrackSummary';

/** 背景用的封面取很小的图再放大：解码便宜，放大 + 模糊后看不出细节。 */
const BACKGROUND_COVER_SIZE = 64;
const DISC_COVER_SIZE = 520;
const SKELETON_WIDTHS = [72, 54, 80, 46, 66, 52];

export type LyricsPageProps = {
    onClose: () => void;
    onOpenArtist: (id: number) => void;
};

/** 系统是否开了「减少动态效果」（读不到时按没开处理）。 */
function prefersReducedMotion(): boolean {
    return (
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
    );
}

/** 当前唱到第几行：最后一个时间不晚于播放位置的行；还没到第一行时是 -1。 */
export function activeLyricIndex(
    lyrics: LyricLine[] | null,
    positionMs: number
): number {
    if (!lyrics || lyrics.length === 0) {
        return -1;
    }
    let active = -1;
    for (let index = 0; index < lyrics.length; index += 1) {
        if (lyrics[index].timeMs > positionMs) {
            break;
        }
        active = index;
    }
    return active;
}

function LyricsSkeleton() {
    return (
        <div
            className="flex min-h-0 flex-1 flex-col gap-3 py-2"
            aria-busy="true"
            data-testid="netease-lyrics-loading"
        >
            {SKELETON_WIDTHS.map((width, index) => (
                <Skeleton
                    key={index}
                    className="h-6 rounded-full"
                    style={{ width: `${width}%` }}
                />
            ))}
        </div>
    );
}

/** 当前行内的逐字高亮：唱过的部分是红色渐变，没唱到的部分保持文字色。 */
function LyricWords({
    line,
    positionMs
}: {
    line: LyricLine;
    positionMs: number;
}) {
    const words = line.words;
    if (!words || words.length === 0) {
        return <>{line.text}</>;
    }
    return (
        <>
            {words.map((word, index) => {
                const progress =
                    word.durationMs > 0
                        ? Math.min(
                              1,
                              Math.max(
                                  0,
                                  (positionMs - word.startMs) / word.durationMs
                              )
                          )
                        : positionMs >= word.startMs
                          ? 1
                          : 0;
                let style: CSSProperties | undefined;
                if (progress >= 1) {
                    style = { color: 'var(--ne-accent)' };
                } else if (progress > 0) {
                    const edge = `${progress * 100}%`;
                    style = {
                        backgroundImage: `linear-gradient(90deg, var(--ne-accent-strong) 0%, var(--ne-accent) ${edge}, var(--ne-text) ${edge})`,
                        backgroundClip: 'text',
                        WebkitBackgroundClip: 'text',
                        color: 'transparent'
                    };
                }
                return (
                    <span
                        key={`${word.startMs}-${index}`}
                        style={style}
                        data-testid={`netease-lyric-word-${index}`}
                        data-progress={Math.round(progress * 100)}
                    >
                        {word.text}
                    </span>
                );
            })}
        </>
    );
}

export function LyricsPage({ onClose, onOpenArtist }: LyricsPageProps) {
    const { t } = useTranslation();
    const { current, playing, positionMs, lyrics, lyricsLoading, seekTo } =
        useNeteasePlayer();
    const listRef = useRef<HTMLDivElement>(null);
    const lineRefs = useRef(new Map<number, HTMLButtonElement>());
    const activeIndex = useMemo(
        () => activeLyricIndex(lyrics, positionMs),
        [lyrics, positionMs]
    );

    // 打开过一次歌词页：播放条上的入口引导动效以后不再出现
    useEffect(() => {
        useLyricsHint.getState().markSeen();
    }, []);

    // 唱到新的一行：把它滚到中间
    useEffect(() => {
        const container = listRef.current;
        const line = lineRefs.current.get(activeIndex);
        if (activeIndex < 0 || !container || !line) {
            return;
        }
        const top = Math.max(
            0,
            line.offsetTop - container.clientHeight / 2 + line.clientHeight / 2
        );
        // 系统开了「减少动态效果」：直接跳到位，不做平滑滚动
        if (prefersReducedMotion()) {
            container.scrollTop = top;
            return;
        }
        if (typeof container.scrollTo === 'function') {
            try {
                container.scrollTo({ top, behavior: 'smooth' });
                return;
            } catch {
                // 不支持平滑滚动：退回直接设位置
            }
        }
        container.scrollTop = top;
    }, [activeIndex]);

    const cover = current?.cover ?? '';
    const backgroundCover = coverUrl(cover, BACKGROUND_COVER_SIZE);
    const discCover = coverUrl(cover, DISC_COVER_SIZE);
    const title = trackTitle(current);

    let body: ReactNode;
    if (!current) {
        body = (
            <div
                className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2"
                data-testid="netease-lyrics-empty"
            >
                <Disc3Icon className="size-10 text-(--ne-text-3)" />
                <p className="text-sm text-(--ne-text)">
                    {t('view.netease_client.lyrics_nothing_playing')}
                </p>
            </div>
        );
    } else {
        let lyricsBody: ReactNode;
        if (lyricsLoading) {
            lyricsBody = <LyricsSkeleton />;
        } else if (!lyrics || lyrics.length === 0) {
            lyricsBody = (
                <div
                    className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2"
                    data-testid="netease-lyrics-none"
                >
                    <MusicIcon className="size-8 text-(--ne-text-3)" />
                    <p className="text-sm text-(--ne-text)">
                        {t('view.netease_music.lyric_empty')}
                    </p>
                    <p className="text-xs text-(--ne-text-2)">
                        {t('view.netease_client.lyrics_empty_hint')}
                    </p>
                </div>
            );
        } else {
            lyricsBody = (
                <div
                    ref={listRef}
                    className="relative min-h-0 flex-1 overflow-y-auto pr-2"
                    data-testid="netease-lyrics-list"
                >
                    {lyrics.map((line, index) => {
                        const active = index === activeIndex;
                        return (
                            <button
                                key={`${line.timeMs}-${index}`}
                                type="button"
                                ref={(element) => {
                                    if (element) {
                                        lineRefs.current.set(index, element);
                                    } else {
                                        lineRefs.current.delete(index);
                                    }
                                }}
                                className={cn(
                                    'flex min-h-[44px] w-full flex-col justify-center rounded-(--ne-radius-control) px-3 py-1 text-left transition-colors hover:bg-(--ne-card-hover)',
                                    active
                                        ? 'text-[16px] font-bold text-(--ne-text)'
                                        : 'text-[14px] text-(--ne-text-2)'
                                )}
                                data-testid={`netease-lyric-line-${index}`}
                                data-active={active ? 'true' : 'false'}
                                onClick={() => seekTo(line.timeMs)}
                            >
                                <span className="leading-snug break-words">
                                    {active ? (
                                        <LyricWords
                                            line={line}
                                            positionMs={positionMs}
                                        />
                                    ) : (
                                        line.text
                                    )}
                                </span>
                                {line.translation ? (
                                    <span
                                        className={cn(
                                            'mt-0.5 text-[12px] leading-snug break-words',
                                            active
                                                ? 'text-(--ne-text-2)'
                                                : 'text-(--ne-text-3)'
                                        )}
                                    >
                                        {line.translation}
                                    </span>
                                ) : null}
                            </button>
                        );
                    })}
                </div>
            );
        }

        body = (
            <div className="flex min-h-0 flex-1 flex-col items-center gap-6 px-6 pb-6 lg:flex-row lg:items-center lg:gap-12 lg:px-10">
                {/* 左：黑胶唱片 */}
                <div className="flex shrink-0 items-center justify-center lg:w-[38%]">
                    <div
                        className="relative size-[180px] rounded-full border-[10px] border-black/85 bg-black/85 shadow-2xl lg:size-[280px]"
                        data-testid="netease-lyrics-disc"
                        data-spinning={playing ? 'true' : 'false'}
                    >
                        {discCover ? (
                            <img
                                src={discCover}
                                alt={title}
                                referrerPolicy="no-referrer"
                                decoding="async"
                                className="size-full animate-spin rounded-full object-cover motion-reduce:animate-none"
                                style={
                                    {
                                        // 一圈 20 秒；暂停时停在当前角度
                                        '--animate-spin':
                                            'spin 20s linear infinite',
                                        animationPlayState: playing
                                            ? 'running'
                                            : 'paused'
                                    } as CSSProperties
                                }
                            />
                        ) : (
                            <div className="flex size-full items-center justify-center rounded-full text-white/40">
                                <Disc3Icon className="size-1/2" />
                            </div>
                        )}
                        <span
                            className="absolute top-1/2 left-1/2 size-8 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/20 bg-(--ne-content)"
                            data-testid="netease-lyrics-disc-hole"
                        />
                    </div>
                </div>

                {/* 右：歌名、歌手、歌词 */}
                <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-3 self-stretch py-2">
                    <div className="flex min-w-0 flex-col gap-1">
                        <h2
                            className="truncate text-[22px] font-bold text-(--ne-text)"
                            data-testid="netease-lyrics-title"
                        >
                            {title || t('view.netease_client.unknown_track')}
                        </h2>
                        <TrackArtists
                            track={current}
                            onOpenArtist={onOpenArtist}
                        />
                    </div>
                    {lyricsBody}
                </div>
            </div>
        );
    }

    return (
        <div
            className="absolute inset-0 z-40 flex flex-col overflow-hidden bg-(--ne-content)"
            data-testid="netease-lyrics-page"
        >
            {/* 背景：封面放大并高斯模糊 + 随主题的半透明遮罩 */}
            {backgroundCover ? (
                <img
                    src={backgroundCover}
                    alt=""
                    aria-hidden="true"
                    referrerPolicy="no-referrer"
                    decoding="async"
                    className="pointer-events-none absolute inset-0 h-full w-full scale-[1.6] object-cover blur-[64px]"
                    data-testid="netease-lyrics-backdrop"
                />
            ) : null}
            <div className="bg-background/65 pointer-events-none absolute inset-0" />

            <div className="relative flex min-h-0 flex-1 flex-col">
                <div className="flex h-14 shrink-0 items-center px-4">
                    <button
                        type="button"
                        className="flex size-9 items-center justify-center rounded-full bg-(--ne-card) text-(--ne-text) transition-colors hover:bg-(--ne-card-hover)"
                        aria-label={t('view.netease_client.lyrics_collapse')}
                        title={t('view.netease_client.lyrics_collapse')}
                        data-testid="netease-lyrics-close"
                        onClick={onClose}
                    >
                        <ChevronDownIcon className="size-5" />
                    </button>
                </div>
                {body}
            </div>
        </div>
    );
}
