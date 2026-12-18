// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NeteaseTrack } from '../client/types';

// 程序侧命令：用代理记录每一次调用的名字，方便断言「丢弃」没有碰任何写接口
const bindingMocks = vi.hoisted(() => {
    const calls: string[] = [];
    const implementations = new Map<string, (...args: unknown[]) => unknown>();
    const fns = new Map<string, ReturnType<typeof vi.fn>>();
    const commands = new Proxy(
        {} as Record<string, (...args: unknown[]) => Promise<unknown>>,
        {
            get(_target, property) {
                if (typeof property !== 'string') {
                    return undefined;
                }
                let fn = fns.get(property);
                if (!fn) {
                    fn = vi.fn(async (...args: unknown[]) => {
                        calls.push(property);
                        const run = implementations.get(property);
                        if (!run) {
                            throw new Error(`未预期的命令：${property}`);
                        }
                        return run(...args);
                    });
                    fns.set(property, fn);
                }
                return fn;
            }
        }
    );
    return { calls, commands, implementations };
});

vi.mock('@/platform/tauri/bindings', () => ({
    commands: bindingMocks.commands
}));
vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));
vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));

import {
    resetNeteasePlayerForTests,
    useNeteasePlayer
} from '../player/neteasePlayerStore';
import { PersonalFmPage } from './PersonalFmPage';
import { createActions, makeTrack } from './testSupport';

/** 这一页只会用到的读命令；出现别的名字就说明碰了不该碰的接口。 */
const READ_COMMANDS = [
    'neteasePersonalFm',
    'neteaseSongUrl',
    'neteaseLyricLines'
];

const state = () => useNeteasePlayer.getState();
const queueIds = () => state().queue.map((track) => track.id);
/** 页面动作可能被测试换成 spy：记下真的那一份，用完还回去。 */
const realActions = {
    togglePlay: state().togglePlay,
    playNext: state().playNext
};

let fmBatches: NeteaseTrack[][] = [];

function fmTrack(id: number): NeteaseTrack {
    return makeTrack({
        id,
        name: `FM ${id}`,
        artists: [{ id: id * 10, name: `歌手 ${id}` }]
    });
}

beforeEach(() => {
    localStorage.clear();
    resetNeteasePlayerForTests();
    bindingMocks.calls.length = 0;
    fmBatches = [];
    bindingMocks.implementations.set('neteasePersonalFm', () => ({
        tracks: fmBatches.shift() ?? [],
        remaining: 0
    }));
    bindingMocks.implementations.set('neteaseSongUrl', (id) => ({
        id,
        url: `http://music.example/${String(id)}.mp3`,
        br: 320_000,
        level: 'exhigh',
        type: 'mp3',
        size: 1024,
        code: 200,
        reason: 'ok',
        freeTrial: null,
        message: null
    }));
    bindingMocks.implementations.set('neteaseLyricLines', () => ({
        lines: []
    }));
});

afterEach(() => {
    cleanup();
    // 换回去，别让 spy 漏到下一个用例
    useNeteasePlayer.setState({
        togglePlay: realActions.togglePlay,
        playNext: realActions.playNext
    });
});

/** 点「开始收听私人FM」并等到 FM 界面出来。 */
async function startFm(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByTestId('ne-fm-start'));
    await waitFor(() => expect(screen.getByTestId('ne-fm-page')).toBeTruthy());
}

