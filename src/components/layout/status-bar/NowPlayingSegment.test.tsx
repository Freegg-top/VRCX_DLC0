// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useLocalNowPlayingStore } from '@/state/localNowPlayingStore';

import { NowPlayingSegment } from './NowPlayingSegment';

const api = {
    toggle: vi.fn(),
    next: vi.fn(),
    previous: vi.fn(),
    open: vi.fn()
};

beforeEach(() => {
    vi.clearAllMocks();
    useLocalNowPlayingStore.setState({
        track: {
            title: '如常',
            artist: '草东没有派对',
            cover: null
        },
        playing: true,
        positionMs: 1000,
        durationMs: 186_000,
        api
    });
});

afterEach(() => {
    cleanup();
    useLocalNowPlayingStore.setState({
        track: null,
        playing: false,
        api: null
    });
});

describe('NowPlayingSegment (software 的网易云播放器)', () => {
    it('显示歌名、歌手、进度和三个快捷按钮', () => {
        render(<NowPlayingSegment />);
        const segment = screen.getByTestId('status-bar-local-now-playing');
        expect(segment.textContent).toContain('如常');
        expect(segment.textContent).toContain('草东没有派对');
        // 底栏的时间统一带小时位（00:01 / 03:06）
        expect(segment.textContent).toContain('00:01 / 03:06');
        expect(
            screen.getByTestId('status-bar-local-now-playing-controls')
        ).toBeTruthy();
    });

    it('按钮直接控制播放，点歌名回到网易云页面', () => {
        render(<NowPlayingSegment />);
        fireEvent.click(
            screen.getByLabelText('view.netease_client.player_next')
        );
        fireEvent.click(
            screen.getByLabelText('view.netease_client.player_previous')
        );
        fireEvent.click(
            screen.getByLabelText('view.netease_client.player_pause')
        );
        expect(api.next).toHaveBeenCalledTimes(1);
        expect(api.previous).toHaveBeenCalledTimes(1);
        expect(api.toggle).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByTestId('status-bar-local-now-playing'));
        expect(api.open).toHaveBeenCalledTimes(1);
    });

    it('暂停中显示播放按钮', () => {
        useLocalNowPlayingStore.setState({ playing: false });
        render(<NowPlayingSegment />);
        expect(
            screen.getByLabelText('view.netease_client.player_play')
        ).toBeTruthy();
        expect(
            screen.queryByLabelText('view.netease_client.player_pause')
        ).toBeNull();
    });
});
