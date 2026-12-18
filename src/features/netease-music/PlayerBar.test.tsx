// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NeteaseTrack } from './client/types';

vi.mock('@/platform/tauri/bindings', () => ({
    commands: new Proxy({}, { get: () => vi.fn(() => Promise.resolve(null)) })
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));

vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));

import { useLyricsHint } from './lyricsHint';
import { useNeteasePlayer, type NeteasePlayerState } from './player';
import { resetNeteasePlayerForTests } from './player/neteasePlayerStore';
import { toQueueItems } from './player/queueUid';
import { PlayerBar, type PlayerBarProps } from './PlayerBar';

function track(
    id: number,
    overrides: Partial<NeteaseTrack> = {}
): NeteaseTrack {
    return {
        id,
        name: `歌曲 ${id}`,
        alias: [],
        artists: [
            { id: id * 10, name: `歌手 ${id}` },
            { id: id * 10 + 1, name: `合唱 ${id}` }
        ],
        album: { id: id * 100, name: `专辑 ${id}` },
        cover: `https://img.example/${id}.jpg`,
        durationMs: 180_000,
        fee: 0,
        mvId: 0,
        pop: 0,
        ...overrides
    };
}

const actions = {
    togglePlay: vi.fn(),
    playNext: vi.fn(),
    playPrevious: vi.fn(),
    seekTo: vi.fn(),
    setVolume: vi.fn(),
    setMuted: vi.fn(),
    cycleMode: vi.fn()
};

function setup(
    state: Partial<NeteasePlayerState> = {},
    props: Partial<PlayerBarProps> = {}
) {
    useNeteasePlayer.setState({ ...actions, ...state });
    const handlers = {
        onOpenLyrics: vi.fn(),
        onOpenArtist: vi.fn(),
        onQueueOpenChange: vi.fn(),
        onCommentsOpenChange: vi.fn(),
        onOpenGenerateLink: vi.fn()
    };
    render(
        <PlayerBar
            queueOpen={false}
            commentsOpen={false}
            {...handlers}
            {...props}
        />
    );
    return handlers;
}

function playingState(overrides: Partial<NeteasePlayerState> = {}) {
    const current = track(1);
    return {
        queue: toQueueItems([current, track(2)]),
        index: 0,
        current,
        durationMs: 180_000,
        positionMs: 30_000,
        ...overrides
    };
}