describe('PersonalFmPage', () => {
    it('未登录时整页显示登录提示，不请求命令', async () => {
        const user = userEvent.setup();
        const actions = createActions({ loggedIn: false });
        render(<PersonalFmPage actions={actions} />);

        expect(screen.getByTestId('ne-login-required')).toBeTruthy();
        expect(screen.queryByTestId('ne-fm-entry')).toBeNull();
        expect(bindingMocks.calls).toEqual([]);

        await user.click(screen.getByTestId('ne-login'));
        expect(actions.onLogin).toHaveBeenCalledTimes(1);
    });

    it('默认只给入口；点击后取 FM 队列并从第一首开始播放', async () => {
        const user = userEvent.setup();
        fmBatches = [[fmTrack(1), fmTrack(2), fmTrack(3)]];
        render(<PersonalFmPage actions={createActions()} />);

        expect(screen.getByTestId('ne-fm-entry')).toBeTruthy();
        expect(screen.queryByTestId('ne-fm-page')).toBeNull();

        await startFm(user);

        expect(queueIds()).toEqual([1, 2, 3]);
        expect(state().current?.id).toBe(1);
        expect(screen.getByTestId('ne-fm-title').textContent).toBe('FM 1');
        expect(
            bindingMocks.calls.filter((name) => name === 'neteasePersonalFm')
        ).toHaveLength(1);
    });

    it('队列里剩下的歌不足 2 首时自动再取一批，接到播放队列末尾', async () => {
        const user = userEvent.setup();
        fmBatches = [
            [fmTrack(1), fmTrack(2), fmTrack(3)],
            [fmTrack(4), fmTrack(5), fmTrack(6)]
        ];
        render(<PersonalFmPage actions={createActions()} />);
        await startFm(user);
        // 当前是第 1 首、后面还有 2 首：先不补
        expect(queueIds()).toEqual([1, 2, 3]);

        await act(async () => {
            state().playNext();
        });

        await waitFor(() => expect(queueIds()).toEqual([1, 2, 3, 4, 5, 6]));
        expect(state().current?.id).toBe(2);
        expect(
            bindingMocks.calls.filter((name) => name === 'neteasePersonalFm')
        ).toHaveLength(2);
    });

    it('丢弃这首歌：跳过并从播放队列里移除，不调用任何写接口', async () => {
        const user = userEvent.setup();
        fmBatches = [
            [fmTrack(1), fmTrack(2), fmTrack(3)],
            [fmTrack(4), fmTrack(5), fmTrack(6)]
        ];
        render(<PersonalFmPage actions={createActions()} />);
        await startFm(user);

        await user.click(screen.getByTestId('ne-fm-discard'));

        await waitFor(() => expect(state().current?.id).toBe(2));
        expect(queueIds()).not.toContain(1);
        // 只读过接口：没有任何会改动账号的调用
        expect(
            bindingMocks.calls.every((name) => READ_COMMANDS.includes(name))
        ).toBe(true);
        expect(new Set(bindingMocks.calls)).toEqual(new Set(READ_COMMANDS));
    });

    it('播放 / 暂停与下一首', async () => {
        const user = userEvent.setup();
        fmBatches = [[fmTrack(1), fmTrack(2), fmTrack(3)]];
        render(<PersonalFmPage actions={createActions()} />);
        await startFm(user);

        const togglePlay = vi.fn();
        useNeteasePlayer.setState({ togglePlay });
        await user.click(screen.getByTestId('ne-fm-toggle'));
        expect(togglePlay).toHaveBeenCalledTimes(1);

        await user.click(screen.getByTestId('ne-fm-next'));
        await waitFor(() => expect(state().current?.id).toBe(2));
    });

    it('点歌手打开歌手页，查看评论打开当前这首歌的评论', async () => {
        const user = userEvent.setup();
        const actions = createActions();
        fmBatches = [[fmTrack(1), fmTrack(2), fmTrack(3)]];
        render(<PersonalFmPage actions={actions} />);
        await startFm(user);

        await user.click(screen.getByTestId('netease-track-artist-10'));
        expect(actions.onOpenArtist).toHaveBeenCalledWith(10);

        await user.click(screen.getByTestId('ne-fm-comments'));
        expect(actions.onOpenComments).toHaveBeenCalledWith(
            expect.objectContaining({ id: 1 })
        );
    });

    it('正在播放的歌不属于本页 FM 队列时显示入口', async () => {
        await act(async () => {
            state().playTracks([makeTrack({ id: 99, name: '别的歌' })], 0);
        });
        render(<PersonalFmPage actions={createActions()} />);

        expect(screen.getByTestId('ne-fm-entry')).toBeTruthy();
        expect(screen.queryByTestId('ne-fm-page')).toBeNull();
    });

    it('取队列失败可以重试', async () => {
        const user = userEvent.setup();
        bindingMocks.implementations.set('neteasePersonalFm', () => {
            throw new Error('网络错误');
        });
        render(<PersonalFmPage actions={createActions()} />);

        await user.click(screen.getByTestId('ne-fm-start'));
        await waitFor(() =>
            expect(screen.getByTestId('ne-error')).toBeTruthy()
        );

        fmBatches = [[fmTrack(1), fmTrack(2), fmTrack(3)]];
        bindingMocks.implementations.set('neteasePersonalFm', () => ({
            tracks: fmBatches.shift() ?? [],
            remaining: 0
        }));
        await user.click(screen.getByTestId('ne-retry'));
        await waitFor(() =>
            expect(screen.getByTestId('ne-fm-page')).toBeTruthy()
        );
    });

    it('没有可推荐的歌时显示空数据', async () => {
        const user = userEvent.setup();
        render(<PersonalFmPage actions={createActions()} />);

        await user.click(screen.getByTestId('ne-fm-start'));
        await waitFor(() =>
            expect(screen.getByTestId('ne-empty')).toBeTruthy()
        );
        expect(screen.getByTestId('ne-empty-action')).toBeTruthy();
    });
});
