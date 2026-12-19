// @vitest-environment jsdom

// 频道起始页的「我的群组」区块：四种行状态（进入 / 加入 / 创建频道 / 群主尚未创建）、
// 点击跳到群组频道页、群组列表的读取与失败提示。
//
// 核心模块（store / controller）由另一位同事并行实现，这里 mock 掉桥接模块 `./core`。

import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    state: {
        list: null as unknown,
        lookup: {} as Record<string, unknown>,
        active: null as unknown,
        joining: null as unknown
    },
    controller: {
        lookup: vi.fn(() => Promise.resolve()),
        refreshList: vi.fn(() => Promise.resolve())
    },
    getUserGroupsOverview: vi.fn(),
    getGroupProfile: vi.fn(),
    channelController: { setEnabled: vi.fn() }
}));

vi.mock('./core', () => ({
    useGroupChannelStore: <T,>(selector: (state: unknown) => T): T =>
        selector(mocks.state),
    buildGroupChannelRoute: (groupId: string) => `/channel/group/${groupId}`,
    GROUP_CHANNEL_ROUTE_PREFIX: '/channel/group',
    runGroupChannelAction: async (
        action: (controller: unknown) => unknown
    ): Promise<unknown> => action(mocks.controller),
    runGroupChannelActionDetailed: async (
        action: (controller: unknown) => unknown
    ) => ({ ok: true, value: await action(mocks.controller) })
}));

vi.mock('@/features/party/channel/channelController', () => ({
    channelController: mocks.channelController
}));

vi.mock('@/repositories/groupProfileRepository', () => ({
    default: {
        getUserGroupsOverview: mocks.getUserGroupsOverview,
        getGroupProfile: mocks.getGroupProfile
    }
}));

vi.mock('@/services/entityMediaService', () => ({
    convertFileUrlToImageUrl: (url: string) => url
}));

vi.mock('@/components/media/FadeInImage', () => ({
    FadeInImage: ({ alt }: { alt: string }) => <img alt={alt} />
}));

import { useChannelStore } from '@/features/party/channel/channelStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import {
    makeListItem,
    MY_USER_ID,
    renderInRouter
} from './groupChannelTestFixtures';
import { MyGroupsChannelSection } from './MyGroupsChannelSection';

const GROUP_JOINED = 'grp_joined';
const GROUP_EXISTS = 'grp_exists';
const GROUP_MINE = 'grp_mine';
const GROUP_THEIRS = 'grp_theirs';

function overviewGroup(groupId: string, name: string, memberCount = 20) {
    return {
        groupId,
        name,
        shortCode: null,
        iconUrl: null,
        memberCount,
        permissions: []
    };
}

function seedGroups() {
    mocks.getUserGroupsOverview.mockResolvedValue({
        currentUserId: MY_USER_ID,
        groups: [
            overviewGroup(GROUP_JOINED, '已加入的群'),
            overviewGroup(GROUP_EXISTS, '有频道的群'),
            overviewGroup(GROUP_MINE, '我当群主的群'),
            overviewGroup(GROUP_THEIRS, '别人当群主的群')
        ],
        permissionsDegraded: false
    });
}

beforeEach(() => {
    // 群组频道的请求要带频道登录凭证：默认按「允许好友找到我」已打开来测。
    useChannelStore.setState({ enabled: true });
    useRuntimeStore.setState((state) => ({
        auth: {
            ...state.auth,
            currentUserId: MY_USER_ID,
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        }
    }));
    mocks.state.list = null;
    mocks.state.lookup = {};
    resetOwnerScopeStores();
    seedGroups();
    mocks.getGroupProfile.mockImplementation(
        ({ groupId }: { groupId: string }) =>
            Promise.resolve({
                id: groupId,
                name: groupId,
                iconUrl: '',
                ownerId: groupId === GROUP_MINE ? MY_USER_ID : 'usr_owner'
            })
    );
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    resetOwnerScopeStores();
});

