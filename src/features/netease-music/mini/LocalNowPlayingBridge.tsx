// 把网易云播放器的状态同步给底栏的「正在播放」：离开网易云页面后，
// 在软件的任何界面都能看到正在播放的歌，并且能直接暂停、切歌、点回网易云。
//
// 挂在应用层（`GlobalHosts`），和播放核心同生命周期。

import { useEffect } from 'react';
import { useNavigate } from 'react-router';

import { useLocalNowPlayingStore } from '@/state/localNowPlayingStore';

import { joinArtistNames } from '../neteaseTheme';
import { useNeteasePlayer } from '../player';

/** 进度同步到桥的频率：底栏只需要秒级精度。 */
const PROGRESS_SYNC_INTERVAL_MS = 1000;

export function LocalNowPlayingBridge() {
    const navigate = useNavigate();

    useEffect(() => {
        const bridge = useLocalNowPlayingStore;
        bridge.getState().setApi({
            toggle: () => {
                useNeteasePlayer.getState().togglePlay();
            },
            next: () => {
                useNeteasePlayer.getState().playNext();
            },
            previous: () => {
                useNeteasePlayer.getState().playPrevious();
            },
            open: () => {
                navigate('/netease-music');
            }
        });

        const syncTrack = () => {
            const player = useNeteasePlayer.getState();
            const track = player.current;
            bridge.getState().setTrack(
                track
                    ? {
                          title: track.name,
                          artist: joinArtistNames(
                              track.artists.map((artist) => artist.name)
                          ),
                          cover: track.cover || null
                      }
                    : null
            );
            bridge.getState().setPlaying(player.playing);
        };
        const syncProgress = () => {
            const player = useNeteasePlayer.getState();
            bridge.getState().setProgress(player.positionMs, player.durationMs);
        };

        let lastProgressAt = 0;
        const unsubscribe = useNeteasePlayer.subscribe((state, previous) => {
            if (
                state.current !== previous.current ||
                state.playing !== previous.playing
            ) {
                syncTrack();
            }
            if (
                state.positionMs !== previous.positionMs ||
                state.durationMs !== previous.durationMs
            ) {
                const now = Date.now();
                if (now - lastProgressAt >= PROGRESS_SYNC_INTERVAL_MS) {
                    lastProgressAt = now;
                    syncProgress();
                }
            }
        });
        syncTrack();
        syncProgress();

        return () => {
            unsubscribe();
            bridge.getState().setApi(null);
            bridge.getState().setTrack(null);
        };
    }, [navigate]);

    return null;
}
