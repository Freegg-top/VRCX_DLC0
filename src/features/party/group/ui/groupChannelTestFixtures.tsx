// 群组频道界面单测共用的数据与渲染工具（只给 `*.test.tsx` 用，不进应用代码）。
//
// 核心模块（store / controller / api）由各测试文件自己 `vi.mock('./core')`，
// 这里只提供结构一致的假数据。

import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { vi } from 'vitest';

import type { NeteaseQueueItem } from '@/features/netease-music/player/playerTypes';
import type {
    StageSnapshot,
    WatchItem
} from '@/features/party/channel/channelProtocol';

import type {
    GroupCard,
    GroupChannelListItem,
    GroupChannelMessage,
    GroupChannelPresent,
    GroupChannelRole,
    GroupChannelSender,
    GroupChannelSnapshot
} from './core';
import type { GroupChannelActiveView } from './groupChannelUiUtils';

export const MY_USER_ID = 'usr_me';
export const GROUP_ID = 'grp_1';
export const OTHER_USER_ID = 'usr_b';

export function makeSender(
    userId: string,
    displayName: string,
    role: GroupChannelRole = 'member'
): GroupChannelSender {
    return {
        userId,
        displayName,
        avatarUrl: null,
        role
    };
}

export function makeMessage(
    seq: number,
    overrides: Partial<GroupChannelMessage> = {}
): GroupChannelMessage {
    return {
        seq,
        atMs: 1_700_000_000_000 + seq * 1000,
        from: makeSender(OTHER_USER_ID, '小B'),
        kind: 'text',
        text: `消息 ${seq}`,
        image: null,
        card: null,
        replyTo: null,
        mentions: [],
        reactions: {},
        removed: null,
        ...overrides
    };
}

export function makeCard(overrides: Partial<GroupCard> = {}): GroupCard {
    return {
        type: 'announcement',
        key: 'card-1',
        title: '公告标题',
        text: '公告正文',
        location: null,
        worldId: null,
        worldName: null,
        atMs: 1_700_000_000_000,
        ...overrides
    };
}

export function makePresent(
    userId: string,
    displayName: string,
    role: GroupChannelRole = 'member'
): GroupChannelPresent {
    return {
        userId,
        displayName,
        avatarUrl: null,
        role
    };
}

export function makeSnapshot(
    overrides: Partial<GroupChannelSnapshot> = {}
): GroupChannelSnapshot {
    return {
        channel: {
            groupId: GROUP_ID,
            title: '摸鱼群频道',
            groupName: '摸鱼群',
            groupIconUrl: null,
            createdByUserId: MY_USER_ID,
            createdAtMs: 1,
            hostOnlyControls: false,
            vipSongPolicy: 'skip',
            // 现在的服务器总会返回这个字段；要模拟旧服务器时在用例里显式传 undefined。
            verifyRequired: false,
            pinned: [],
            memberCount: 12,
            lastSeq: 0
        },
        me: {
            userId: MY_USER_ID,
            role: 'member',
            mutedUntilMs: null,
            lastReadSeq: 0
        },
        present: [
            makePresent(MY_USER_ID, '阿七', 'owner'),
            makePresent(OTHER_USER_ID, '小B')
        ],
        recent: [],
        unread: 0,
        eventSeq: 1,
        ...overrides
    };
}

/** 一个活动的快照（契约 §7.1，形状同普通频道的 `StageSnapshot`）。 */
export function makeStageSnapshot(
    overrides: Partial<StageSnapshot> = {}
): StageSnapshot {
    return {
        state: null,
        rev: 1,
        anchorServerMs: 1_700_000_000_000,
        participants: [],
        ...overrides
    };
}

/** 一起听清单里的一条记录（网易云队列项，界面只读 `uid` / `name` / `artists`）。 */
export function makeListenTrack(
    overrides: { uid?: string; name?: string; artists?: string[] } = {}
): NeteaseQueueItem {
    const { uid = 'n1', name = '晴天', artists = ['周杰伦'] } = overrides;
    return {
        uid,
        name,
        artists: artists.map((artist) => ({ name: artist }))
    } as unknown as NeteaseQueueItem;
}

