// 频道外壳界面单测共用的数据与渲染工具（只给 `*.test.tsx` 用，不进应用代码）。

import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, useLocation } from 'react-router';

import type { PresenceView } from '@/domain/friends/presence';
import type { FriendRecord } from '@/domain/friends/types';
import type { NeteaseQueueItem } from '@/features/netease-music/player/playerTypes';
import type {
    ChannelMember,
    ChannelSnapshot,
    ChannelStageKind,
    StageSnapshot,
    WatchItem
} from '@/features/party/channel/channelProtocol';
import type { ChannelChatMessage } from '@/features/party/channel/channelStore';
import { resetChannelStoreForTests } from '@/features/party/channel/channelStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

export const MY_USER_ID = 'usr_me';
/** 我当前所在的 VRChat 实例（`gameState.currentLocation`）。 */
export const MY_LOCATION = 'wrld_mine:10000~region(jp)';

/** 好友名册里的一条记录（只带位置信息用得到的字段）。 */
export function makeFriend(
    userId: string,
    displayName: string,
    presence: PresenceView,
    iconUrl = ''
): FriendRecord {
    return {
        id: userId,
        displayName,
        iconUrl,
        $presence: presence
    } as FriendRecord;
}

export function makeMember(
    userId: string,
    displayName: string,
    role: 'host' | 'member' = 'member',
    stage: ChannelStageKind | null = null,
    synced = true
): ChannelMember {
    return {
        userId,
        displayName,
        avatarUrl: '',
        joinedAtMs: 1,
        role,
        stage,
        report: null,
        synced
    };
}

export function makeTrack(
    uid: string,
    name: string,
    artist: string
): NeteaseQueueItem {
    return {
        uid,
        id: 1,
        name,
        alias: [],
        artists: [{ id: 10, name: artist }],
        album: { id: 100, name: '专辑' },
        cover: '',
        durationMs: 180_000,
        fee: 0,
        mvId: 0,
        pop: 0
    };
}

export function makeWatchItem(uid: string, title: string): WatchItem {
    return {
        uid,
        bvid: 'BV1xK4y1C7m',
        cid: null,
        title,
        cover: '',
        durationMs: 120_000,
        live: false,
        addedBy: MY_USER_ID
    };
}

export function makeStage(
    kind: ChannelStageKind,
    queue: NeteaseQueueItem[] | WatchItem[],
    currentUid: string | null,
    participants: string[]
): StageSnapshot {
    return {
        state: {
            kind,
            queue,
            currentUid,
            positionMs: 0,
            playing: true
        },
        rev: 1,
        anchorServerMs: 1,
        participants
    };
}

export function makeChannel(
    overrides: Partial<ChannelSnapshot> = {}
): ChannelSnapshot {
    return {
        id: 'ch1',
        code: '7K2Q9M',
        title: '摸鱼频道',
        hostUserId: MY_USER_ID,
        createdAtMs: 1,
        hostOnlyControls: false,
        vipSongPolicy: 'skip',
        pinned: [],
        eventSeq: 10,
        members: [
            makeMember(MY_USER_ID, '阿七', 'host', null),
            makeMember('usr_b', '小B', 'member', 'watch'),
            makeMember('usr_yh', '夜航', 'member', 'watch'),
            makeMember('usr_qn', '青柠', 'member', 'listen')
        ],
        listen: makeStage(
            'listen',
            [makeTrack('q1', 'Supermarket Flowers', 'Ed Sheeran')],
            'q1',
            ['usr_qn']
        ),
        watch: makeStage(
            'watch',
            [makeWatchItem('w1', '【VRChat】但是摄像机有实体')],
            'w1',
            ['usr_b', 'usr_yh']
        ),
        ...overrides
    };
}

export function makeMessage(
    seq: number,
    overrides: Partial<ChannelChatMessage> = {}
): ChannelChatMessage {
    return {
        seq,
        fromUserId: 'usr_b',
        kind: 'text',
        atMs: 1,
        text: `消息 ${seq}`,
        image: null,
        item: null,
        replyTo: null,
        mentions: [],
        reactions: [],
        removed: null,
        ...overrides
    };
}

/** 把频道 store、运行时账号、好友名册恢复成测试起点。 */
export function seedStores({
    currentUserId = MY_USER_ID,
    currentLocation = MY_LOCATION
}: { currentUserId?: string | null; currentLocation?: string } = {}): void {
    resetChannelStoreForTests();
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId },
        gameState: {
            ...state.gameState,
            isGameRunning: true,
            currentLocation,
            currentDestination: ''
        }
    }));
    useFriendRosterStore.setState({
        currentUserId,
        loadStatus: 'ready',
        friendsById: {},
        onlineIds: [],
        activeIds: [],
        offlineIds: []
    });
}

export function LocationProbe() {
    const location = useLocation();
    return <div data-testid="location-pathname">{location.pathname}</div>;
}

export function renderInRouter(
    ui: ReactElement,
    { path = '/channel' }: { path?: string } = {}
) {
    return render(
        <MemoryRouter initialEntries={[path]}>
            {ui}
            <LocationProbe />
        </MemoryRouter>
    );
}
