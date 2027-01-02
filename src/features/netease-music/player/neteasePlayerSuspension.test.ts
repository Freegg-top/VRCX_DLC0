// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    songUrl: vi.fn(),
    lyricLines: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        neteaseSongUrl: commandMocks.songUrl,
        neteaseLyricLines: commandMocks.lyricLines
    }
}));

vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));

import type { NeteaseTrack } from '../client/types';
import {
    attachNeteasePlayerAudio,
    resetNeteasePlayerForTests,
    resumeNeteasePlayerFromGame,
    suspendNeteasePlayerForGame,
    useNeteasePlayer
} from './neteasePlayerStore';
import { toQueueItems } from './queueUid';

function track(id: number): NeteaseTrack {
    return {
        id,
        name: `歌曲 ${id}`,
        alias: [],
        artists: [{ id: id * 10, name: `歌手 ${id}` }],
        album: { id: id * 100, name: `专辑 ${id}` },
        cover: '',
        durationMs: 180_000,
        fee: 0,
        mvId: 0,
        pop: 0
    };
}

function songUrlResult(id: number) {
    return {
        id,
        url: `http://music.example/${id}.mp3`,
        br: 320_000,
        level: 'exhigh',
        type: 'mp3',
        size: 1024,
        code: 200,
        reason: 'ok',
        freeTrial: null,
        message: null
    };
}

const state = () => useNeteasePlayer.getState();

describe('netease player auto-pause suspension', () => {
    let audio: HTMLAudioElement;
    let detach: () => void;

    beforeEach(() => {
        localStorage.clear();
        vi.clearAllMocks();
        resetNeteasePlayerForTests();
        commandMocks.songUrl.mockImplementation(async (id: number) =>
            songUrlResult(id)
        );
        commandMocks.lyricLines.mockImplementation(async () => ({
            lines: [{ timeMs: 0, text: '第一行', translation: '', words: null }]
        }));
        vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(
            function (this: HTMLMediaElement) {
                Object.defineProperty(this, 'paused', {
                    value: false,
                    configurable: true,
                    writable: true
                });
                this.dispatchEvent(new Event('play'));
                this.dispatchEvent(new Event('playing'));
                return Promise.resolve();
            }
        );
        vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(
            function (this: HTMLMediaElement) {
                Object.defineProperty(this, 'paused', {
                    value: true,
                    configurable: true,
                    writable: true
                });
                this.dispatchEvent(new Event('pause'));
            }
        );
        vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(
            () => undefined
        );
        audio = document.createElement('audio');
        detach = attachNeteasePlayerAudio(audio);
    });

    afterEach(() => {
        detach();
        vi.restoreAllMocks();
    });

    async function playAndWait(id: number) {
        useNeteasePlayer.getState().playTracks([track(id)], 0);
        await vi.waitFor(() => expect(state().playing).toBe(true));
    }

    it('pauses audio, detaches the source, clears lyrics and blocks resume until manually played after game exit', async () => {
        await playAndWait(1);
        await vi.waitFor(() => expect(state().lyrics).not.toBeNull());
        useNeteasePlayer.setState({ positionMs: 42_000 });
        commandMocks.songUrl.mockClear();

        expect(suspendNeteasePlayerForGame()).toBe(true);
        expect(state()).toMatchObject({
            current: expect.objectContaining({ id: 1 }),
            queue: expect.arrayContaining([expect.objectContaining({ id: 1 })]),
            playing: false,
            loading: false,
            lyrics: null,
            lyricsLoading: false,
            positionMs: 42_000
        });
        expect(audio.getAttribute('src')).toBeNull();

        // 暂停期间任何路径都不能重新播放 / 取地址。
        useNeteasePlayer.getState().play();
        useNeteasePlayer.getState().togglePlay();
        await Promise.resolve();
        expect(commandMocks.songUrl).not.toHaveBeenCalled();
        expect(audio.getAttribute('src')).toBeNull();
        expect(state().playing).toBe(false);

        // 退出游戏 / 解除暂停：不自动续播，由用户点「播放」自行开始。
        resumeNeteasePlayerFromGame();
        expect(state().playing).toBe(false);
        expect(audio.getAttribute('src')).toBeNull();

        useNeteasePlayer.getState().play();
        await vi.waitFor(() => expect(state().playing).toBe(true));
        expect(commandMocks.songUrl).toHaveBeenCalledWith(1, 'exhigh');
    });

    it('does not auto-resume and returns false when suspended while already paused', () => {
        const song = track(1);
        useNeteasePlayer.setState({
            queue: toQueueItems([song]),
            index: 0,
            current: song,
            positionMs: 1000
        });

        expect(suspendNeteasePlayerForGame()).toBe(false);
        resumeNeteasePlayerFromGame();
        expect(state().playing).toBe(false);
        expect(state().current?.id).toBe(1);
    });

    it('discards an in-flight song url response that returns after suspension', async () => {
        const deferred: { resolve: ((value: unknown) => void) | null } = {
            resolve: null
        };
        commandMocks.songUrl.mockReturnValueOnce(
            new Promise((resolve) => {
                deferred.resolve = resolve;
            })
        );

        useNeteasePlayer.getState().playTracks([track(1)], 0);
        await vi.waitFor(() => expect(commandMocks.songUrl).toHaveBeenCalled());
        expect(state().loading).toBe(true);

        expect(suspendNeteasePlayerForGame()).toBe(true);
        deferred.resolve?.(songUrlResult(1));
        await Promise.resolve();
        await Promise.resolve();

        expect(audio.getAttribute('src')).toBeNull();
        expect(state().playing).toBe(false);
        expect(state().loading).toBe(false);
    });

    it('ignores lyric lines resolved after suspension and does not fetch while suspended', async () => {
        const deferred: { resolve: ((value: unknown) => void) | null } = {
            resolve: null
        };
        commandMocks.lyricLines.mockReturnValueOnce(
            new Promise((resolve) => {
                deferred.resolve = resolve;
            })
        );
        await playAndWait(1);
        expect(state().lyricsLoading).toBe(true);

        suspendNeteasePlayerForGame();
        deferred.resolve?.({
            lines: [{ timeMs: 0, text: '迟到', translation: '', words: null }]
        });
        await Promise.resolve();
        await Promise.resolve();
        expect(state().lyrics).toBeNull();
        expect(state().lyricsLoading).toBe(false);

        commandMocks.songUrl.mockClear();
        useNeteasePlayer.getState().playTracks([track(2)], 0);
        await Promise.resolve();
        expect(state().current?.id).toBe(2);
        expect(state().playing).toBe(false);
        expect(commandMocks.songUrl).not.toHaveBeenCalled();
    });
});