/** 放映厅清单里的一条记录（界面只读 `uid` / `title` / `cover`）。 */
export function makeWatchItem(overrides: Partial<WatchItem> = {}): WatchItem {
    return {
        uid: 'w1',
        bvid: 'BV1',
        cid: null,
        title: '测试视频',
        cover: 'https://example.com/cover.png',
        durationMs: 60_000,
        live: false,
        addedBy: OTHER_USER_ID,
        ...overrides
    };
}

/** `makeActive` 额外接受的活动字段（核心模块补的 `active.listen` / `active.watch`）。 */
export type GroupChannelActiveFixture = GroupChannelActiveView & {
    listen?: StageSnapshot | null;
    watch?: StageSnapshot | null;
};

export function makeActive(
    overrides: Partial<GroupChannelActiveFixture> = {}
): GroupChannelActiveFixture {
    const snapshot = overrides.snapshot ?? makeSnapshot();
    return {
        groupId: GROUP_ID,
        snapshot,
        messages: {},
        order: [],
        present: snapshot.present,
        hasOlder: false,
        loadingOlder: false,
        unread: 0,
        ...overrides
    };
}

/** 假控制器：契约 §5 里界面会用到的方法全部留一个 spy。 */
export function createMockController() {
    return {
        init: vi.fn(),
        dispose: vi.fn(),
        handleIdentityChange: vi.fn(),
        refreshList: vi.fn(() => Promise.resolve()),
        lookup: vi.fn(() => Promise.resolve()),
        create: vi.fn(() => Promise.resolve()),
        join: vi.fn(() => Promise.resolve()),
        open: vi.fn(() => Promise.resolve()),
        close: vi.fn(() => Promise.resolve()),
        loadOlder: vi.fn(() => Promise.resolve()),
        sendMessage: vi.fn(() => Promise.resolve()),
        sendImage: vi.fn(() => Promise.resolve()),
        loadImage: vi.fn(() => Promise.resolve('blob:image-1')),
        toggleReaction: vi.fn(() => Promise.resolve()),
        deleteMessage: vi.fn(() => Promise.resolve()),
        reportCard: vi.fn(() => Promise.resolve()),
        markRead: vi.fn(() => Promise.resolve()),
        setPinned: vi.fn(() => Promise.resolve()),
        updateChannel: vi.fn(() => Promise.resolve()),
        mute: vi.fn(() => Promise.resolve()),
        unmute: vi.fn(() => Promise.resolve()),
        ban: vi.fn(() => Promise.resolve()),
        unban: vi.fn(() => Promise.resolve()),
        setStage: vi.fn(() => Promise.resolve({ ok: true })),
        exportAll: vi.fn(() => Promise.resolve([]))
    };
}

export function makeListItem(
    overrides: Partial<GroupChannelListItem> = {}
): GroupChannelListItem {
    return {
        groupId: GROUP_ID,
        title: '摸鱼群频道',
        groupName: '摸鱼群',
        groupIconUrl: null,
        role: 'member',
        memberCount: 12,
        presentCount: 2,
        lastSeq: 3,
        lastReadSeq: 3,
        unread: 0,
        muted: false,
        lastMessage: null,
        ...overrides
    };
}

export function LocationProbe() {
    const location = useLocation();
    return <div data-testid="location-pathname">{location.pathname}</div>;
}

/** 在 `/channel/group/:groupId` 上渲染一个组件，并挂一个路径探针。 */
export function renderInGroupChannelRouter(
    ui: ReactElement,
    {
        path = `/channel/group/${GROUP_ID}`,
        state
    }: { path?: string; state?: unknown } = {}
) {
    return render(
        <MemoryRouter
            initialEntries={[{ pathname: path, state: state ?? null }]}
        >
            <Routes>
                <Route path="/channel/group/:groupId" element={ui} />
                <Route
                    path="/channel"
                    element={<div data-testid="channel-route" />}
                />
            </Routes>
            <LocationProbe />
        </MemoryRouter>
    );
}

export function renderInRouter(ui: ReactElement, { path = '/channel' } = {}) {
    return render(
        <MemoryRouter initialEntries={[path]}>
            {ui}
            <LocationProbe />
        </MemoryRouter>
    );
}