describe('MyGroupsChannelSection 行状态', () => {
    it('已核实加入 → 「进入」；频道存在但没加入 → 「加入」；没有频道按群主区分', async () => {
        mocks.state.lookup = {
            [GROUP_JOINED]: {
                exists: true,
                joined: true,
                memberCount: 12,
                title: '已加入的群频道',
                groupName: '已加入的群',
                groupIconUrl: null,
                createdByUserId: MY_USER_ID
            },
            [GROUP_EXISTS]: {
                exists: true,
                joined: false,
                memberCount: 8,
                title: '有频道的群频道',
                groupName: '有频道的群',
                groupIconUrl: null,
                createdByUserId: 'usr_owner'
            },
            [GROUP_MINE]: { exists: false },
            [GROUP_THEIRS]: { exists: false }
        };
        renderInRouter(<MyGroupsChannelSection />);

        await waitFor(() => {
            expect(
                screen.getByTestId(`channel-my-group-${GROUP_JOINED}`)
            ).toBeTruthy();
        });
        // 群主判断要等群资料回来。
        await waitFor(() => {
            expect(
                screen
                    .getByTestId(`channel-my-group-${GROUP_MINE}`)
                    .getAttribute('data-state')
            ).toBe('create');
        });

        expect(
            screen
                .getByTestId(`channel-my-group-${GROUP_JOINED}`)
                .getAttribute('data-state')
        ).toBe('enter');
        expect(
            screen
                .getByTestId(`channel-my-group-${GROUP_EXISTS}`)
                .getAttribute('data-state')
        ).toBe('join');
        expect(
            screen
                .getByTestId(`channel-my-group-${GROUP_THEIRS}`)
                .getAttribute('data-state')
        ).toBe('not_created');

        expect(
            screen.getByTestId(`channel-my-group-${GROUP_JOINED}`).textContent
        ).toContain('view.channel_group.start.enter');
        expect(
            screen.getByTestId(`channel-my-group-${GROUP_EXISTS}`).textContent
        ).toContain('view.channel_group.start.join');
        expect(
            screen.getByTestId(`channel-my-group-${GROUP_MINE}`).textContent
        ).toContain('view.channel_group.start.create');
        expect(
            screen.getByTestId(`channel-my-group-${GROUP_THEIRS}`).textContent
        ).toContain('view.channel_group.start.not_created');
    });

    it('核实过期（reverifyRequired）：按「未加入」显示，按钮写「重新核实」', async () => {
        mocks.state.lookup = {
            [GROUP_JOINED]: {
                exists: true,
                joined: true,
                reverifyRequired: true,
                memberCount: 12,
                title: '已加入的群频道',
                groupName: '已加入的群',
                groupIconUrl: null,
                createdByUserId: MY_USER_ID
            }
        };
        mocks.state.list = [makeListItem({ groupId: GROUP_JOINED })];
        renderInRouter(<MyGroupsChannelSection />);

        await waitFor(() => {
            expect(
                screen
                    .getByTestId(`channel-my-group-${GROUP_JOINED}`)
                    .getAttribute('data-state')
            ).toBe('join');
        });
        expect(
            screen.getByTestId(`channel-my-group-${GROUP_JOINED}`).textContent
        ).toContain('view.channel_group.start.reverify');
    });

    it('列表里已经有这个频道也算「进入」（lookup 还没回来时）', async () => {
        mocks.state.list = [makeListItem({ groupId: GROUP_JOINED })];
        mocks.state.lookup = {
            [GROUP_JOINED]: {
                exists: true,
                joined: false,
                memberCount: 12,
                title: '已加入的群频道',
                groupName: '已加入的群',
                groupIconUrl: null,
                createdByUserId: MY_USER_ID
            }
        };
        renderInRouter(<MyGroupsChannelSection />);

        await waitFor(() => {
            expect(
                screen
                    .getByTestId(`channel-my-group-${GROUP_JOINED}`)
                    .getAttribute('data-state')
            ).toBe('enter');
        });
    });

    it('点行跳到这个群的频道页；「群主尚未创建」的行不能点', async () => {
        const user = userEvent.setup();
        mocks.state.lookup = {
            [GROUP_JOINED]: {
                exists: true,
                joined: true,
                memberCount: 12,
                title: '已加入的群频道',
                groupName: '已加入的群',
                groupIconUrl: null,
                createdByUserId: MY_USER_ID
            },
            [GROUP_THEIRS]: { exists: false }
        };
        renderInRouter(<MyGroupsChannelSection />);

        await waitFor(() => {
            expect(
                screen
                    .getByTestId(`channel-my-group-${GROUP_THEIRS}`)
                    .getAttribute('data-state')
            ).toBe('not_created');
        });
        expect(
            (
                screen.getByTestId(
                    `channel-my-group-${GROUP_THEIRS}`
                ) as HTMLButtonElement
            ).disabled
        ).toBe(true);

        await user.click(
            screen.getByTestId(`channel-my-group-${GROUP_JOINED}`)
        );
        expect(screen.getByTestId('location-pathname').textContent).toBe(
            `/channel/group/${GROUP_JOINED}`
        );
    });

    it('挂载时把群 id 交给控制器查频道状态，并刷新自己的频道列表', async () => {
        renderInRouter(<MyGroupsChannelSection />);

        await waitFor(() => {
            expect(mocks.controller.lookup).toHaveBeenCalledWith([
                GROUP_JOINED,
                GROUP_EXISTS,
                GROUP_MINE,
                GROUP_THEIRS
            ]);
        });
        expect(mocks.controller.refreshList).toHaveBeenCalled();
    });
});

