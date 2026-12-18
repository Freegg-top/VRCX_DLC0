// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LyricLine, NeteaseTrack } from './client/types';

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
import { LyricsPage } from './LyricsPage';
import { useNeteasePlayer, type NeteasePlayerState } from './player';
import { resetNeteasePlayerForTests } from './player/neteasePlayerStore';
import { toQueueItems } from './player/queueUid';

function track(overrides: Partial<NeteaseTrack> = {}): NeteaseTrack {
    return {
        id: 1,
        name: '晴天',
        alias: [],
        artists: [{ id: 10, name: '周杰伦' }],
        album: { id: 100, name: '叶惠美' },
        cover: 'https://img.example/1.jpg',
        durationMs: 180_000,
        fee: 0,
        mvId: 0,
        pop: 0,
        ...overrides
    };
}

function line(
    timeMs: number,
    text: string,
    overrides: Partial<LyricLine> = {}
): LyricLine {
    return { timeMs, text, translation: '', words: null, ...overrides };
}

const actions = { seekTo: vi.fn() };

function setup(state: Partial<NeteasePlayerState> = {}) {
    useNeteasePlayer.setState({ ...actions, ...state });
    const onClose = vi.fn();
    const onOpenArtist = vi.fn();
    render(<LyricsPage onClose={onClose} onOpenArtist={onOpenArtist} />);
    return { onClose, onOpenArtist };
}

