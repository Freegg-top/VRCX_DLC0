// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    neteaseDailyRecommend: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));
vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));

import {
    DailyPage,
    dailyDayParts,
    parseDailyRecommend,
    toDailyTrack
} from './DailyPage';
import { createActions, notLoggedInError } from './testSupport';

/** 命令返回的旧形状：歌手、专辑都是字符串。 */
function rawSong(overrides: Record<string, unknown> = {}) {
    return {
        id: 1,
        name: '晴天',
        artists: ['周杰伦', '温岚'],
        album: '叶惠美',
        picUrl: 'https://img.example/1.jpg',
        durationMs: 269_000,
        ...overrides
    };
}

function seed() {
    commandMocks.neteaseDailyRecommend.mockResolvedValue({
        date: '2026-12-17',
        songs: [rawSong(), rawSong({ id: 2, name: '七里香' })]
    });
}

beforeEach(() => {
    commandMocks.neteaseDailyRecommend.mockReset();
    seed();
});

afterEach(() => {
    cleanup();
});

describe('每日推荐的形状转换', () => {
    it('把旧形状的一首歌转成 NeteaseTrack（歌手 / 专辑没有 id）', () => {
        expect(
            toDailyTrack({
                id: 1,
                name: '晴天',
                artists: ['周杰伦', '温岚'],
                album: '叶惠美',
                picUrl: 'https://img.example/1.jpg',
                durationMs: 269_000
            })
        ).toEqual({
            id: 1,
            name: '晴天',
            alias: [],
            artists: [
                { id: 0, name: '周杰伦' },
                { id: 0, name: '温岚' }
            ],
            album: { id: 0, name: '叶惠美' },
            cover: 'https://img.example/1.jpg',
            durationMs: 269_000,
            fee: -1,
            mvId: 0,
            pop: 0
        });
    });

    it('解析命令返回的 JSON，丢掉没有有效 id 的条目', () => {
        const result = parseDailyRecommend({
            date: '2026-12-17',
            songs: [
                rawSong(),
                rawSong({ id: 2, name: '七里香' }),
                { name: '没有 id' },
                { id: 0, name: 'id 是 0' },
                null,
                '字符串'
            ]
        });

        expect(result.date).toBe('2026-12-17');
        expect(result.tracks.map((track) => track.id)).toEqual([1, 2]);
        expect(result.tracks[0].artists).toEqual([
            { id: 0, name: '周杰伦' },
            { id: 0, name: '温岚' }
        ]);
    });

    it('字段缺失或类型不对时给默认值', () => {
        const result = parseDailyRecommend({ songs: [{ id: 5 }] });

        expect(result.date).toBe('');
        expect(result.tracks).toEqual([
            {
                id: 5,
                name: '',
                alias: [],
                artists: [],
                album: { id: 0, name: '' },
                cover: '',
                durationMs: 0,
                fee: -1,
                mvId: 0,
                pop: 0
            }
        ]);
        expect(parseDailyRecommend(null)).toEqual({ date: '', tracks: [] });
    });

    it('日期 → 日号与月份；格式不对时退回今天', () => {
        expect(dailyDayParts('2026-12-17')).toEqual({ day: 17, month: 12 });
        const now = new Date();
        expect(dailyDayParts('')).toEqual({
            day: now.getDate(),
            month: now.getMonth() + 1
        });
    });
});

describe('DailyPage', () => {
    it('加载中给骨架屏，拿到数据后渲染日号、标题、日期与歌曲列表', async () => {
        render(<DailyPage actions={createActions()} />);
        expect(screen.getByTestId('ne-skeleton-daily')).toBeTruthy();
        expect(screen.getByTestId('ne-skeleton-tracks')).toBeTruthy();

        await waitFor(() =>
            expect(screen.getByTestId('ne-daily-header')).toBeTruthy()
        );
        expect(screen.getByTestId('ne-daily-day').textContent).toBe('17');
        expect(screen.getByTestId('ne-daily-date').textContent).toBe(
            '2026-12-17'
        );
        expect(screen.getByTestId('ne-daily-title').textContent).toBe(
            'view.netease_client.daily_title'
        );
        expect(screen.getByTestId('ne-track-row-1')).toBeTruthy();
        expect(screen.getByTestId('ne-track-row-2')).toBeTruthy();
        expect(commandMocks.neteaseDailyRecommend).toHaveBeenCalledTimes(1);
    });

    it('未登录时整页显示登录提示，不请求命令', async () => {
        const user = userEvent.setup();
        const actions = createActions({ loggedIn: false });
        render(<DailyPage actions={actions} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-login-required')).toBeTruthy()
        );
        expect(screen.queryByTestId('ne-daily-header')).toBeNull();
        expect(commandMocks.neteaseDailyRecommend).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('ne-login'));
        expect(actions.onLogin).toHaveBeenCalledTimes(1);
    });

    it('命令抛出未登录错误时整页显示登录提示', async () => {
        commandMocks.neteaseDailyRecommend.mockRejectedValue(
            notLoggedInError()
        );
        render(<DailyPage actions={createActions()} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-login-required')).toBeTruthy()
        );
    });

    it('加载失败可以重试', async () => {
        const user = userEvent.setup();
        commandMocks.neteaseDailyRecommend.mockRejectedValueOnce(
            new Error('网络错误')
        );
        render(<DailyPage actions={createActions()} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-error')).toBeTruthy()
        );
        expect(screen.getByText('网络错误')).toBeTruthy();

        await user.click(screen.getByTestId('ne-retry'));
        await waitFor(() =>
            expect(screen.getByTestId('ne-daily-header')).toBeTruthy()
        );
    });

    it('没有推荐歌曲时显示空数据，播放全部不可点', async () => {
        commandMocks.neteaseDailyRecommend.mockResolvedValue({
            date: '2026-12-17',
            songs: []
        });
        render(<DailyPage actions={createActions()} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-empty')).toBeTruthy()
        );
        expect(
            (screen.getByTestId('ne-play-all') as HTMLButtonElement).disabled
        ).toBe(true);
    });

    it('播放全部走 onPlayAll，行内播放 / 双击行只播放被点的那一首', async () => {
        const user = userEvent.setup();
        const actions = createActions();
        render(<DailyPage actions={actions} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-track-row-1')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-play-all'));
        expect(actions.onPlayAll).toHaveBeenCalledWith([
            expect.objectContaining({ id: 1, name: '晴天' }),
            expect.objectContaining({ id: 2, name: '七里香' })
        ]);
        expect(actions.onPlay).not.toHaveBeenCalled();

        await user.dblClick(screen.getByTestId('ne-track-row-2'));
        expect(actions.onPlay).toHaveBeenLastCalledWith(
            [expect.objectContaining({ id: 2, name: '七里香' })],
            0
        );

        await user.hover(screen.getByTestId('ne-track-row-1'));
        await user.click(screen.getByTestId('ne-track-play-1'));
        expect(actions.onPlay).toHaveBeenLastCalledWith(
            [expect.objectContaining({ id: 1, name: '晴天' })],
            0
        );
        expect(actions.onPlay).toHaveBeenCalledTimes(2);
    });
});
