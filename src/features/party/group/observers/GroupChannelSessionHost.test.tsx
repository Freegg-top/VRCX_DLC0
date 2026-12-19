// @vitest-environment jsdom

// 群组频道会话的宿主：会话只在「用户停在群组频道页」或「我还停在某个群组频道的活动里」
// 时留着，两条都不成立就关掉。页面只负责 `open()`，不再自己 `close()`。

import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const controllerMocks = vi.hoisted(() => ({
    close: vi.fn()
}));

vi.mock('../ui/core', () => ({
    loadGroupChannelController: () =>
        Promise.resolve({ close: controllerMocks.close })
}));

import type {
    GroupChannelSnapshot,
    StageSnapshot
} from '../groupChannelProtocol';
import {
    resetGroupChannelStoreForTests,
    useGroupChannelStore
} from '../groupChannelStore';
import {
    GroupChannelSessionHost,
    readGroupChannelRouteGroupId
} from './GroupChannelSessionHost';

const GROUP = 'grp_1';
const OTHER_GROUP = 'grp_2';
const ME = 'usr_me';

function emptyStage(): StageSnapshot {
    return { state: null, rev: 0, anchorServerMs: 0, participants: [] };
}

function snapshot(
    stage: 'listen' | 'watch' | null = null
): GroupChannelSnapshot {
    return {
        channel: {
            groupId: GROUP,
            title: '频道',
            groupName: '群',
            groupIconUrl: null,
            createdByUserId: 'usr_owner',
            createdAtMs: 1,
            hostOnlyControls: false,
            vipSongPolicy: 'skip',
            pinned: [],
            memberCount: 1,
            lastSeq: 0
        },
        me: {
            userId: ME,
            role: 'member',
            mutedUntilMs: null,
            lastReadSeq: 0,
            stage,
            synced: true
        },
        present: [
            {
                userId: ME,
                displayName: '我',
                avatarUrl: null,
                role: 'member'
            }
        ],
        recent: [],
        unread: 0,
        eventSeq: 0,
        listen: emptyStage(),
        watch: emptyStage()
    };
}

function NavTrigger() {
    const navigate = useNavigate();
    return (
        <>
            <button
                type="button"
                data-testid="go-elsewhere"
                aria-label="去别的页面"
                onClick={() => navigate('/elsewhere')}
            />
            <button
                type="button"
                data-testid="go-netease"
                aria-label="去网易云页面"
                onClick={() => navigate('/netease-music')}
            />
            <button
                type="button"
                data-testid="go-other-group"
                aria-label="去另一个群组频道"
                onClick={() => navigate(`/channel/group/${OTHER_GROUP}`)}
            />
        </>
    );
}

function renderHost(path: string) {
    return render(
        <MemoryRouter initialEntries={[path]}>
            <GroupChannelSessionHost />
            <NavTrigger />
            <Routes>
                <Route
                    path="/channel/group/:groupId"
                    element={<div data-testid="group-page" />}
                />
                <Route
                    path="/channel/group/:groupId/cinema"
                    element={<div data-testid="cinema-page" />}
                />
                <Route
                    path="/netease-music"
                    element={<div data-testid="netease-page" />}
                />
                <Route
                    path="/elsewhere"
                    element={<div data-testid="elsewhere" />}
                />
            </Routes>
        </MemoryRouter>
    );
}

beforeEach(() => {
    resetGroupChannelStoreForTests();
    controllerMocks.close.mockClear();
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('readGroupChannelRouteGroupId', () => {
    it('聊天页 / 放映厅页都认得，其余地址返回 null', () => {
        expect(readGroupChannelRouteGroupId('/channel/group/grp_1')).toBe(
            'grp_1'
        );
        expect(
            readGroupChannelRouteGroupId('/channel/group/grp_1/cinema')
        ).toBe('grp_1');
        expect(readGroupChannelRouteGroupId('/channel/group/grp%20a')).toBe(
            'grp a'
        );
        expect(readGroupChannelRouteGroupId('/channel')).toBeNull();
        expect(readGroupChannelRouteGroupId('/channel/group')).toBeNull();
        expect(readGroupChannelRouteGroupId('/channel/group/')).toBeNull();
        expect(readGroupChannelRouteGroupId('/netease-music')).toBeNull();
    });
});

describe('GroupChannelSessionHost', () => {
    it('从没进过群组频道：不加载控制器、不关会话', async () => {
        renderHost('/elsewhere');
        await act(async () => {
            await Promise.resolve();
        });
        expect(controllerMocks.close).not.toHaveBeenCalled();
    });

    it('停在群组频道页：会话留着；离开且不在活动里 → 关掉', async () => {
        useGroupChannelStore.getState().openActive(GROUP, snapshot());
        renderHost(`/channel/group/${GROUP}`);

        act(() => {
            screen.getByTestId('go-elsewhere').click();
        });
        await act(async () => {
            await Promise.resolve();
        });
        expect(controllerMocks.close).toHaveBeenCalledTimes(1);
    });

    it('从频道页去网易云页面（还在一起听里）：会话留着', async () => {
        useGroupChannelStore.getState().openActive(GROUP, snapshot('listen'));
        renderHost(`/channel/group/${GROUP}`);

        act(() => {
            screen.getByTestId('go-netease').click();
        });
        await act(async () => {
            await Promise.resolve();
        });
        expect(screen.getByTestId('netease-page')).toBeTruthy();
        expect(controllerMocks.close).not.toHaveBeenCalled();

        // 显式退出一起听（控制器把 `me.stage` 清掉）→ 两条都不成立 → 关掉
        act(() => {
            useGroupChannelStore.getState().setMeStage(null);
        });
        await act(async () => {
            await Promise.resolve();
        });
        expect(controllerMocks.close).toHaveBeenCalledTimes(1);
    });

    it('从放映厅去别的页面、退出活动之后：会话关掉', async () => {
        useGroupChannelStore.getState().openActive(GROUP, snapshot('watch'));
        renderHost(`/channel/group/${GROUP}/cinema`);

        act(() => {
            screen.getByTestId('go-elsewhere').click();
        });
        await act(async () => {
            await Promise.resolve();
        });
        // 离开页面时放映厅还没退出活动：会话先留着
        expect(controllerMocks.close).not.toHaveBeenCalled();

        act(() => {
            useGroupChannelStore.getState().setMeStage(null);
        });
        await act(async () => {
            await Promise.resolve();
        });
        expect(controllerMocks.close).toHaveBeenCalledTimes(1);
    });

    it('从一个群组频道页换到另一个：会话由控制器的 open() 自己收，这里不关', async () => {
        useGroupChannelStore.getState().openActive(GROUP, snapshot());
        renderHost(`/channel/group/${GROUP}`);

        act(() => {
            screen.getByTestId('go-other-group').click();
        });
        await act(async () => {
            await Promise.resolve();
        });
        expect(screen.getByTestId('group-page')).toBeTruthy();
        expect(controllerMocks.close).not.toHaveBeenCalled();
    });

    it('会话已经被控制器拆掉（被封禁等）：不再多关一次', async () => {
        useGroupChannelStore.getState().openActive(GROUP, snapshot());
        renderHost(`/channel/group/${GROUP}`);

        act(() => {
            useGroupChannelStore.getState().closeActive();
            useGroupChannelStore.getState().setSessionError(GROUP, 'banned');
        });
        await act(async () => {
            await Promise.resolve();
        });
        expect(controllerMocks.close).not.toHaveBeenCalled();
    });
});