describe('LyricsPage', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.clearAllMocks();
        resetNeteasePlayerForTests();
        useLyricsHint.setState({ seen: false });
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('remembers that the lyrics page has been opened', () => {
        setup({ current: track(), lyrics: [], lyricsLoading: false });

        // 播放条上的入口引导动效以后不再出现
        expect(useLyricsHint.getState().seen).toBe(true);
        expect(localStorage.getItem('VRCX_0_LyricsHintSeen')).toBe('1');
    });

    it('shows a hint when nothing is playing', () => {
        setup();

        expect(
            screen.getByTestId('netease-lyrics-empty').textContent
        ).toContain('view.netease_client.lyrics_nothing_playing');
        expect(screen.queryByTestId('netease-lyrics-list')).toBeNull();
    });

    it('shows a skeleton while the lyrics are loading', () => {
        setup({ current: track(), lyricsLoading: true, lyrics: null });

        expect(screen.getByTestId('netease-lyrics-loading')).toBeTruthy();
        expect(screen.queryByTestId('netease-lyrics-list')).toBeNull();
    });

    it('shows an empty state when the song has no lyrics', () => {
        setup({ current: track(), lyrics: [], lyricsLoading: false });

        expect(screen.getByTestId('netease-lyrics-none').textContent).toContain(
            'view.netease_music.lyric_empty'
        );
    });

    it('highlights the current line, shows translations and jumps on click', async () => {
        const user = userEvent.setup();
        const lyrics = [
            line(0, '第一行'),
            line(10_000, '第二行', { translation: 'Second line' }),
            line(20_000, '第三行')
        ];
        const { onClose, onOpenArtist } = setup({
            current: track(),
            queue: toQueueItems([track()]),
            index: 0,
            lyrics,
            positionMs: 12_000,
            playing: true
        });

        expect(screen.getByTestId('netease-lyrics-title').textContent).toBe(
            '晴天'
        );
        expect(
            screen
                .getByTestId('netease-lyric-line-0')
                .getAttribute('data-active')
        ).toBe('false');
        const active = screen.getByTestId('netease-lyric-line-1');
        expect(active.getAttribute('data-active')).toBe('true');
        expect(active.className).toContain('font-bold');
        expect(active.textContent).toContain('Second line');
        expect(
            screen
                .getByTestId('netease-lyric-line-2')
                .getAttribute('data-active')
        ).toBe('false');

        // 唱片跟着播放状态转
        expect(
            screen
                .getByTestId('netease-lyrics-disc')
                .getAttribute('data-spinning')
        ).toBe('true');
        expect(screen.getByTestId('netease-lyrics-disc-hole')).toBeTruthy();
        // 背景用的是小图放大 + 模糊
        expect(
            screen.getByTestId('netease-lyrics-backdrop').getAttribute('src')
        ).toBe('https://img.example/1.jpg?param=64y64');

        await user.click(screen.getByTestId('netease-lyric-line-2'));
        expect(actions.seekTo).toHaveBeenCalledWith(20_000);

        await user.click(screen.getByTestId('netease-track-artist-10'));
        expect(onOpenArtist).toHaveBeenCalledWith(10);

        await user.click(screen.getByTestId('netease-lyrics-close'));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('pauses the disc rotation while paused', () => {
        setup({
            current: track(),
            lyrics: [line(0, '第一行')],
            playing: false
        });

        expect(
            screen
                .getByTestId('netease-lyrics-disc')
                .getAttribute('data-spinning')
        ).toBe('false');
    });

    it('highlights word by word inside the current line', () => {
        const lyrics = [
            line(10_000, '故事的小黄花', {
                words: [
                    { startMs: 10_000, durationMs: 1000, text: '故事' },
                    { startMs: 12_000, durationMs: 2000, text: '的小黄花' }
                ]
            })
        ];
        setup({ current: track(), lyrics, positionMs: 12_500 });

        const words = screen.getByTestId('netease-lyric-line-0');
        expect(words.getAttribute('data-active')).toBe('true');
        expect(
            screen
                .getByTestId('netease-lyric-word-0')
                .getAttribute('data-progress')
        ).toBe('100');
        expect(screen.getByTestId('netease-lyric-word-0').style.color).toBe(
            'var(--ne-accent)'
        );
        const partial = screen.getByTestId('netease-lyric-word-1');
        expect(partial.getAttribute('data-progress')).toBe('25');
        expect(partial.style.backgroundImage).toContain('linear-gradient');
        expect(partial.style.color).toBe('transparent');
    });

    it('scrolls the current line into the middle', () => {
        // jsdom 里没有布局：给一个固定的几何值验证「滚到中间」的算法
        const offsetTop = vi
            .spyOn(HTMLElement.prototype, 'offsetTop', 'get')
            .mockReturnValue(300);
        const clientHeight = vi
            .spyOn(Element.prototype, 'clientHeight', 'get')
            .mockReturnValue(200);
        try {
            setup({
                current: track(),
                lyrics: [line(0, '第一行'), line(10_000, '第二行')],
                positionMs: 12_000
            });

            expect(screen.getByTestId('netease-lyrics-list').scrollTop).toBe(
                300
            );
        } finally {
            offsetTop.mockRestore();
            clientHeight.mockRestore();
        }
    });

    it('scrolls smoothly to the current line when reduced motion is off', () => {
        const scrollTo = vi.fn();
        const offsetTop = vi
            .spyOn(HTMLElement.prototype, 'offsetTop', 'get')
            .mockReturnValue(300);
        const clientHeight = vi
            .spyOn(Element.prototype, 'clientHeight', 'get')
            .mockReturnValue(200);
        // jsdom 没有实现 Element.prototype.scrollTo：补一个，看走的是哪条路
        Object.defineProperty(Element.prototype, 'scrollTo', {
            configurable: true,
            writable: true,
            value: scrollTo
        });
        try {
            setup({
                current: track(),
                lyrics: [line(0, '第一行'), line(10_000, '第二行')],
                positionMs: 12_000
            });

            expect(scrollTo).toHaveBeenCalledWith({
                top: 300,
                behavior: 'smooth'
            });
        } finally {
            Reflect.deleteProperty(Element.prototype, 'scrollTo');
            offsetTop.mockRestore();
            clientHeight.mockRestore();
        }
    });

    it('jumps to the current line without smooth scrolling when reduced motion is on', () => {
        vi.stubGlobal('matchMedia', (query: string) => ({
            matches: true,
            media: query,
            onchange: null,
            addListener: vi.fn(),
            removeListener: vi.fn(),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            dispatchEvent: vi.fn()
        }));
        const scrollTo = vi.fn();
        const offsetTop = vi
            .spyOn(HTMLElement.prototype, 'offsetTop', 'get')
            .mockReturnValue(300);
        const clientHeight = vi
            .spyOn(Element.prototype, 'clientHeight', 'get')
            .mockReturnValue(200);
        Object.defineProperty(Element.prototype, 'scrollTo', {
            configurable: true,
            writable: true,
            value: scrollTo
        });
        try {
            setup({
                current: track(),
                lyrics: [line(0, '第一行'), line(10_000, '第二行')],
                positionMs: 12_000
            });

            // 开了「减少动态效果」：直接到位，不做平滑滚动
            expect(scrollTo).not.toHaveBeenCalled();
            expect(screen.getByTestId('netease-lyrics-list').scrollTop).toBe(
                300
            );
        } finally {
            Reflect.deleteProperty(Element.prototype, 'scrollTo');
            offsetTop.mockRestore();
            clientHeight.mockRestore();
        }
    });
});