describe('MyGroupsChannelSection 列表状态', () => {
    it('没有群组：空状态', async () => {
        mocks.getUserGroupsOverview.mockResolvedValue({
            currentUserId: MY_USER_ID,
            groups: [],
            permissionsDegraded: false
        });
        renderInRouter(<MyGroupsChannelSection />);

        await waitFor(() => {
            expect(screen.getByTestId('channel-my-groups-empty')).toBeTruthy();
        });
        expect(mocks.controller.lookup).not.toHaveBeenCalled();
    });

    it('读取失败：给出提示，点「刷新」重试', async () => {
        const user = userEvent.setup();
        mocks.getUserGroupsOverview.mockRejectedValueOnce(new Error('boom'));
        renderInRouter(<MyGroupsChannelSection />);

        await waitFor(() => {
            expect(screen.getByTestId('channel-my-groups-error')).toBeTruthy();
        });
        await user.click(screen.getByTestId('channel-my-groups-refresh'));
        await waitFor(() => {
            expect(screen.getByTestId('channel-my-groups-list')).toBeTruthy();
        });
    });

    it('没开「允许好友找到我」：给出说明与「打开开关」，且不去查频道', async () => {
        const user = userEvent.setup();
        useChannelStore.setState({ enabled: false });
        renderInRouter(<MyGroupsChannelSection />);

        await waitFor(() => {
            expect(
                screen.getByTestId('channel-my-groups-presence')
            ).toBeTruthy();
        });
        expect(
            screen.getByTestId('channel-my-groups-presence').textContent
        ).toContain('view.channel_group.errors.presence_disabled');
        expect(mocks.controller.lookup).not.toHaveBeenCalled();

        await user.click(
            screen.getByTestId('channel-my-groups-enable-presence')
        );
        expect(mocks.channelController.setEnabled).toHaveBeenCalledWith(true);
    });

    it('没登录 VRChat 账号：整块不渲染', () => {
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: null }
        }));
        renderInRouter(<MyGroupsChannelSection />);
        expect(screen.queryByTestId('channel-my-groups')).toBeNull();
    });
});

describe('MyGroupsChannelSection 聚合态', () => {
    it('没聚焦任何账号：只给「聚焦账号后可用」，不列群组、不发请求', () => {
        seedOwnerScopeAccounts(['usr_a', 'usr_b']);
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: '' }
        }));

        renderInRouter(<MyGroupsChannelSection />);

        expect(
            screen.getByTestId('channel-my-groups-locked').textContent
        ).toContain('accounts.aggregate.actions_locked');
        expect(screen.queryByTestId('channel-my-groups-list')).toBeNull();
        expect(screen.queryByTestId('channel-my-groups-loading')).toBeNull();
        expect(mocks.getUserGroupsOverview).not.toHaveBeenCalled();
        expect(mocks.controller.lookup).not.toHaveBeenCalled();
    });

    it('聚焦某个账号后恢复成正常的群组列表', async () => {
        seedOwnerScopeAccounts(['usr_a', 'usr_b']);
        focusOwnerScopeAccount('usr_a');
        mocks.state.lookup = {
            [GROUP_JOINED]: {
                exists: true,
                joined: true,
                memberCount: 12,
                title: '已加入的群频道',
                groupName: '已加入的群',
                groupIconUrl: null,
                createdByUserId: MY_USER_ID
            }
        };

        renderInRouter(<MyGroupsChannelSection />);

        await waitFor(() => {
            expect(
                screen.getByTestId(`channel-my-group-${GROUP_JOINED}`)
            ).toBeTruthy();
        });
        expect(screen.queryByTestId('channel-my-groups-locked')).toBeNull();
    });
});
