// 底部播放条（76px）：封面 歌名/歌手 | 控制 进度 | 音量 评论 列表 歌词。
//
// 受控组件：状态全部来自 `useNeteasePlayer()`，按钮直接调 store 的动作；
// 队列面板、评论抽屉、歌词页、歌手页由外层决定，所以走属性。
//
// 高度、顶部分隔线、向上的轻阴影由外层容器给（外壳的 `playerBar` 槽已经有），
// 这里只管内部三栏的布局，所以根元素是 `h-full`。
//
// 评论抽屉的入口选了「一个小按钮」（放在右侧控制组里），没有做成歌名上的右键：
// 按钮更容易被发现，键盘也能聚焦。

import {
    Link2Icon,
    ListMusicIcon,
    MessageSquareTextIcon,
    MicVocalIcon,
    PauseIcon,
    PlayIcon,
    Repeat1Icon,
    RepeatIcon,
    ShuffleIcon,
    SkipBackIcon,
    SkipForwardIcon,
    Volume1Icon,
    Volume2Icon,
    VolumeXIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { useListeningTogether } from '@/features/party/group/ui/useGroupListenState';
import { cn } from '@/lib/utils';
import { Spinner } from '@/ui/shadcn/spinner';

import { useLyricsHint } from './lyricsHint';
import { formatDurationMs } from './neteaseTheme';
import { useNeteasePlayer, type PlayMode } from './player';
import { NeSlider } from './player/NeSlider';
import { TrackArtists, TrackCover, trackTitle } from './player/TrackSummary';

const MODE_ICON: Record<PlayMode, typeof RepeatIcon> = {
    loop: RepeatIcon,
    one: Repeat1Icon,
    shuffle: ShuffleIcon
};

const MODE_LABEL_KEY: Record<PlayMode, string> = {
    loop: 'view.netease_client.player_mode_loop',
    one: 'view.netease_client.player_mode_one',
    shuffle: 'view.netease_client.player_mode_shuffle'
};

/** 进度条用键盘每次跳 5 秒。 */
const SEEK_STEP_MS = 5000;

const ICON_BUTTON_CLASS =
    'flex size-8 shrink-0 items-center justify-center rounded-full text-(--ne-text-2) transition-colors hover:bg-(--ne-card-hover) hover:text-(--ne-text) disabled:pointer-events-none disabled:opacity-40';

// 歌词入口的引导动效（只在用户没打开过歌词页、且有歌在播时出现）：
// 歌词按钮上一圈呼吸的光环 + 图标轻微明暗，封面上一圈更慢更淡的光环。
// 只动 opacity / transform，不改布局；光环不接收点击。动效本身用 Tailwind 的
// `animate-[...]` 类（和 `motion-reduce:animate-none` 同一层，系统开了「减少动态效果」时能压住）。
const LYRICS_HINT_STYLE = `
@keyframes ne-lyrics-breathe {
    0%, 100% { opacity: 0; transform: scale(0.86); }
    50% { opacity: 0.65; transform: scale(1); }
}
@keyframes ne-lyrics-shimmer {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.55; }
}
@keyframes ne-cover-breathe {
    0%, 100% { opacity: 0; }
    50% { opacity: 0.5; }
}
`;

const LYRICS_HINT_RING_CLASS =
    'pointer-events-none absolute inset-0 rounded-full border border-(--ne-accent) opacity-0 animate-[ne-lyrics-breathe_2.4s_ease-in-out_infinite] motion-reduce:animate-none';
const LYRICS_HINT_ICON_CLASS =
    'animate-[ne-lyrics-shimmer_2.4s_ease-in-out_infinite] motion-reduce:animate-none';
const COVER_HINT_RING_CLASS =
    'pointer-events-none absolute -inset-[3px] rounded-[13px] border border-(--ne-accent) opacity-0 animate-[ne-cover-breathe_3.2s_ease-in-out_infinite] motion-reduce:animate-none';

export type PlayerBarProps = {
    /** 打开歌词页（点封面或「歌词」按钮）。 */
    onOpenLyrics: () => void;
    /** 点歌手名：打开歌手页。 */
    onOpenArtist: (id: number) => void;
    queueOpen: boolean;
    onQueueOpenChange: (open: boolean) => void;
    commentsOpen: boolean;
    onCommentsOpenChange: (open: boolean) => void;
    /** 可选：给当前播放的歌生成 VRChat 播放链接（顶栏也有同一个入口）。 */
    onOpenGenerateLink?: () => void;
};

export function PlayerBar({
    onOpenLyrics,
    onOpenArtist,
    queueOpen,
    onQueueOpenChange,
    commentsOpen,
    onCommentsOpenChange,
    onOpenGenerateLink
}: PlayerBarProps) {
    const { t } = useTranslation();
    const {
        current,
        playing,
        loading,
        positionMs,
        durationMs,
        mode,
        volume,
        muted,
        error,
        queue,
        togglePlay,
        playNext,
        playPrevious,
        seekTo,
        setVolume,
        setMuted,
        cycleMode
    } = useNeteasePlayer();

    const title = trackTitle(current);
    // 我正在和频道里的大家一起听（普通频道或群组频道）：歌名旁边挂一枚红色描边小标签。
    const listeningTogether = useListeningTogether();
    const ModeIcon = MODE_ICON[mode];
    const VolumeIcon =
        muted || volume === 0
            ? VolumeXIcon
            : volume < 50
              ? Volume1Icon
              : Volume2Icon;
    const modeLabel = t(MODE_LABEL_KEY[mode]);
    // 歌词入口的引导：用户打开过一次歌词页之后就收掉（见 `lyricsHint.ts`）
    const lyricsHintSeen = useLyricsHint((state) => state.seen);
    const showLyricsHint = current !== null && !lyricsHintSeen;

    return (
        <div
            className="flex h-full w-full items-center gap-3 px-4"
            data-testid="netease-player-bar"
        >
            {showLyricsHint ? <style>{LYRICS_HINT_STYLE}</style> : null}
            {/* 左：封面 + 歌名 / 歌手 */}
            <div className="flex min-w-0 basis-[30%] items-center gap-3">
                <button
                    type="button"
                    disabled={!current}
                    className="relative shrink-0 rounded-(--ne-radius-cover) transition-transform outline-none hover:scale-105 focus-visible:ring-2 focus-visible:ring-(--ne-accent) disabled:pointer-events-none"
                    aria-label={t('view.netease_client.player_open_lyrics')}
                    data-testid="netease-player-cover"
                    onClick={onOpenLyrics}
                >
                    <TrackCover
                        cover={current?.cover ?? ''}
                        alt={title}
                        pixelSize={104}
                        className="size-[52px]"
                    />
                    {showLyricsHint ? (
                        <span
                            aria-hidden="true"
                            data-testid="netease-player-cover-hint"
                            className={COVER_HINT_RING_CLASS}
                        />
                    ) : null}
                </button>
                {current ? (
                    <div className="flex min-w-0 flex-col gap-0.5">
                        <div className="flex min-w-0 items-center gap-2">
                            <span
                                className={cn(
                                    'min-w-0 truncate text-sm',
                                    playing
                                        ? 'text-(--ne-accent-text)'
                                        : 'text-(--ne-text)'
                                )}
                                data-testid="netease-player-title"
                            >
                                {title ||
                                    t('view.netease_client.unknown_track')}
                            </span>
                            {listeningTogether ? (
                                <span
                                    className="inline-flex h-[18px] shrink-0 items-center rounded-full border border-(--ne-accent)/55 px-1.5 text-[10.5px] leading-4 text-(--ne-accent)"
                                    data-testid="netease-player-listen-tag"
                                >
                                    {t('view.channel.netease.listening_tag')}
                                </span>
                            ) : null}
                            {error ? (
                                <span
                                    className="max-w-[60%] min-w-0 shrink-0 truncate text-xs text-(--ne-text-2)"
                                    title={error}
                                    data-testid="netease-player-error"
                                >
                                    {error}
                                </span>
                            ) : null}
                        </div>
                        <TrackArtists
                            track={current}
                            onOpenArtist={onOpenArtist}
                            className="max-[900px]:hidden"
                        />
                    </div>
                ) : (
                    <span
                        className="truncate text-sm text-(--ne-text-2)"
                        data-testid="netease-player-empty"
                    >
                        {t('view.netease_client.player_nothing_playing')}
                    </span>
                )}
            </div>

            {/* 中：控制 + 进度 */}
            <div className="flex min-w-0 basis-[40%] flex-col items-center gap-0.5">
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        className={ICON_BUTTON_CLASS}
                        title={modeLabel}
                        aria-label={modeLabel}
                        data-testid="netease-player-mode"
                        onClick={cycleMode}
                    >
                        <ModeIcon className="size-4" />
                    </button>
                    <button
                        type="button"
                        className={ICON_BUTTON_CLASS}
                        disabled={queue.length === 0}
                        aria-label={t('view.netease_client.player_previous')}
                        data-testid="netease-player-previous"
                        onClick={playPrevious}
                    >
                        <SkipBackIcon className="size-5" />
                    </button>
                    <button
                        type="button"
                        className="flex size-10 shrink-0 items-center justify-center rounded-full border border-(--ne-accent) text-(--ne-accent) transition-colors hover:bg-(--ne-accent) hover:text-white disabled:pointer-events-none disabled:opacity-40"
                        disabled={!current}
                        aria-label={t(
                            playing
                                ? 'view.netease_client.player_pause'
                                : 'view.netease_client.player_play'
                        )}
                        data-testid="netease-player-toggle"
                        onClick={togglePlay}
                    >
                        {loading ? (
                            <Spinner
                                className="size-4"
                                aria-label={t(
                                    'view.netease_client.player_loading'
                                )}
                                data-testid="netease-player-loading"
                            />
                        ) : playing ? (
                            <PauseIcon className="size-5 fill-current" />
                        ) : (
                            <PlayIcon className="size-5 fill-current" />
                        )}
                    </button>
                    <button
                        type="button"
                        className={ICON_BUTTON_CLASS}
                        disabled={queue.length === 0}
                        aria-label={t('view.netease_client.player_next')}
                        data-testid="netease-player-next"
                        onClick={playNext}
                    >
                        <SkipForwardIcon className="size-5" />
                    </button>
                </div>
                <div className="flex w-full max-w-[560px] items-center gap-2">
                    <span
                        className="w-9 shrink-0 text-right text-xs text-(--ne-text-2) tabular-nums"
                        data-testid="netease-player-position"
                    >
                        {formatDurationMs(positionMs)}
                    </span>
                    <NeSlider
                        value={positionMs}
                        max={durationMs}
                        step={SEEK_STEP_MS}
                        disabled={!current}
                        label={t('view.netease_client.player_progress')}
                        valueText={`${formatDurationMs(positionMs)} / ${formatDurationMs(durationMs)}`}
                        onCommit={seekTo}
                        className="min-w-0 flex-1"
                        testId="netease-player-progress"
                    />
                    <span
                        className="w-9 shrink-0 text-xs text-(--ne-text-2) tabular-nums"
                        data-testid="netease-player-duration"
                    >
                        {formatDurationMs(durationMs)}
                    </span>
                </div>
            </div>

            {/* 右：音量 评论 列表 歌词 VRChat 链接 */}
            <div className="flex min-w-0 basis-[30%] items-center justify-end gap-1">
                <button
                    type="button"
                    className={ICON_BUTTON_CLASS}
                    aria-label={t(
                        muted
                            ? 'view.netease_client.player_unmute'
                            : 'view.netease_client.player_mute'
                    )}
                    data-testid="netease-player-mute"
                    onClick={() => setMuted(!muted)}
                >
                    <VolumeIcon className="size-4" />
                </button>
                <NeSlider
                    value={volume}
                    max={100}
                    step={5}
                    label={t('view.netease_client.player_volume')}
                    valueText={`${volume}`}
                    onInput={setVolume}
                    onCommit={setVolume}
                    className="w-[100px] shrink-0 max-[900px]:hidden"
                    testId="netease-player-volume"
                />
                <button
                    type="button"
                    className={cn(
                        ICON_BUTTON_CLASS,
                        commentsOpen && 'text-(--ne-accent-text)'
                    )}
                    disabled={!current}
                    aria-pressed={commentsOpen}
                    aria-label={t('view.netease_client.player_comments')}
                    title={t('view.netease_client.player_comments')}
                    data-testid="netease-player-comments"
                    onClick={() => onCommentsOpenChange(!commentsOpen)}
                >
                    <MessageSquareTextIcon className="size-4" />
                </button>
                <button
                    type="button"
                    className={cn(
                        ICON_BUTTON_CLASS,
                        queueOpen && 'text-(--ne-accent-text)'
                    )}
                    aria-pressed={queueOpen}
                    aria-label={t('view.netease_client.player_queue')}
                    title={t('view.netease_client.player_queue')}
                    data-testid="netease-player-queue"
                    onClick={() => onQueueOpenChange(!queueOpen)}
                >
                    <ListMusicIcon className="size-4" />
                </button>
                <button
                    type="button"
                    className={cn(
                        ICON_BUTTON_CLASS,
                        'relative',
                        showLyricsHint && 'text-(--ne-accent-text)'
                    )}
                    disabled={!current}
                    aria-label={t('view.netease_client.player_lyrics')}
                    title={t('view.netease_client.player_lyrics')}
                    data-testid="netease-player-lyrics"
                    onClick={onOpenLyrics}
                >
                    {showLyricsHint ? (
                        <span
                            aria-hidden="true"
                            data-testid="netease-player-lyrics-hint"
                            className={LYRICS_HINT_RING_CLASS}
                        />
                    ) : null}
                    <MicVocalIcon
                        className={cn(
                            'size-4',
                            showLyricsHint && LYRICS_HINT_ICON_CLASS
                        )}
                    />
                </button>
                {onOpenGenerateLink ? (
                    <button
                        type="button"
                        className="flex h-8 shrink-0 items-center gap-1.5 rounded-(--ne-radius-pill) border border-(--ne-border) px-2.5 text-xs text-(--ne-text-2) transition-colors hover:bg-(--ne-card-hover) hover:text-(--ne-text) disabled:pointer-events-none disabled:opacity-40"
                        disabled={!current}
                        aria-label={t('view.netease_client.player_vrchat_link')}
                        title={t('view.netease_client.player_vrchat_link')}
                        data-testid="netease-player-vrchat-link"
                        onClick={onOpenGenerateLink}
                    >
                        <Link2Icon className="size-3.5" />
                        <span className="max-[900px]:hidden">
                            {t('view.netease_client.player_vrchat_link')}
                        </span>
                    </button>
                ) : null}
            </div>
        </div>
    );
}
