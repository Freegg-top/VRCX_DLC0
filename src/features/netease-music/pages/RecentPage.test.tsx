// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', () => ({ commands: {} }));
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
import { PLAYER_STORAGE_KEYS } from '../player/playerStorage';
import { RecentPage } from './RecentPage';
import { createActions, makeTrack } from './testSupport';

const recent = [
    makeTrack({ id: 1, name: '晴天' }),
    makeTrack({ id: 2, name: '七里香' })
];

function storedRecent() {
    return JSON.parse(
        localStorage.getItem(PLAYER_STORAGE_KEYS.recent) ?? '[]'
    ) as { id: number }[];
}

beforeEach(() => {
    localStorage.clear();
    resetNeteasePlayerForTests();
});

afterEach(() => {
    cleanup();
});

describe('RecentPage', () => {
    it('渲染本地记录里的歌曲，行内播放 / 双击一行只播放被点的那一首', async () => {
        const user = userEvent.setup();
        const actions = createActions();
        useNeteasePlayer.setState({ recent });
        render(<RecentPage actions={actions} />);

        expect(screen.getByTestId('ne-track-row-1')).toBeTruthy();
        expect(screen.getByTestId('ne-track-row-2')).toBeTruthy();
        expect(screen.getAllByRole('row')).toHaveLength(3); // 表头 + 两首
        expect(screen.getByTestId('ne-recent-count').textContent).toBe(
            'view.netease_client.recent_count'
        );

        await user.dblClick(screen.getByTestId('ne-track-row-2'));
        expect(actions.onPlay).toHaveBeenLastCalledWith([recent[1]], 0);

        await user.hover(screen.getByTestId('ne-track-row-1'));
        await user.click(screen.getByTestId('ne-track-play-1'));
        expect(actions.onPlay).toHaveBeenLastCalledWith([recent[0]], 0);
        expect(actions.onPlay).toHaveBeenCalledTimes(2);

        await user.click(screen.getByTestId('ne-track-next-1'));
        expect(actions.onPlayNext).toHaveBeenCalledWith([recent[0]]);
    });

    it('没有记录时说明「播放过的歌会出现在这里」，不给清空按钮', () => {
        render(<RecentPage actions={createActions()} />);

        expect(screen.getByTestId('ne-empty')).toBeTruthy();
        expect(screen.getByTestId('ne-empty').textContent).toContain(
            'view.netease_client.recent_empty'
        );
        expect(screen.queryByTestId('ne-recent-clear')).toBeNull();
    });

    it('清空记录要行内二次确认：取消什么都不做，确认才真的清空', async () => {
        const user = userEvent.setup();
        useNeteasePlayer.setState({ recent });
        render(<RecentPage actions={createActions()} />);

        // 第一次点击只展开确认，不清空
        await user.click(screen.getByTestId('ne-recent-clear'));
        expect(screen.getByTestId('ne-recent-confirm-box')).toBeTruthy();
        expect(screen.queryByTestId('ne-recent-clear')).toBeNull();
        expect(screen.getByTestId('ne-track-row-1')).toBeTruthy();
        expect(useNeteasePlayer.getState().recent).toHaveLength(2);

        // 取消：记录还在，确认框收起
        await user.click(screen.getByTestId('ne-recent-cancel'));
        expect(screen.queryByTestId('ne-recent-confirm-box')).toBeNull();
        expect(screen.getByTestId('ne-recent-clear')).toBeTruthy();
        expect(useNeteasePlayer.getState().recent).toHaveLength(2);

        // 再点一次并确认：记录清空，本地存储也跟着清掉
        await user.click(screen.getByTestId('ne-recent-clear'));
        await user.click(screen.getByTestId('ne-recent-confirm'));
        expect(useNeteasePlayer.getState().recent).toEqual([]);
        expect(storedRecent()).toEqual([]);
        expect(screen.getByTestId('ne-empty')).toBeTruthy();
    });
});
