// 播放宿主：整个应用里只挂载一次。
//
// 自己不画界面，只创建一个隐藏的 `<audio>` 交给播放核心，并负责把播放状态同步给
// 系统媒体控制（媒体键 / 系统播放浮窗 / 蓝牙耳机按键），以及接收系统发来的动作。

import { useEffect, useRef } from 'react';

import {
    clearMediaSession,
    coverUrl,
    onMediaSessionAction,
    updateMediaPlayback,
    updateMediaSession
} from '../client/neteaseClient';
import type { MediaSessionAction } from '../client/types';
import { joinArtistNames } from '../neteaseTheme';
import {
    attachNeteasePlayerAudio,
    ensureNeteaseLyrics,
    useNeteasePlayer
} from './neteasePlayerStore';

/** 播放中每隔这么久把播放状态与进度同步给系统一次。 */
const PLAYBACK_SYNC_INTERVAL_MS = 5000;
/** 系统浮窗里的封面用这个尺寸。 */
const MEDIA_COVER_SIZE = 512;

/** 媒体控制调用失败（命令不存在 / 系统不支持）时忽略，不能影响播放。 */
function quiet(run: () => Promise<void>): void {
    try {
        void run().catch(() => undefined);
    } catch {
        // 忽略
    }
}

function handleMediaAction(
    action: MediaSessionAction,
    positionMs: number | null
): void {
    const player = useNeteasePlayer.getState();
    switch (action) {
        case 'play':
            player.play();
            break;
        case 'pause':
        case 'stop':
            player.pause();
            break;
        case 'toggle':
            player.togglePlay();
            break;
        case 'next':
            player.playNext();
            break;
        case 'previous':
            player.playPrevious();
            break;
        case 'seekTo':
            if (positionMs !== null) {
                player.seekTo(positionMs);
            }
            break;
    }
}

export function NeteasePlayerHost() {
    const audioRef = useRef<HTMLAudioElement>(null);
    const current = useNeteasePlayer((state) => state.current);
    const playing = useNeteasePlayer((state) => state.playing);

    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) {
            return;
        }
        const detach = attachNeteasePlayerAudio(audio);
        // 订阅是异步的：万一卸载发生在订阅完成之前，取消函数还没拿到，
        // 旧的处理函数会一直留着。用 active 标记让旧的处理函数变成空操作。
        let active = true;
        const off = onMediaSessionAction((action, positionMs) => {
            if (active) {
                handleMediaAction(action, positionMs);
            }
        });
        // 恢复出来的队列还没有歌词：补取一次
        ensureNeteaseLyrics();
        return () => {
            active = false;
            off();
            detach();
        };
    }, []);

    // 当前歌曲变化：把标题 / 歌手 / 专辑 / 封面 / 时长交给系统；队列为空时清掉
    useEffect(() => {
        if (!current) {
            quiet(() => clearMediaSession());
            return;
        }
        const state = useNeteasePlayer.getState();
        const artist = joinArtistNames(
            current.artists.map((item) => item.name)
        );
        quiet(() =>
            updateMediaSession({
                title: current.name,
                artist: artist || null,
                album: current.album.name || null,
                coverUrl: coverUrl(current.cover, MEDIA_COVER_SIZE) || null,
                durationMs: state.durationMs || current.durationMs || null,
                positionMs: state.positionMs,
                playing: state.playing
            })
        );
    }, [current]);

    // 播放 / 暂停变化
    useEffect(() => {
        if (!current) {
            return;
        }
        const state = useNeteasePlayer.getState();
        quiet(() => updateMediaPlayback(state.playing, state.positionMs));
    }, [current, playing]);

    // 每隔 5 秒同步一次进度（暂停时的拖动也能跟上）
    useEffect(() => {
        if (!current) {
            return;
        }
        const timer = setInterval(() => {
            const state = useNeteasePlayer.getState();
            quiet(() => updateMediaPlayback(state.playing, state.positionMs));
        }, PLAYBACK_SYNC_INTERVAL_MS);
        return () => clearInterval(timer);
    }, [current]);

    return (
        // oxlint-disable-next-line jsx-a11y/media-has-caption -- 歌词在歌词页里显示，音频直链没有字幕轨可给
        <audio
            ref={audioRef}
            preload="auto"
            className="hidden"
            data-testid="netease-player-audio"
        />
    );
}