describe('PlayerBar', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.clearAllMocks();
        resetNeteasePlayerForTests();
        useLyricsHint.setState({ seen: false });
    });

    afterEach(() => {
        cleanup();
    });

    it('shows an empty state when nothing is playing', () => {
        setup();

        expect(screen.getByTestId('netease-player-empty').textContent).toBe(
            'view.netease_client.player_nothing_playing'
        );
        expect(screen.queryByTestId('netease-player-title')).toBeNull();
        expect(
            (screen.getByTestId('netease-player-toggle') as HTMLButtonElement)
                .disabled
        ).toBe(true);
        expect(
            (screen.getByTestId('netease-player-cover') as HTMLButtonElement)
                .disabled
        ).toBe(true);
        expect(
            (screen.getByTestId('netease-player-next') as HTMLButtonElement)
                .disabled
        ).toBe(true);
        expect(
            (screen.getByTestId('netease-player-previous') as HTMLButtonElement)
                .disabled
        ).toBe(true);
        expect(screen.getByTestId('netease-player-position').textContent).toBe(
            '0:00'
        );
    });

    it('shows the song, opens the lyrics page and the artist page', async () => {
        const user = userEvent.setup();
        const handlers = setup(playingState({ playing: true }));

        expect(screen.getByTestId('netease-player-title').textContent).toBe(
            '歌曲 1'
        );
        expect(
            screen.getByTestId('netease-track-artists').textContent
        ).toContain('歌手 1');
        // 封面按两倍尺寸取图，并且不带 referrer
        const cover = screen
            .getByTestId('netease-track-cover')
            .querySelector('img');
        expect(cover?.getAttribute('src')).toBe(
            'https://img.example/1.jpg?param=104y104'
        );
        expect(cover?.getAttribute('referrerpolicy')).toBe('no-referrer');
        expect(cover?.getAttribute('loading')).toBe('lazy');

        await user.click(screen.getByTestId('netease-player-cover'));
        expect(handlers.onOpenLyrics).toHaveBeenCalledTimes(1);

        await user.click(screen.getByTestId('netease-player-lyrics'));
        expect(handlers.onOpenLyrics).toHaveBeenCalledTimes(2);

        await user.click(screen.getByTestId('netease-track-artist-11'));
        expect(handlers.onOpenArtist).toHaveBeenCalledWith(11);
    });

    it('marks the song name red while playing and toggles playback', async () => {
        const user = userEvent.setup();
        setup(playingState({ playing: true }));

        expect(screen.getByTestId('netease-player-title').className).toContain(
            'text-(--ne-accent-text)'
        );
        expect(
            screen
                .getByTestId('netease-player-toggle')
                .getAttribute('aria-label')
        ).toBe('view.netease_client.player_pause');

        await user.click(screen.getByTestId('netease-player-toggle'));
        expect(actions.togglePlay).toHaveBeenCalledTimes(1);
    });

    it('shows a spinner in the play button while loading', () => {
        setup(playingState({ loading: true }));

        expect(screen.getByTestId('netease-player-loading')).toBeTruthy();
    });

    it('shows why the song cannot be played next to the song name', () => {
        setup(playingState({ error: '需要 VIP 才能播放' }));

        expect(screen.getByTestId('netease-player-error').textContent).toBe(
            '需要 VIP 才能播放'
        );
    });

    it('cycles the play mode and skips between songs', async () => {
        const user = userEvent.setup();
        setup(playingState({ mode: 'shuffle' }));

        await user.click(screen.getByTestId('netease-player-mode'));
        expect(actions.cycleMode).toHaveBeenCalledTimes(1);
        expect(
            screen.getByTestId('netease-player-mode').getAttribute('aria-label')
        ).toBe('view.netease_client.player_mode_shuffle');

        await user.click(screen.getByTestId('netease-player-next'));
        expect(actions.playNext).toHaveBeenCalledTimes(1);
        await user.click(screen.getByTestId('netease-player-previous'));
        expect(actions.playPrevious).toHaveBeenCalledTimes(1);
    });

    it('seeks with the keyboard and with a click on the progress bar', () => {
        setup(playingState());

        const slider = screen.getByTestId('netease-player-progress');
        expect(slider.getAttribute('aria-valuenow')).toBe('30000');
        expect(slider.getAttribute('aria-valuemax')).toBe('180000');
        expect(screen.getByTestId('netease-player-position').textContent).toBe(
            '0:30'
        );
        expect(screen.getByTestId('netease-player-duration').textContent).toBe(
            '3:00'
        );

        fireEvent.keyDown(slider, { key: 'ArrowRight' });
        expect(actions.seekTo).toHaveBeenLastCalledWith(35_000);
        fireEvent.keyDown(slider, { key: 'End' });
        expect(actions.seekTo).toHaveBeenLastCalledWith(180_000);

        // 点在轨道一半的位置
        slider.getBoundingClientRect = () =>
            ({
                left: 0,
                top: 0,
                right: 200,
                bottom: 20,
                width: 200,
                height: 20,
                x: 0,
                y: 0,
                toJSON: () => ({})
            }) as DOMRect;
        fireEvent.pointerDown(slider, {
            clientX: 100,
            button: 0,
            pointerId: 1,
            pointerType: 'mouse'
        });
        fireEvent.pointerUp(slider, { clientX: 100, pointerId: 1 });
        expect(actions.seekTo).toHaveBeenLastCalledWith(90_000);
    });

    it('toggles mute and changes the volume', () => {
        setup(playingState({ volume: 40 }));

        fireEvent.click(screen.getByTestId('netease-player-mute'));
        expect(actions.setMuted).toHaveBeenLastCalledWith(true);

        const volume = screen.getByTestId('netease-player-volume');
        expect(volume.getAttribute('aria-valuenow')).toBe('40');
        fireEvent.keyDown(volume, { key: 'ArrowLeft' });
        expect(actions.setVolume).toHaveBeenLastCalledWith(35);
    });

    it('opens the queue panel and the comments drawer', async () => {
        const user = userEvent.setup();
        const handlers = setup(playingState(), {
            queueOpen: true,
            commentsOpen: false
        });

        expect(
            screen
                .getByTestId('netease-player-queue')
                .getAttribute('aria-pressed')
        ).toBe('true');
        await user.click(screen.getByTestId('netease-player-queue'));
        expect(handlers.onQueueOpenChange).toHaveBeenCalledWith(false);

        await user.click(screen.getByTestId('netease-player-comments'));
        expect(handlers.onCommentsOpenChange).toHaveBeenCalledWith(true);
    });

    it('only shows the VRChat link button when a handler is given', async () => {
        const user = userEvent.setup();
        const handlers = setup(playingState());

        await user.click(screen.getByTestId('netease-player-vrchat-link'));
        expect(handlers.onOpenGenerateLink).toHaveBeenCalledTimes(1);

        cleanup();
        setup(playingState(), { onOpenGenerateLink: undefined });
        expect(screen.queryByTestId('netease-player-vrchat-link')).toBeNull();
    });

    it('hints at the lyrics entry until the lyrics page has been opened once', async () => {
        const user = userEvent.setup();
        const handlers = setup(playingState({ playing: true }));

        // 有歌在播、还没打开过歌词页：歌词按钮和封面上各有一圈引导光环
        const lyricsHint = screen.getByTestId('netease-player-lyrics-hint');
        expect(lyricsHint.className).toContain('animate-[ne-lyrics-breathe');
        expect(lyricsHint.className).toContain('motion-reduce:animate-none');
        // 光环不接收点击，入口照常能点
        expect(lyricsHint.className).toContain('pointer-events-none');
        const coverHint = screen.getByTestId('netease-player-cover-hint');
        expect(coverHint.className).toContain('animate-[ne-cover-breathe');
        expect(coverHint.className).toContain('motion-reduce:animate-none');
        expect(
            screen
                .getByTestId('netease-player-lyrics')
                .querySelector('svg')
                ?.getAttribute('class')
        ).toContain('motion-reduce:animate-none');

        await user.click(screen.getByTestId('netease-player-lyrics'));
        expect(handlers.onOpenLyrics).toHaveBeenCalledTimes(1);

        // 打开过一次歌词页之后：引导动效不再出现，只剩普通的悬停反馈
        act(() => {
            useLyricsHint.getState().markSeen();
        });
        expect(screen.queryByTestId('netease-player-lyrics-hint')).toBeNull();
        expect(screen.queryByTestId('netease-player-cover-hint')).toBeNull();
        expect(localStorage.getItem('VRCX_0_LyricsHintSeen')).toBe('1');
    });

    it('does not hint at the lyrics entry when nothing is playing', () => {
        setup();

        expect(screen.queryByTestId('netease-player-lyrics-hint')).toBeNull();
        expect(screen.queryByTestId('netease-player-cover-hint')).toBeNull();
    });
});
