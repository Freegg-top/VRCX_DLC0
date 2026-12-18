import {
    MusicIcon,
    PauseIcon,
    PlayIcon,
    SkipBackIcon,
    SkipForwardIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { FadeInImage } from '@/components/media/FadeInImage';
import { copyTextToClipboard } from '@/services/clipboardService';
import { openExternalLink } from '@/services/shellIntegrationService';
import { toast } from '@/services/toastService';
import { useLocalNowPlayingStore } from '@/state/localNowPlayingStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';

import { NowPlayingProgress } from './StatusBarFooterParts';
import { formatDuration } from './statusBarFormat';
import { StatusSegment } from './StatusBarParts';

export function NowPlayingSegment() {
    // 软件自己的播放器（网易云音乐）里有歌时优先显示它，并带上一首 / 播放暂停 / 下一首；
    // 否则显示系统里其它软件正在播放的内容。
    const localTrack = useLocalNowPlayingStore((state) => state.track);
    if (localTrack) {
        return <LocalNowPlayingSegment />;
    }
    return <SystemNowPlayingSegment />;
}

/** 系统媒体会话里正在播放的内容（点击打开链接，右键复制链接）。 */
function SystemNowPlayingSegment() {
    const { t } = useTranslation();
    const url = useRuntimeStore((state) => state.nowPlaying.url);
    const name = useRuntimeStore((state) => state.nowPlaying.name);
    const startedAt = useRuntimeStore((state) => state.nowPlaying.startedAt);
    const position = useRuntimeStore((state) => state.nowPlaying.position);
    const length = useRuntimeStore((state) => state.nowPlaying.length);
    const paused = useRuntimeStore((state) => state.nowPlaying.paused);
    const displayName = useRuntimeStore(
        (state) => state.nowPlaying.displayName
    );
    const thumbnailUrl = useRuntimeStore(
        (state) => state.nowPlaying.thumbnailUrl
    );
    const StateIcon = paused ? PauseIcon : MusicIcon;

    return (
        <StatusSegment
            visible={Boolean(url)}
            icon={<StateIcon className="text-foreground size-3 shrink-0" />}
            label={t('status_bar.now_playing')}
            value={name || url}
            tooltip={
                <div className="flex flex-col gap-1">
                    {thumbnailUrl ? (
                        <FadeInImage
                            src={thumbnailUrl}
                            alt=""
                            className="mb-1 aspect-video w-full rounded-sm object-cover"
                        />
                    ) : null}
                    {name && name !== url ? (
                        <span className="font-medium break-words">{name}</span>
                    ) : null}
                    {displayName ? (
                        <span className="opacity-70">{displayName}</span>
                    ) : null}
                    <span className="break-all opacity-70">{url}</span>
                    <span className="opacity-70">
                        {t('status_bar.now_playing_hint')}
                    </span>
                </div>
            }
            onClick={() => {
                if (!url) {
                    return;
                }
                openExternalLink(url).catch((error: unknown) => {
                    toast.add({
                        type: 'error',
                        title:
                            error instanceof Error
                                ? error.message
                                : t(
                                      'component.app_status_bar.toast.failed_to_open_media_link'
                                  )
                    });
                });
            }}
            onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                if (!url) {
                    return;
                }
                void copyTextToClipboard(url, {
                    successMessage: t(
                        'component.app_status_bar.toast.media_link_copied'
                    ),
                    errorMessage: t(
                        'component.app_status_bar.toast.failed_to_copy_media_link'
                    )
                });
            }}
            className="max-w-96 shrink overflow-hidden"
        >
            <NowPlayingProgress
                formatter={formatDuration}
                nowPlaying={{ startedAt, position, length, paused }}
            />
        </StatusSegment>
    );
}

const CONTROL_BUTTON_CLASS =
    'text-muted-foreground hover:text-muted-foreground h-6 rounded-none';

/** 软件里的网易云播放器正在播放的歌：点歌名回到网易云，旁边的按钮直接控制播放。 */
function LocalNowPlayingSegment() {
    const { t } = useTranslation();
    const track = useLocalNowPlayingStore((state) => state.track);
    const playing = useLocalNowPlayingStore((state) => state.playing);
    const positionMs = useLocalNowPlayingStore((state) => state.positionMs);
    const durationMs = useLocalNowPlayingStore((state) => state.durationMs);
    const api = useLocalNowPlayingStore((state) => state.api);
    if (!track) {
        return null;
    }
    const StateIcon = playing ? PauseIcon : MusicIcon;
    const title = track.artist
        ? `${track.title} - ${track.artist}`
        : track.title;

    return (
        <>
            <StatusSegment
                icon={<StateIcon className="text-foreground size-3 shrink-0" />}
                label={t('status_bar.now_playing')}
                value={title}
                tooltip={
                    <div className="flex flex-col gap-1">
                        {track.cover ? (
                            <img
                                src={track.cover}
                                alt=""
                                referrerPolicy="no-referrer"
                                className="mb-1 aspect-square w-24 rounded-sm object-cover"
                            />
                        ) : null}
                        <span className="font-medium break-words">
                            {track.title}
                        </span>
                        {track.artist ? (
                            <span className="opacity-70">{track.artist}</span>
                        ) : null}
                        <span className="opacity-70">
                            {t('view.netease_client.status_open_hint')}
                        </span>
                    </div>
                }
                onClick={() => {
                    api?.open();
                }}
                testId="status-bar-local-now-playing"
                className="max-w-96 shrink overflow-hidden"
            >
                {durationMs > 0 ? (
                    <span className="text-foreground shrink-0 text-[10px] tabular-nums">
                        {`${formatDuration(positionMs)} / ${formatDuration(durationMs)}`}
                    </span>
                ) : null}
            </StatusSegment>
            {api ? (
                <div
                    className="flex shrink-0 items-center"
                    data-testid="status-bar-local-now-playing-controls"
                >
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t('view.netease_client.player_previous')}
                        title={t('view.netease_client.player_previous')}
                        className={CONTROL_BUTTON_CLASS}
                        onClick={api.previous}
                    >
                        <SkipBackIcon />
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={
                            playing
                                ? t('view.netease_client.player_pause')
                                : t('view.netease_client.player_play')
                        }
                        title={
                            playing
                                ? t('view.netease_client.player_pause')
                                : t('view.netease_client.player_play')
                        }
                        className={CONTROL_BUTTON_CLASS}
                        onClick={api.toggle}
                    >
                        {playing ? <PauseIcon /> : <PlayIcon />}
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t('view.netease_client.player_next')}
                        title={t('view.netease_client.player_next')}
                        className={CONTROL_BUTTON_CLASS}
                        onClick={api.next}
                    >
                        <SkipForwardIcon />
                    </Button>
                </div>
            ) : null}
        </>
    );
}
