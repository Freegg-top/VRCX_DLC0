// @vitest-environment jsdom

// 群组频道页：未加入时的状态卡（进度 / 每个错误码 / 创建频道）、已加入时的消息列表
// （顺序、加载更早、卡片、角色标记、撤回标记）、已读上报，以及第二批 B：
// 备份聊天记录（JSON + HTML）、管理动作（撤回 / 删除 / 置顶、禁言时长、封禁确认、解封）、被禁言时的输入区。
//
// 核心模块（store / controller / api）由另一位同事并行实现，这里 mock 掉桥接模块 `./core`；
// 落盘走两条程序命令（`app__save_vrc_reg_json_file` + `app__write_text_file_next_to`），这里也 mock 掉。

import {
    act,
    cleanup,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PropsWithChildren } from 'react';
import {
    MemoryRouter,
    Route,
    Routes,
    useLocation,
    useNavigate
} from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
    const controller = {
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
        // 邀请浮层：点一行就发「进入频道」的邀请。
        inviteToChannel: vi.fn(() => Promise.resolve({ ok: true as const })),
        exportAll: vi.fn((): Promise<GroupChannelMessage[]> =>
            Promise.resolve([])
        )
    };
    // 写 HTML 的通道（下面的命令 mock 会把调用记到这里）。
    const writeTextFile = vi.fn((_path: string, _data: string) =>
        Promise.resolve()
    );
    return {
        controller,
        state: {
            list: null as unknown,
            lookup: {} as Record<string, unknown>,
            lookupStatus: {} as Record<string, unknown>,
            lookupError: {} as Record<string, unknown>,
            active: null as unknown,
            joining: null as unknown,
            sessionError: null as unknown
        },
        joinInstanceWithFallback: vi.fn(() =>
            Promise.resolve({ status: 'opened' })
        ),
        toast: { add: vi.fn(), close: vi.fn() },
        confirm: vi.fn(() => Promise.resolve({ ok: true, reason: 'confirm' })),
        openUserDialog: vi.fn(),
        copyTextToClipboard: vi.fn(() => Promise.resolve(true)),
        openExternalLink: vi.fn(() => Promise.resolve()),
        chatController: { notifyTyping: vi.fn(), loadImage: vi.fn() },
        channelController: { setEnabled: vi.fn() },
        // 备份落盘：系统「另存为」返回的路径 + 写 HTML 的通道。
        writeTextFile,
        commands: {
            mediaDownloadDirGet: vi.fn(() =>
                Promise.resolve({ dir: 'C:\\Exports', isDefault: false })
            ),
            appSaveVrcRegJsonFile: vi.fn(
                (
                    _defaultPath: string | null,
                    _defaultName: string,
                    _json: string
                ) => Promise.resolve('')
            ),
            // 网页一侧现在走程序命令（只能写在刚才另存为的文件旁边）；这里照样记到
            // writeTextFile 上，下面的断言不用改。
            appWriteTextFileNextTo: vi.fn(
                async (
                    siblingOf: string,
                    fileName: string,
                    contents: string
                ) => {
                    const target = siblingOf.replace(/[^\\/]+$/, fileName);
                    await writeTextFile(target, contents);
                    return target;
                }
            )
        },
        getGroupProfile: vi.fn(() =>
            Promise.resolve({
                id: 'grp_1',
                name: '摸鱼群',
                iconUrl: '',
                ownerId: 'usr_me'
            })
        ),
        sendGroupInvite: vi.fn(() => Promise.resolve())
    };
});

vi.mock('./core', () => ({
    useGroupChannelStore: <T,>(selector: (state: unknown) => T): T =>
        selector(mocks.state),
    buildGroupChannelRoute: (groupId: string) => `/channel/group/${groupId}`,
    GROUP_CHANNEL_ROUTE_PREFIX: '/channel/group',
    loadGroupChannelController: () => Promise.resolve(mocks.controller),
    runGroupChannelAction: async (
        action: (controller: unknown) => unknown
    ): Promise<unknown> => action(mocks.controller),
    runGroupChannelActionDetailed: async (
        action: (controller: unknown) => unknown
    ) => {
        try {
            return { ok: true, value: await action(mocks.controller) };
        } catch (error) {
            return { ok: false, error };
        }
    }
}));

vi.mock('@/features/party/channel/channelController', () => ({
    channelController: mocks.channelController
}));

vi.mock('@/platform/tauri/bindings', () => ({ commands: mocks.commands }));
vi.mock('@/features/party/chat/chatController', () => ({
    channelController: mocks.chatController
}));
vi.mock('@/services/toastService', () => ({ toast: mocks.toast }));
vi.mock('@/services/dialogService', () => ({
    openUserDialog: mocks.openUserDialog
}));
vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: mocks.copyTextToClipboard
}));
vi.mock('@/services/shellIntegrationService', () => ({
    openExternalLink: mocks.openExternalLink
}));
vi.mock('@/services/instanceActionService', () => ({
    joinInstanceWithFallback: mocks.joinInstanceWithFallback
}));
vi.mock('@/services/entityMediaService', () => ({
    convertFileUrlToImageUrl: (url: string) => url
}));
vi.mock('@/repositories/groupProfileRepository', () => ({
    default: {
        getGroupProfile: mocks.getGroupProfile,
        sendGroupInvite: mocks.sendGroupInvite
    }
}));
// 右栏成员的位置副行要查世界名（走 react-query）：这里直接给空结果。
vi.mock('@/components/location/useLocationMetadata', () => ({
    useLocationMetadataBatch: (entries: { key: string }[]) =>
        new Map(entries.map((entry) => [entry.key, { worldName: '' }]))
}));
vi.mock('@/components/media/FadeInImage', () => ({
    FadeInImage: ({ alt }: { alt: string }) => <img alt={alt} />
}));
// jsdom 不会真的加载图片：头像组件换成直接渲染子节点的替身
vi.mock('@/ui/shadcn/avatar', () => ({
    Avatar: ({ children }: PropsWithChildren) => <span>{children}</span>,
    AvatarImage: ({ src }: { src?: string }) => <img src={src} alt="" />,
    AvatarFallback: ({ children }: PropsWithChildren) => <span>{children}</span>
}));

import { useChannelStore } from '@/features/party/channel/channelStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import type { GroupChannelMessage } from './core';
import { GroupChannelPage } from './GroupChannelPage';
import {
    GROUP_ID,
    makeActive,
    makeCard,
    makeListenTrack,
    makeMessage,
    makePresent,
    makeSender,
    makeSnapshot,
    makeStageSnapshot,
    makeWatchItem,
    MY_USER_ID,
    OTHER_USER_ID,
    renderInGroupChannelRouter
} from './groupChannelTestFixtures';

const LOOKUP_EXISTS = {
    exists: true,
    joined: false,
    title: '摸鱼群频道',
    groupName: '摸鱼群',
    groupIconUrl: null,
    createdByUserId: 'usr_owner',
    memberCount: 12
};

function seedJoined(
    overrides: Parameters<typeof makeActive>[0] = {},
    snapshotOverrides: Parameters<typeof makeSnapshot>[0] = {}
) {
    const snapshot = makeSnapshot(snapshotOverrides);
    mocks.state.active = makeActive({ snapshot, ...overrides });
    mocks.state.lookup = {
        [GROUP_ID]: { ...LOOKUP_EXISTS, joined: true }
    };
    return snapshot;
}

beforeEach(() => {
    // 群组频道的请求要带频道登录凭证：默认按「允许好友找到我」已打开来测。
    useChannelStore.setState({ enabled: true });
    useRuntimeStore.setState((state) => ({
        auth: {
            ...state.auth,
            currentUserId: MY_USER_ID,
            currentUserDisplayName: '阿七',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        }
    }));
    mocks.state.list = null;
    mocks.state.lookup = {};
    mocks.state.lookupStatus = {};
    mocks.state.lookupError = {};
    mocks.state.active = null;
    mocks.state.joining = null;
    mocks.state.sessionError = null;
    resetOwnerScopeStores();
    // 参加一起听要先二次确认：这里默认按「点了参加」来测。
    useModalStore.setState({ confirm: mocks.confirm });
    mocks.confirm.mockImplementation(() =>
        Promise.resolve({ ok: true, reason: 'confirm' })
    );
    // 个别用例会临时改掉这些实现，这里统一还原。
    mocks.controller.exportAll.mockImplementation(() => Promise.resolve([]));
    mocks.controller.deleteMessage.mockImplementation(() => Promise.resolve());
    mocks.commands.mediaDownloadDirGet.mockImplementation(() =>
        Promise.resolve({ dir: 'C:\\Exports', isDefault: false })
    );
    mocks.commands.appSaveVrcRegJsonFile.mockImplementation(() =>
        Promise.resolve('')
    );
    mocks.writeTextFile.mockImplementation(() => Promise.resolve());
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    resetOwnerScopeStores();
    useFriendRosterStore.getState().resetRoster();
});

describe('GroupChannelPage 未加入', () => {
    it('读取频道信息时显示进度', () => {
        renderInGroupChannelRouter(<GroupChannelPage />);
        expect(screen.getByTestId('group-channel-state')).toBeTruthy();
        expect(
            screen.getByTestId('group-channel-progress').textContent
        ).toContain('view.channel_group.state.loading');
        expect(mocks.controller.lookup).toHaveBeenCalledWith([GROUP_ID]);
    });

    it.each([
        ['verifying', 'view.channel_group.state.verifying'],
        ['joining', 'view.channel_group.state.joining'],
        ['creating', 'view.channel_group.state.creating']
    ] as const)('加入进度：%s', (status, key) => {
        mocks.state.lookup = { [GROUP_ID]: LOOKUP_EXISTS };
        mocks.state.joining = { groupId: GROUP_ID, status, error: null };
        renderInGroupChannelRouter(<GroupChannelPage />);
        expect(
            screen.getByTestId('group-channel-progress').textContent
        ).toContain(key);
    });

    it.each([
        'not_a_member',
        'creator_not_owner',
        'verify_unavailable',
        'verify_timeout',
        'already_exists',
        'busy',
        'banned',
        'rate_limited',
        'network'
    ])('错误码 %s：显示对应文案并给出「重试」', async (code) => {
        const user = userEvent.setup();
        mocks.state.lookup = { [GROUP_ID]: LOOKUP_EXISTS };
        mocks.state.joining = {
            groupId: GROUP_ID,
            status: 'idle',
            error: code
        };
        renderInGroupChannelRouter(<GroupChannelPage />);

        expect(screen.getByTestId('group-channel-error').textContent).toContain(
            `view.channel_group.errors.${code}`
        );
        await user.click(screen.getByTestId('group-channel-primary'));
        expect(mocks.controller.join).toHaveBeenCalledWith(GROUP_ID, {
            displayName: '阿七',
            avatarUrl: ''
        });
    });

    it('频道存在而我没加入：进页面就申请加入', async () => {
        mocks.state.lookup = { [GROUP_ID]: LOOKUP_EXISTS };
        renderInGroupChannelRouter(<GroupChannelPage />);

        await waitFor(() => {
            expect(mocks.controller.join).toHaveBeenCalledWith(GROUP_ID, {
                displayName: '阿七',
                avatarUrl: ''
            });
        });
    });

    it('核实过期（reverifyRequired）：即使已加入也重新走 join', async () => {
        mocks.state.lookup = {
            [GROUP_ID]: {
                ...LOOKUP_EXISTS,
                joined: true,
                reverifyRequired: true
            }
        };
        renderInGroupChannelRouter(<GroupChannelPage />);

        await waitFor(() => {
            expect(mocks.controller.join).toHaveBeenCalledWith(GROUP_ID, {
                displayName: '阿七',
                avatarUrl: ''
            });
        });
    });

    it('没有频道且我是群主：给「创建频道」，点了向控制器申请', async () => {
        const user = userEvent.setup();
        mocks.state.lookup = { [GROUP_ID]: { exists: false } };
        mocks.getGroupProfile.mockResolvedValue({
            id: GROUP_ID,
            name: '摸鱼群',
            iconUrl: '',
            ownerId: MY_USER_ID
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        await waitFor(() => {
            expect(screen.getByTestId('group-channel-primary')).toBeTruthy();
        });
        expect(screen.getByTestId('group-channel-primary').textContent).toBe(
            'view.channel_group.state.create'
        );
        await user.click(screen.getByTestId('group-channel-primary'));
        expect(mocks.controller.create).toHaveBeenCalledWith(GROUP_ID, {
            displayName: '阿七',
            avatarUrl: '',
            groupName: '摸鱼群',
            groupIconUrl: null
        });
    });

    it('创建成功后刷新这个群的频道信息并进入频道', async () => {
        mocks.state.lookup = { [GROUP_ID]: { exists: false } };
        mocks.getGroupProfile.mockResolvedValue({
            id: GROUP_ID,
            name: '摸鱼群',
            iconUrl: '',
            ownerId: MY_USER_ID
        });
        mocks.controller.create.mockResolvedValue(undefined);
        const user = userEvent.setup();
        renderInGroupChannelRouter(<GroupChannelPage />);

        await waitFor(() => {
            expect(screen.getByTestId('group-channel-primary')).toBeTruthy();
        });
        await user.click(screen.getByTestId('group-channel-primary'));

        // 真实软件里踩过的坑：服务器已经建好频道，页面却没有接着进入。
        await waitFor(() => {
            expect(mocks.controller.lookup).toHaveBeenCalledWith([GROUP_ID]);
            expect(mocks.controller.open).toHaveBeenCalledWith(GROUP_ID);
        });
    });

    it('频道其实已经建好（already_exists）：不再创建，直接走加入', async () => {
        mocks.state.lookup = { [GROUP_ID]: { exists: false } };
        mocks.getGroupProfile.mockResolvedValue({
            id: GROUP_ID,
            name: '摸鱼群',
            iconUrl: '',
            ownerId: MY_USER_ID
        });
        mocks.controller.create.mockRejectedValue(
            Object.assign(new Error('already_exists'), {
                code: 'already_exists'
            })
        );
        const user = userEvent.setup();
        renderInGroupChannelRouter(<GroupChannelPage />);

        await waitFor(() => {
            expect(screen.getByTestId('group-channel-primary')).toBeTruthy();
        });
        await user.click(screen.getByTestId('group-channel-primary'));

        await waitFor(() => {
            expect(mocks.controller.join).toHaveBeenCalledWith(GROUP_ID, {
                displayName: '阿七',
                avatarUrl: ''
            });
        });
        expect(mocks.toast.add).not.toHaveBeenCalled();
    });

    it('频道存在而且我以前加入过：进页面直接打开频道（不再申请加入）', async () => {
        mocks.state.lookup = {
            [GROUP_ID]: { exists: true, joined: true }
        };
        renderInGroupChannelRouter(<GroupChannelPage />);

        // 真实软件里踩过的坑：已加入的成员重开页面一直停在「正在读取频道信息…」。
        await waitFor(() => {
            expect(mocks.controller.open).toHaveBeenCalledWith(GROUP_ID);
        });
        expect(mocks.controller.join).not.toHaveBeenCalled();
        expect(mocks.controller.create).not.toHaveBeenCalled();
    });

    it('没有频道且我不是群主：只说明「只有群主可以创建」', async () => {
        mocks.state.lookup = { [GROUP_ID]: { exists: false } };
        mocks.getGroupProfile.mockResolvedValue({
            id: GROUP_ID,
            name: '摸鱼群',
            iconUrl: '',
            ownerId: 'usr_owner'
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        await waitFor(() => {
            expect(
                screen.getByTestId('group-channel-state').textContent
            ).toContain('view.channel_group.state.not_owner_description');
        });
        expect(screen.queryByTestId('group-channel-primary')).toBeNull();
    });

    it('没开「允许好友找到我」：说明原因并给出「打开开关并重试」', async () => {
        const user = userEvent.setup();
        useChannelStore.setState({ enabled: false });
        renderInGroupChannelRouter(<GroupChannelPage />);

        expect(screen.getByTestId('group-channel-state').textContent).toContain(
            'view.channel_group.errors.presence_disabled'
        );
        expect(mocks.controller.lookup).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('group-channel-primary'));
        expect(mocks.channelController.setEnabled).toHaveBeenCalledWith(true);
    });

    it('加入失败原因是 presence_disabled：给「打开开关并重试」而不是普通重试', async () => {
        const user = userEvent.setup();
        mocks.state.lookup = { [GROUP_ID]: LOOKUP_EXISTS };
        mocks.state.joining = {
            groupId: GROUP_ID,
            status: 'idle',
            error: 'presence_disabled'
        };
        renderInGroupChannelRouter(<GroupChannelPage />);

        expect(screen.getByTestId('group-channel-primary').textContent).toBe(
            'view.channel_group.state.enable_presence'
        );
        await user.click(screen.getByTestId('group-channel-primary'));
        expect(mocks.channelController.setEnabled).toHaveBeenCalledWith(true);
    });

    it('返回按钮回到频道页', async () => {
        const user = userEvent.setup();
        renderInGroupChannelRouter(<GroupChannelPage />);
        await user.click(screen.getByTestId('group-channel-back'));
        expect(screen.getByTestId('location-pathname').textContent).toBe(
            '/channel'
        );
    });
});

describe('GroupChannelPage 已加入', () => {
    it('顶栏：频道名、成员数 · 在线数；进入页面时 open，离开页面时不再自己 close', () => {
        seedJoined(
            {},
            { channel: { ...makeSnapshot().channel, memberCount: 12 } }
        );
        const view = renderInGroupChannelRouter(<GroupChannelPage />);

        expect(
            screen.getByTestId('group-channel-header-meta').textContent
        ).toBe('view.channel_group.header.meta');
        expect(mocks.controller.open).toHaveBeenCalledWith(GROUP_ID);
        view.unmount();
        // 会话的寿命由 `GroupChannelSessionHost` 决定（去网易云页面一起听时还要留着）
        expect(mocks.controller.close).not.toHaveBeenCalled();
    });

    it('消息按时间顺序：旧的在上、新的在下', () => {
        seedJoined({
            order: [1, 2, 3],
            messages: {
                1: makeMessage(1, { text: '第一条' }),
                2: makeMessage(2, { text: '第二条' }),
                3: makeMessage(3, { text: '第三条' })
            }
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        const rows = screen.getAllByTestId('group-message');
        expect(rows.map((row) => row.getAttribute('data-seq'))).toEqual([
            '1',
            '2',
            '3'
        ]);
        expect(rows[0].textContent).toContain('第一条');
        expect(rows[2].textContent).toContain('第三条');
    });

    it('有更早的消息：顶部出现「加载更早的消息」，点了向控制器要', async () => {
        const user = userEvent.setup();
        seedJoined({
            hasOlder: true,
            order: [5],
            messages: { 5: makeMessage(5) }
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        const button = screen.getByTestId('group-load-older');
        expect(button.textContent).toBe('view.channel_group.list.load_older');
        await user.click(button);
        expect(mocks.controller.loadOlder).toHaveBeenCalled();
    });

    it('没有更早的消息：不显示按钮；没有消息：空状态', () => {
        seedJoined();
        renderInGroupChannelRouter(<GroupChannelPage />);
        expect(screen.queryByTestId('group-load-older')).toBeNull();
        expect(screen.getByTestId('group-channel-empty')).toBeTruthy();
    });

    it('角色标记：群主 / 管理员有，普通成员没有', () => {
        seedJoined({
            order: [1, 2, 3],
            messages: {
                1: makeMessage(1, {
                    from: makeSender('usr_owner', '群主', 'owner')
                }),
                2: makeMessage(2, {
                    from: makeSender('usr_mgr', '管理', 'manager')
                }),
                3: makeMessage(3, {
                    from: makeSender(OTHER_USER_ID, '小B', 'member')
                })
            }
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        // 只看聊天区里的消息（右栏成员面板里也有角色标记）。
        const chat = screen.getByTestId('group-channel-scroll');
        const badges = within(chat).getAllByTestId('group-role-badge');
        expect(badges.map((badge) => badge.getAttribute('data-role'))).toEqual([
            'owner',
            'manager'
        ]);
        expect(badges[0].textContent).toBe(
            'view.channel_group.message.role_owner'
        );
        expect(badges[1].textContent).toBe(
            'view.channel_group.message.role_manager'
        );
    });

    it('被撤回 / 被删除的消息：居中灰字', () => {
        seedJoined({
            order: [1, 2],
            messages: {
                1: makeMessage(1, { removed: 'recalled' }),
                2: makeMessage(2, { removed: 'deleted' })
            }
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        const rows = screen.getAllByTestId('group-removed-message');
        expect(rows[0].textContent).toBe('view.channel_group.message.recalled');
        expect(rows[1].textContent).toBe('view.channel_group.message.deleted');
    });

    it('系统行：居中灰字', () => {
        seedJoined({
            order: [1],
            messages: {
                1: makeMessage(1, { kind: 'system', text: '有人加入了频道' })
            }
        });
        renderInGroupChannelRouter(<GroupChannelPage />);
        expect(screen.getByTestId('group-system-message').textContent).toBe(
            '有人加入了频道'
        );
    });

    it('卡片：公告 / 开房（带「加入」按钮，走现有进房能力）/ 活动', async () => {
        const user = userEvent.setup();
        seedJoined({
            order: [1, 2, 3],
            messages: {
                1: makeMessage(1, {
                    kind: 'card',
                    card: makeCard({
                        type: 'announcement',
                        title: '公告标题',
                        text: '公告正文'
                    })
                }),
                2: makeMessage(2, {
                    kind: 'card',
                    card: makeCard({
                        type: 'instance',
                        title: '开房标题',
                        text: '来玩',
                        location: 'wrld_x:12345',
                        worldId: 'wrld_x',
                        worldName: '摸鱼世界'
                    })
                }),
                3: makeMessage(3, {
                    kind: 'card',
                    card: makeCard({
                        type: 'event',
                        title: '活动标题',
                        text: '活动正文'
                    })
                })
            }
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        const announcement = screen.getByTestId('group-card-announcement');
        expect(announcement.textContent).toContain('公告标题');
        expect(announcement.textContent).toContain('公告正文');

        const instance = screen.getByTestId('group-card-instance');
        expect(instance.textContent).toContain('摸鱼世界');

        await user.click(screen.getByTestId('group-card-instance-join'));
        expect(mocks.joinInstanceWithFallback).toHaveBeenCalledWith(
            'wrld_x:12345',
            ''
        );

        const event = screen.getByTestId('group-card-event');
        expect(event.textContent).toContain('活动标题');
        expect(event.textContent).toContain('活动正文');
    });

    it('图片消息：向接口要数据', async () => {
        seedJoined({
            order: [1],
            messages: {
                1: makeMessage(1, {
                    kind: 'image',
                    text: '',
                    image: {
                        imageId: 'img_1',
                        mime: 'image/png',
                        width: 4,
                        height: 3,
                        expired: false
                    }
                })
            }
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        await waitFor(() => {
            expect(mocks.controller.loadImage).toHaveBeenCalledWith('img_1');
        });
    });

    it('已过期图片：不请求，直接显示「图片已过期」', () => {
        seedJoined({
            order: [1],
            messages: {
                1: makeMessage(1, {
                    kind: 'image',
                    text: '',
                    image: {
                        imageId: 'img_2',
                        mime: 'image/png',
                        width: 4,
                        height: 3,
                        expired: true
                    }
                })
            }
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        expect(screen.getByTestId('group-message').textContent).toContain(
            'view.channel.chat.image_expired'
        );
        expect(mocks.controller.loadImage).not.toHaveBeenCalled();
    });

    it('引用回复：显示被引用那条的作者与原文', () => {
        seedJoined({
            order: [1, 2],
            messages: {
                1: makeMessage(1, {
                    from: makeSender(OTHER_USER_ID, '小B'),
                    text: '被引用的原文'
                }),
                2: makeMessage(2, { replyTo: 1, text: '回复' })
            }
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        expect(screen.getByTestId('group-reply-line').textContent).toContain(
            'view.channel.chat.quote_line'
        );
    });

    it('回应胶囊：点了向控制器切换', async () => {
        const user = userEvent.setup();
        seedJoined({
            order: [1],
            messages: {
                1: makeMessage(1, {
                    reactions: { heart: [OTHER_USER_ID] }
                })
            }
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        const pill = within(screen.getByTestId('group-message')).getByRole(
            'button',
            { name: 'view.channel.chat.reaction_heart' }
        );
        await user.click(pill);
        expect(mocks.controller.toggleReaction).toHaveBeenCalledWith(
            1,
            'heart',
            true
        );
    });

    it('在底部且页面可见：把已读位置推到最新', async () => {
        seedJoined(
            {
                order: [1, 2],
                messages: { 1: makeMessage(1), 2: makeMessage(2) }
            },
            {
                me: {
                    userId: MY_USER_ID,
                    role: 'member',
                    mutedUntilMs: null,
                    lastReadSeq: 1
                }
            }
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        await waitFor(() => {
            expect(mocks.controller.markRead).toHaveBeenCalledWith(2);
        });
    });

    it('已经读到最新：不再上报', () => {
        seedJoined(
            {
                order: [1],
                messages: { 1: makeMessage(1) }
            },
            {
                me: {
                    userId: MY_USER_ID,
                    role: 'member',
                    mutedUntilMs: null,
                    lastReadSeq: 1
                }
            }
        );
        renderInGroupChannelRouter(<GroupChannelPage />);
        expect(mocks.controller.markRead).not.toHaveBeenCalled();
    });

    it('输入区：回车发送文字消息', async () => {
        const user = userEvent.setup();
        seedJoined({
            order: [],
            messages: {},
            present: [makePresent(MY_USER_ID, '阿七', 'owner')]
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        const input = screen.getByPlaceholderText(
            'view.channel.chat.composer_placeholder'
        );
        await user.type(input, '大家好{Enter}');
        expect(mocks.controller.sendMessage).toHaveBeenCalledWith('大家好', {
            replyTo: null,
            mentions: []
        });
    });

    it('置顶栏：有置顶消息时显示，点开列出置顶', async () => {
        const user = userEvent.setup();
        seedJoined(
            {
                order: [1, 2],
                messages: {
                    1: makeMessage(1, { text: '置顶的那条' }),
                    2: makeMessage(2, { text: '普通消息' })
                }
            },
            { channel: { ...makeSnapshot().channel, pinned: [1] } }
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        expect(screen.getByTestId('group-pinned-bar').textContent).toContain(
            'view.channel.chat.quote_line'
        );
        await user.click(screen.getByTestId('group-pinned-bar'));
        // 置顶列表浮层：标题 + 那条消息的原文（消息列表里也有同一条，所以取全部）。
        expect(screen.getByText('view.channel.chat.pinned_title')).toBeTruthy();
        expect(screen.getAllByText('置顶的那条').length).toBeGreaterThan(1);
    });

    it('管理员操作：右栏成员面板里禁言（选时长）/ 封禁（先确认）', async () => {
        const user = userEvent.setup();
        seedJoined(
            {
                order: [],
                messages: {},
                present: [
                    makePresent(MY_USER_ID, '阿七', 'owner'),
                    makePresent(OTHER_USER_ID, '小B', 'member')
                ]
            },
            {
                me: {
                    userId: MY_USER_ID,
                    role: 'owner',
                    mutedUntilMs: null,
                    lastReadSeq: 0
                }
            }
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        // 行尾的「更多」菜单里选一个时长才真正禁言。
        await user.click(
            screen.getByTestId(`group-panel-member-menu-${OTHER_USER_ID}`)
        );
        expect(mocks.controller.mute).not.toHaveBeenCalled();
        await user.click(
            await screen.findByTestId(
                `group-panel-member-mute-${OTHER_USER_ID}-60`
            )
        );
        expect(mocks.controller.mute).toHaveBeenCalledWith(OTHER_USER_ID, 60);

        // 再打开菜单封禁同一个人：先弹确认。
        await user.click(
            screen.getByTestId(`group-panel-member-menu-${OTHER_USER_ID}`)
        );
        await user.click(
            await screen.findByTestId(`group-panel-member-ban-${OTHER_USER_ID}`)
        );
        expect(mocks.controller.ban).not.toHaveBeenCalled();
        await user.click(screen.getByTestId('group-ban-confirm'));
        expect(mocks.controller.ban).toHaveBeenCalledWith(OTHER_USER_ID);
    });

    it('普通成员：成员面板里没有管理菜单', async () => {
        seedJoined(
            {
                order: [],
                messages: {},
                present: [
                    makePresent(MY_USER_ID, '阿七', 'member'),
                    makePresent(OTHER_USER_ID, '小B', 'member')
                ]
            },
            {
                me: {
                    userId: MY_USER_ID,
                    role: 'member',
                    mutedUntilMs: null,
                    lastReadSeq: 0
                }
            }
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        expect(
            screen.queryByTestId(`group-panel-member-menu-${OTHER_USER_ID}`)
        ).toBeNull();
        expect(
            screen.queryByTestId(`group-panel-member-mute-${OTHER_USER_ID}`)
        ).toBeNull();
        expect(
            screen.queryByTestId(`group-panel-member-ban-${OTHER_USER_ID}`)
        ).toBeNull();
    });

    it('删除别人的消息：管理员点「更多 → 删除」走同一个删除接口', async () => {
        const user = userEvent.setup();
        seedJoined(
            {
                order: [1],
                messages: {
                    1: makeMessage(1, {
                        from: makeSender(OTHER_USER_ID, '小B')
                    })
                }
            },
            {
                me: {
                    userId: MY_USER_ID,
                    role: 'manager',
                    mutedUntilMs: null,
                    lastReadSeq: 0
                }
            }
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        const row = screen.getByTestId('group-message');
        await user.hover(row);
        await user.click(
            within(row).getByRole('button', {
                name: 'view.channel.chat.more'
            })
        );
        await user.click(await screen.findByText('view.channel.chat.delete'));
        expect(mocks.controller.deleteMessage).toHaveBeenCalledWith(1);
    });
});

/** 以某个身份打开一个已经加入的频道。 */
function seedRole(
    role: 'owner' | 'manager' | 'member',
    overrides: Parameters<typeof makeActive>[0] = {},
    meOverrides: { mutedUntilMs?: number | null; lastReadSeq?: number } = {}
) {
    return seedJoined(overrides, {
        me: {
            userId: MY_USER_ID,
            role,
            mutedUntilMs: meOverrides.mutedUntilMs ?? null,
            lastReadSeq: meOverrides.lastReadSeq ?? 0
        }
    });
}

function makeMe(role: 'owner' | 'manager' | 'member') {
    return {
        userId: MY_USER_ID,
        role,
        mutedUntilMs: null,
        lastReadSeq: 0
    } as const;
}

describe('GroupChannelPage 三栏', () => {
    it('已加入：左栏 / 聊天 / 右栏三栏都在', () => {
        seedJoined();
        renderInGroupChannelRouter(<GroupChannelPage />);

        expect(screen.getByTestId('group-channel-side-panel')).toBeTruthy();
        expect(screen.getByTestId('group-channel-chat-slot')).toBeTruthy();
        expect(screen.getByTestId('group-channel-members-panel')).toBeTruthy();
        expect(screen.getByTestId('group-item-chat')).toBeTruthy();
        expect(screen.getByTestId('group-item-listen')).toBeTruthy();
        expect(screen.getByTestId('group-item-watch')).toBeTruthy();
        // 顶栏的成员浮层按钮没了（右栏常驻）。
        expect(screen.queryByTestId('group-channel-members')).toBeNull();
    });

    it('右栏成员面板底部：打开邀请浮层，点好友一行就发「进入频道」的邀请', async () => {
        const user = userEvent.setup();
        seedJoined();
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: MY_USER_ID,
            friendsById: {
                usr_friend: {
                    id: 'usr_friend',
                    displayName: '好友甲',
                    $presence: { kind: 'offline', sinceMs: null }
                },
                [OTHER_USER_ID]: {
                    id: OTHER_USER_ID,
                    displayName: '小B',
                    $presence: { kind: 'offline', sinceMs: null }
                }
            }
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        await user.click(screen.getByTestId('group-members-invite'));
        const panel = await screen.findByTestId('group-invite-popover');
        // 已经在频道里的人（小B）不再列。
        expect(
            within(panel).queryByTestId(`group-invite-friend-${OTHER_USER_ID}`)
        ).toBeNull();
        await user.click(within(panel).getByTestId('group-invite-usr_friend'));
        await waitFor(() => {
            expect(mocks.controller.inviteToChannel).toHaveBeenCalledWith(
                GROUP_ID,
                'usr_friend'
            );
        });
        // 不再发 VRChat 入群邀请。
        expect(mocks.sendGroupInvite).not.toHaveBeenCalled();
    });

    it('一起听：向控制器申请参加，成功后跳到网易云页', async () => {
        const user = userEvent.setup();
        seedJoined();
        renderInGroupChannelRouter(<GroupChannelPage />);

        await user.click(screen.getByTestId('group-item-listen'));
        await waitFor(() => {
            expect(mocks.controller.setStage).toHaveBeenCalledWith(
                GROUP_ID,
                'listen'
            );
        });
        await waitFor(() => {
            expect(screen.getByTestId('location-pathname').textContent).toBe(
                '/netease-music'
            );
        });
    });

    it('一起听失败（busy）：弹提示，不跳转', async () => {
        const user = userEvent.setup();
        seedJoined();
        mocks.controller.setStage.mockImplementation(() =>
            Promise.reject({ code: 'busy' })
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        await user.click(screen.getByTestId('group-item-listen'));
        await waitFor(() => {
            expect(mocks.toast.add).toHaveBeenCalledWith(
                expect.objectContaining({ type: 'error' })
            );
        });
        expect(screen.getByTestId('location-pathname').textContent).toBe(
            `/channel/group/${GROUP_ID}`
        );
        mocks.controller.setStage.mockImplementation(() =>
            Promise.resolve({ ok: true })
        );
    });

    it('已经在参加一起听：不再发请求，直接跳页', async () => {
        const user = userEvent.setup();
        seedJoined(
            {},
            {
                me: {
                    ...makeMe('member'),
                    stage: 'listen'
                }
            }
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        await user.click(screen.getByTestId('group-item-listen'));
        await waitFor(() => {
            expect(screen.getByTestId('location-pathname').textContent).toBe(
                '/netease-music'
            );
        });
        expect(mocks.controller.setStage).not.toHaveBeenCalled();
    });

    it('放映厅：跳到这个群的放映厅页', async () => {
        const user = userEvent.setup();
        seedJoined();
        renderInGroupChannelRouter(<GroupChannelPage />);

        await user.click(screen.getByTestId('group-item-watch'));
        await waitFor(() => {
            expect(screen.getByTestId('location-pathname').textContent).toBe(
                `/channel/group/${GROUP_ID}/cinema`
            );
        });
        expect(mocks.controller.setStage).not.toHaveBeenCalled();
    });

    it('老 store（没有活动快照）：三栏照常，入口显示「没有在播放」', () => {
        seedJoined();
        renderInGroupChannelRouter(<GroupChannelPage />);

        expect(screen.getByTestId('group-channel-side-panel')).toBeTruthy();
        expect(screen.getByTestId('group-channel-members-panel')).toBeTruthy();
        expect(screen.getByTestId('group-item-listen').textContent).toContain(
            'view.channel.common.nothing_playing'
        );
        expect(screen.getByTestId('group-item-watch').textContent).toContain(
            'view.channel.common.nothing_playing'
        );
        expect(screen.queryByTestId('group-members-group-watch')).toBeNull();
    });

    it('右栏：按「在放映厅 / 在听歌 / 在线」分组，角色标记照常', () => {
        seedJoined({
            present: [
                makePresent(MY_USER_ID, '阿七', 'owner'),
                makePresent(OTHER_USER_ID, '小B', 'member'),
                makePresent('usr_mgr', '管理', 'manager')
            ],
            listen: makeStageSnapshot({
                participants: [OTHER_USER_ID],
                state: {
                    kind: 'listen',
                    queue: [makeListenTrack()],
                    currentUid: 'n1',
                    positionMs: 0,
                    playing: true
                }
            }),
            watch: makeStageSnapshot({
                participants: ['usr_mgr'],
                state: {
                    kind: 'watch',
                    queue: [makeWatchItem()],
                    currentUid: 'w1',
                    positionMs: 0,
                    playing: false
                }
            })
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        const watch = screen.getByTestId('group-members-group-watch');
        expect(watch.textContent).toContain('view.channel.shell.group_watch');
        expect(
            within(watch).getByTestId('group-panel-member-usr_mgr')
        ).toBeTruthy();

        const listen = screen.getByTestId('group-members-group-listen');
        expect(listen.textContent).toContain('view.channel.shell.group_listen');
        expect(
            within(listen).getByTestId(`group-panel-member-${OTHER_USER_ID}`)
        ).toBeTruthy();

        const online = screen.getByTestId('group-members-group-online');
        expect(online.textContent).toContain('view.channel.shell.group_online');
        expect(
            within(online).getByTestId(`group-panel-member-${MY_USER_ID}`)
        ).toBeTruthy();

        // 群主 / 管理员有角色标记，普通成员没有。
        expect(
            within(online).getByTestId(`group-panel-member-${MY_USER_ID}`)
                .textContent
        ).toContain('view.channel_group.message.role_owner');
        expect(
            within(listen).getByTestId(`group-panel-member-${OTHER_USER_ID}`)
                .textContent
        ).not.toContain('view.channel_group.message.role');

        // 入口上显示当前这一条与参加人数。
        expect(screen.getByTestId('group-item-listen').textContent).toContain(
            'view.channel.shell.title_quoted'
        );
        expect(screen.getByTestId('group-item-watch').textContent).toContain(
            'view.channel.common.watching_count'
        );

        // 底部给出已核实的成员总数。
        expect(screen.getByTestId('group-members-all').textContent).toContain(
            'view.channel_group.members.all_title'
        );
    });

    it('搜索框：按名字过滤在线成员', async () => {
        const user = userEvent.setup();
        seedJoined({
            present: [
                makePresent(MY_USER_ID, '阿七', 'owner'),
                makePresent(OTHER_USER_ID, '小B', 'member')
            ]
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        await user.type(screen.getByTestId('group-members-search'), '小B');
        expect(
            screen.getByTestId(`group-panel-member-${OTHER_USER_ID}`)
        ).toBeTruthy();
        expect(
            screen.queryByTestId(`group-panel-member-${MY_USER_ID}`)
        ).toBeNull();

        await user.clear(screen.getByTestId('group-members-search'));
        await user.type(screen.getByTestId('group-members-search'), '找不到');
        expect(screen.getByTestId('group-members-empty').textContent).toBe(
            'view.channel_group.members.no_match'
        );
    });

    it('仅房主可控制 / VIP 歌曲：群主点了交给控制器；普通成员看不到', async () => {
        const user = userEvent.setup();
        seedRole('owner');
        const ownerView = renderInGroupChannelRouter(<GroupChannelPage />);

        await user.click(screen.getByTestId('group-host-only-switch'));
        expect(mocks.controller.updateChannel).toHaveBeenCalledWith({
            hostOnlyControls: true
        });

        await user.click(screen.getByTestId('group-vip-policy-trial'));
        expect(mocks.controller.updateChannel).toHaveBeenCalledWith({
            vipSongPolicy: 'trial'
        });
        ownerView.unmount();

        seedRole('member');
        renderInGroupChannelRouter(<GroupChannelPage />);
        expect(screen.queryByTestId('group-host-only-switch')).toBeNull();
        expect(screen.queryByTestId('group-settings-vip-song')).toBeNull();
    });

    it('我被禁言：左栏出现禁言提示', () => {
        seedRole(
            'member',
            { order: [], messages: {} },
            { mutedUntilMs: Date.now() + 10 * 60_000 }
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        expect(screen.getByTestId('group-side-muted').textContent).toContain(
            'view.channel_group.composer_muted'
        );
    });
});

describe('GroupChannelPage 备份聊天记录', () => {
    async function openBackupDialog(
        user: ReturnType<typeof userEvent.setup>
    ): Promise<void> {
        await user.click(screen.getByTestId('group-settings-backup'));
        await screen.findByTestId('group-backup-dialog');
    }

    it('左栏设置区：普通成员只有「邀请好友进群」；管理员多「备份」；群主再多「频道设置」', () => {
        seedRole('member');
        const memberView = renderInGroupChannelRouter(<GroupChannelPage />);
        expect(screen.getByTestId('group-settings-invite')).toBeTruthy();
        expect(screen.queryByTestId('group-settings-backup')).toBeNull();
        expect(screen.queryByTestId('group-settings-open')).toBeNull();
        memberView.unmount();

        seedRole('manager');
        const managerView = renderInGroupChannelRouter(<GroupChannelPage />);
        expect(screen.getByTestId('group-settings-backup')).toBeTruthy();
        expect(screen.queryByTestId('group-settings-open')).toBeNull();
        managerView.unmount();

        seedRole('owner');
        renderInGroupChannelRouter(<GroupChannelPage />);
        expect(screen.getByTestId('group-settings-backup')).toBeTruthy();
        expect(screen.getByTestId('group-settings-open')).toBeTruthy();
    });

    it('备份：确认 → 读取全部消息 → JSON 与同名 HTML 写进同一个文件夹', async () => {
        const user = userEvent.setup();
        seedRole('owner');
        mocks.controller.exportAll.mockImplementation(() =>
            Promise.resolve([
                makeMessage(1, { text: '第一条' }),
                makeMessage(2, {
                    kind: 'image',
                    text: '',
                    image: {
                        imageId: 'img_1',
                        mime: 'image/png',
                        width: 4,
                        height: 3,
                        expired: false
                    }
                }),
                makeMessage(3, { removed: 'recalled' })
            ])
        );
        mocks.commands.appSaveVrcRegJsonFile.mockImplementation(() =>
            Promise.resolve('C:\\Exports\\摸鱼群-20261219-1830.json')
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        await openBackupDialog(user);
        expect(screen.getByTestId('group-backup-dialog').textContent).toContain(
            'view.channel_group.backup_description'
        );
        expect(mocks.controller.exportAll).not.toHaveBeenCalled();

        await user.click(screen.getByTestId('group-backup-confirm'));

        await waitFor(() => {
            expect(mocks.writeTextFile).toHaveBeenCalledTimes(1);
        });
        expect(mocks.controller.exportAll).toHaveBeenCalledTimes(1);

        // JSON：文件名 `<群组名>-<yyyyMMdd-HHmm>.json`，默认停在软件平时的导出目录。
        const [directory, fileName, json] =
            mocks.commands.appSaveVrcRegJsonFile.mock.calls[0];
        expect(directory).toBe('C:\\Exports');
        expect(fileName).toMatch(/^摸鱼群-\d{8}-\d{4}\.json$/);
        const payload = JSON.parse(String(json));
        expect(payload.channel.groupId).toBe(GROUP_ID);
        expect(payload.messageCount).toBe(3);
        expect(payload.exportedAt).toBeGreaterThan(0);
        expect(payload.messages.map((row: { seq: number }) => row.seq)).toEqual(
            [1, 2, 3]
        );
        // 不带图片字节，也不带任何凭证。
        expect(payload.messages[1].image).toEqual({
            imageId: 'img_1',
            mime: 'image/png',
            width: 4,
            height: 3,
            expired: false
        });
        expect(String(json)).not.toContain('party_token');

        // HTML：同一个基础名，就写在 JSON 旁边。
        const [htmlPath, html] = mocks.writeTextFile.mock.calls[0];
        expect(htmlPath).toBe('C:\\Exports\\摸鱼群-20261219-1830.html');
        expect(String(html)).toContain('<!doctype html>');
        expect(String(html)).toContain('view.channel_group.backup_image');
        expect(mocks.toast.add).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'success',
                title: 'view.channel_group.backup_done'
            })
        );
        // 存完就关掉。
        expect(screen.queryByTestId('group-backup-dialog')).toBeNull();
    });

    it('备份的 HTML 会把正文里的尖括号转义掉', async () => {
        const user = userEvent.setup();
        seedRole('manager');
        mocks.controller.exportAll.mockImplementation(() =>
            Promise.resolve([makeMessage(1, { text: '<b>&</b>' })])
        );
        mocks.commands.appSaveVrcRegJsonFile.mockImplementation(() =>
            Promise.resolve('C:\\Exports\\x.json')
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        await openBackupDialog(user);
        await user.click(screen.getByTestId('group-backup-confirm'));

        await waitFor(() => {
            expect(mocks.writeTextFile).toHaveBeenCalledTimes(1);
        });
        const html = String(mocks.writeTextFile.mock.calls[0][1]);
        expect(html).toContain('&lt;b&gt;&amp;&lt;/b&gt;');
        expect(html).not.toContain('<b>');
    });

    it('聊天记录太多但带回了最近的一部分：照样保存，并提示不完整', async () => {
        const user = userEvent.setup();
        seedRole('owner');
        mocks.controller.exportAll.mockImplementation(() =>
            Promise.reject(
                Object.assign(new Error('export_truncated'), {
                    code: 'export_truncated',
                    messages: [makeMessage(9, { text: '最后一条' })]
                })
            )
        );
        mocks.commands.appSaveVrcRegJsonFile.mockImplementation(() =>
            Promise.resolve('C:\\Exports\\x.json')
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        await openBackupDialog(user);
        await user.click(screen.getByTestId('group-backup-confirm'));

        await waitFor(() => {
            expect(mocks.writeTextFile).toHaveBeenCalledTimes(1);
        });
        expect(mocks.toast.add).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'warning',
                title: 'view.channel_group.backup_truncated_saved'
            })
        );
    });

    it('聊天记录太多又没带回内容：如实说明，一个文件都不写', async () => {
        const user = userEvent.setup();
        seedRole('owner');
        mocks.controller.exportAll.mockImplementation(() =>
            Promise.reject(
                Object.assign(new Error('export_truncated'), {
                    code: 'export_truncated'
                })
            )
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        await openBackupDialog(user);
        await user.click(screen.getByTestId('group-backup-confirm'));

        expect(await screen.findByTestId('group-backup-error')).toHaveProperty(
            'textContent',
            expect.stringContaining('view.channel_group.backup_truncated')
        );
        expect(mocks.commands.appSaveVrcRegJsonFile).not.toHaveBeenCalled();
        expect(mocks.writeTextFile).not.toHaveBeenCalled();
    });

    it('服务器说没权限（forbidden）：说明只有群主 / 管理员能备份', async () => {
        const user = userEvent.setup();
        seedRole('manager');
        mocks.controller.exportAll.mockImplementation(() =>
            Promise.reject(
                Object.assign(new Error('forbidden'), { code: 'forbidden' })
            )
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        await openBackupDialog(user);
        await user.click(screen.getByTestId('group-backup-confirm'));

        expect(
            (await screen.findByTestId('group-backup-error')).textContent
        ).toBe('view.channel_group.backup_forbidden');
        expect(mocks.commands.appSaveVrcRegJsonFile).not.toHaveBeenCalled();
    });

    it('写文件失败：弹提示，对话框留在原地', async () => {
        const user = userEvent.setup();
        seedRole('owner');
        mocks.commands.appSaveVrcRegJsonFile.mockImplementation(() =>
            Promise.reject(new Error('disk full'))
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        await openBackupDialog(user);
        await user.click(screen.getByTestId('group-backup-confirm'));

        expect(
            (await screen.findByTestId('group-backup-error')).textContent
        ).toBe('view.channel_group.backup_write_failed');
        expect(mocks.toast.add).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'error',
                title: 'view.channel_group.backup_write_failed'
            })
        );
    });

    it('JSON 存下了、HTML 没写出来：提示阅读页失败', async () => {
        const user = userEvent.setup();
        seedRole('owner');
        mocks.commands.appSaveVrcRegJsonFile.mockImplementation(() =>
            Promise.resolve('C:\\Exports\\x.json')
        );
        mocks.writeTextFile.mockImplementation(() =>
            Promise.reject(new Error('permission denied'))
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        await openBackupDialog(user);
        await user.click(screen.getByTestId('group-backup-confirm'));

        await waitFor(() => {
            expect(mocks.toast.add).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'warning',
                    title: 'view.channel_group.backup_html_failed'
                })
            );
        });
    });

    it('在「另存为」里点了取消：回到确认页，不写文件', async () => {
        const user = userEvent.setup();
        seedRole('owner');
        renderInGroupChannelRouter(<GroupChannelPage />);

        await openBackupDialog(user);
        await user.click(screen.getByTestId('group-backup-confirm'));

        await waitFor(() => {
            expect(mocks.commands.appSaveVrcRegJsonFile).toHaveBeenCalledTimes(
                1
            );
        });
        expect(mocks.writeTextFile).not.toHaveBeenCalled();
        expect(screen.getByTestId('group-backup-dialog')).toBeTruthy();
        expect(screen.queryByTestId('group-backup-error')).toBeNull();
    });
});

describe('GroupChannelPage 频道设置', () => {
    it('群主改名：交给控制器的标题去掉了首尾空白', async () => {
        const user = userEvent.setup();
        seedRole('owner');
        renderInGroupChannelRouter(<GroupChannelPage />);

        await user.click(screen.getByTestId('group-settings-open'));
        const input = await screen.findByTestId('group-settings-name');
        await user.clear(input);
        await user.type(input, '  新的频道名  ');
        await user.click(screen.getByTestId('group-settings-save'));

        expect(mocks.controller.updateChannel).toHaveBeenCalledWith({
            title: '新的频道名',
            verifyRequired: false
        });
        expect(mocks.toast.add).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'success',
                title: 'view.channel_group.settings_saved'
            })
        );
    });

    it('频道名最多 40 个字符；留空不让保存', async () => {
        const user = userEvent.setup();
        seedRole('owner');
        renderInGroupChannelRouter(<GroupChannelPage />);

        await user.click(screen.getByTestId('group-settings-open'));
        const input = await screen.findByTestId('group-settings-name');
        await user.clear(input);
        await user.type(input, 'a'.repeat(50));
        expect((input as HTMLInputElement).value).toHaveLength(40);

        await user.clear(input);
        await user.click(screen.getByTestId('group-settings-save'));
        expect(mocks.controller.updateChannel).not.toHaveBeenCalled();
        expect(screen.getByTestId('group-settings-error').textContent).toBe(
            'view.channel_group.settings_name_empty'
        );
    });
});

describe('GroupChannelPage 管理动作', () => {
    it('作者撤回自己的消息；群主 / 管理员还能删除任何人的消息（包括自己的）', async () => {
        const user = userEvent.setup();
        seedRole('manager', {
            order: [1],
            messages: {
                1: makeMessage(1, { from: makeSender(MY_USER_ID, '阿七') })
            }
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        const row = screen.getByTestId('group-message');
        await user.hover(row);
        await user.click(
            within(row).getByRole('button', {
                name: 'view.channel.chat.more'
            })
        );
        await user.click(await screen.findByText('view.channel.chat.recall'));
        expect(mocks.controller.deleteMessage).toHaveBeenCalledWith(1);

        await user.hover(row);
        await user.click(
            within(row).getByRole('button', {
                name: 'view.channel.chat.more'
            })
        );
        await user.click(await screen.findByText('view.channel.chat.delete'));
        expect(mocks.controller.deleteMessage).toHaveBeenCalledTimes(2);
    });

    it('普通成员：别人的消息没有「更多」菜单（里面一条都没有），也没有删除 / 置顶', async () => {
        const user = userEvent.setup();
        seedRole('member', {
            order: [1],
            messages: {
                1: makeMessage(1, { from: makeSender(OTHER_USER_ID, '小B') })
            }
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        const row = screen.getByTestId('group-message');
        await user.hover(row);
        expect(
            within(row).queryByRole('button', {
                name: 'view.channel.chat.more'
            })
        ).toBeNull();
        expect(screen.queryByText('view.channel.chat.delete')).toBeNull();
        expect(screen.queryByText('view.channel.chat.pin')).toBeNull();
    });

    it('置顶 / 取消置顶：按当前的置顶列表算好再交给控制器', async () => {
        const user = userEvent.setup();
        seedJoined(
            {
                order: [1, 2],
                messages: {
                    1: makeMessage(1, { text: '第一条' }),
                    2: makeMessage(2, { text: '第二条' })
                }
            },
            {
                me: makeMe('manager'),
                channel: { ...makeSnapshot().channel, pinned: [2] }
            }
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        const first = screen.getAllByTestId('group-message')[0];
        await user.hover(first);
        await user.click(
            within(first).getByRole('button', {
                name: 'view.channel.chat.more'
            })
        );
        await user.click(await screen.findByText('view.channel.chat.pin'));
        expect(mocks.controller.setPinned).toHaveBeenCalledWith([1, 2]);
    });

    it('置顶栏：群主 / 管理员可以直接取消置顶，普通成员不行', async () => {
        const user = userEvent.setup();
        seedJoined(
            {
                order: [1],
                messages: { 1: makeMessage(1, { text: '置顶的那条' }) }
            },
            {
                me: makeMe('manager'),
                channel: { ...makeSnapshot().channel, pinned: [1] }
            }
        );
        const managerView = renderInGroupChannelRouter(<GroupChannelPage />);
        await user.click(screen.getByTestId('group-pinned-unpin'));
        expect(mocks.controller.setPinned).toHaveBeenCalledWith([]);
        managerView.unmount();

        seedJoined(
            {
                order: [1],
                messages: { 1: makeMessage(1, { text: '置顶的那条' }) }
            },
            {
                me: makeMe('member'),
                channel: { ...makeSnapshot().channel, pinned: [1] }
            }
        );
        renderInGroupChannelRouter(<GroupChannelPage />);
        expect(screen.queryByTestId('group-pinned-unpin')).toBeNull();
    });

    it('请求没回来之前：这条消息的操作条是禁用的', async () => {
        const user = userEvent.setup();
        seedRole('manager', {
            order: [1],
            messages: {
                1: makeMessage(1, { from: makeSender(OTHER_USER_ID, '小B') })
            }
        });
        let release = () => {};
        mocks.controller.deleteMessage.mockImplementation(
            () =>
                new Promise<void>((resolve) => {
                    release = () => resolve();
                })
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        const row = screen.getByTestId('group-message');
        await user.hover(row);
        await user.click(
            within(row).getByRole('button', {
                name: 'view.channel.chat.more'
            })
        );
        await user.click(await screen.findByText('view.channel.chat.delete'));

        const moreButton = within(row).getByRole('button', {
            name: 'view.channel.chat.more'
        });
        expect(moreButton.hasAttribute('disabled')).toBe(true);
        release?.();
        await waitFor(() => {
            expect(
                within(row)
                    .getByRole('button', { name: 'view.channel.chat.more' })
                    .hasAttribute('disabled')
            ).toBe(false);
        });
    });

    it('成员名片（点头像）：四个禁言时长分别带 10 / 60 / 1440 / 10080 分钟', async () => {
        const user = userEvent.setup();
        seedRole('owner', {
            order: [1],
            messages: {
                1: makeMessage(1, { from: makeSender(OTHER_USER_ID, '小B') })
            },
            present: [
                makePresent(MY_USER_ID, '阿七', 'owner'),
                makePresent(OTHER_USER_ID, '小B', 'member')
            ]
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        const row = screen.getByTestId('group-message');
        await user.click(
            within(row).getByRole('button', {
                name: 'view.channel.chat.open_member_card'
            })
        );

        const expected: Array<[number, number]> = [
            [10, 10],
            [60, 60],
            [1440, 1440],
            [10080, 10080]
        ];
        for (const [minutes] of expected) {
            await user.click(
                await screen.findByTestId(
                    `group-member-mute-${OTHER_USER_ID}-${minutes}`
                )
            );
            expect(mocks.controller.mute).toHaveBeenCalledWith(
                OTHER_USER_ID,
                minutes
            );
        }
    });

    it('禁言之后出现「已禁言」标记，并可以解除禁言', async () => {
        const user = userEvent.setup();
        seedRole('owner', {
            order: [1],
            messages: {
                1: makeMessage(1, { from: makeSender(OTHER_USER_ID, '小B') })
            },
            present: [
                makePresent(MY_USER_ID, '阿七', 'owner'),
                makePresent(OTHER_USER_ID, '小B', 'member')
            ]
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        const row = screen.getByTestId('group-message');
        await user.click(
            within(row).getByRole('button', {
                name: 'view.channel.chat.open_member_card'
            })
        );
        expect(
            screen.queryByTestId(`group-member-muted-${OTHER_USER_ID}`)
        ).toBeNull();

        await user.click(
            await screen.findByTestId(`group-member-mute-${OTHER_USER_ID}-10`)
        );
        await waitFor(() => {
            expect(
                screen.getByTestId(`group-member-muted-${OTHER_USER_ID}`)
            ).toBeTruthy();
        });

        await user.click(
            screen.getByTestId(`group-member-unmute-${OTHER_USER_ID}`)
        );
        expect(mocks.controller.unmute).toHaveBeenCalledWith(OTHER_USER_ID);
        await waitFor(() => {
            expect(
                screen.queryByTestId(`group-member-muted-${OTHER_USER_ID}`)
            ).toBeNull();
        });
    });

    it('封禁要确认；封禁之后在「已封禁」里可以解封', async () => {
        const user = userEvent.setup();
        seedRole('owner', {
            order: [],
            messages: {},
            present: [
                makePresent(MY_USER_ID, '阿七', 'owner'),
                makePresent(OTHER_USER_ID, '小B', 'member')
            ]
        });
        renderInGroupChannelRouter(<GroupChannelPage />);

        await user.click(
            screen.getByTestId(`group-panel-member-menu-${OTHER_USER_ID}`)
        );
        await user.click(
            await screen.findByTestId(`group-panel-member-ban-${OTHER_USER_ID}`)
        );
        // 确认框里点取消：什么都不做。
        await user.click(screen.getByTestId('group-ban-cancel'));
        expect(mocks.controller.ban).not.toHaveBeenCalled();

        await user.click(
            screen.getByTestId(`group-panel-member-menu-${OTHER_USER_ID}`)
        );
        await user.click(
            await screen.findByTestId(`group-panel-member-ban-${OTHER_USER_ID}`)
        );
        await user.click(screen.getByTestId('group-ban-confirm'));
        expect(mocks.controller.ban).toHaveBeenCalledWith(OTHER_USER_ID);

        // 封禁后这个人从在线名单里消失，出现在面板底部的「已封禁」里。
        await waitFor(() => {
            expect(
                screen.getByTestId(`group-panel-banned-${OTHER_USER_ID}`)
            ).toBeTruthy();
        });
        expect(
            screen.queryByTestId(`group-panel-member-${OTHER_USER_ID}`)
        ).toBeNull();

        await user.click(
            screen.getByTestId(`group-panel-member-unban-${OTHER_USER_ID}`)
        );
        expect(mocks.controller.unban).toHaveBeenCalledWith(OTHER_USER_ID);
        await waitFor(() => {
            expect(
                screen.queryByTestId(`group-panel-banned-${OTHER_USER_ID}`)
            ).toBeNull();
        });
    });

    it('角色：管理员只能管普通成员，群主连管理员也能管；自己管不了自己', () => {
        const present = [
            makePresent(MY_USER_ID, '阿七', 'manager'),
            makePresent('usr_member', '小B', 'member'),
            makePresent('usr_mgr', '管理', 'manager'),
            makePresent('usr_owner', '群主', 'owner')
        ];

        seedRole('manager', { order: [], messages: {}, present });
        const managerView = renderInGroupChannelRouter(<GroupChannelPage />);
        expect(
            screen.getByTestId('group-panel-member-menu-usr_member')
        ).toBeTruthy();
        expect(
            screen.queryByTestId('group-panel-member-menu-usr_mgr')
        ).toBeNull();
        expect(
            screen.queryByTestId('group-panel-member-menu-usr_owner')
        ).toBeNull();
        expect(
            screen.queryByTestId(`group-panel-member-menu-${MY_USER_ID}`)
        ).toBeNull();
        managerView.unmount();

        seedRole('owner', { order: [], messages: {}, present });
        renderInGroupChannelRouter(<GroupChannelPage />);
        expect(
            screen.getByTestId('group-panel-member-menu-usr_mgr')
        ).toBeTruthy();
        expect(
            screen.getByTestId('group-panel-member-menu-usr_owner')
        ).toBeTruthy();
        expect(
            screen.queryByTestId(`group-panel-member-menu-${MY_USER_ID}`)
        ).toBeNull();
    });

    it('被禁言：输入区不可用并说明解除时间，发不出消息', async () => {
        const user = userEvent.setup();
        seedRole(
            'member',
            { order: [], messages: {} },
            { mutedUntilMs: Date.now() + 10 * 60_000 }
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        expect(
            screen.getByTestId('group-composer-muted').textContent
        ).toContain('view.channel_group.composer_muted');
        expect(
            screen.getByTestId('group-composer').getAttribute('aria-disabled')
        ).toBe('true');

        const input = screen.getByPlaceholderText(
            'view.channel.chat.composer_placeholder'
        );
        await user.type(input, '大家好{Enter}');
        expect(mocks.controller.sendMessage).not.toHaveBeenCalled();
    });

    it('没被禁言：正常发送', async () => {
        const user = userEvent.setup();
        seedRole('member', { order: [], messages: {} });
        renderInGroupChannelRouter(<GroupChannelPage />);

        expect(screen.queryByTestId('group-composer-muted')).toBeNull();
        const input = screen.getByPlaceholderText(
            'view.channel.chat.composer_placeholder'
        );
        await user.type(input, '大家好{Enter}');
        expect(mocks.controller.sendMessage).toHaveBeenCalledWith('大家好', {
            replyTo: null,
            mentions: []
        });
    });
});

describe('GroupChannelPage 卡住与失败', () => {
    /** 同一个路由树上重新渲染一次（mock 的 store 不订阅，靠重渲染读到新状态）。 */
    function renderPage() {
        const build = () => (
            <MemoryRouter initialEntries={[`/channel/group/${GROUP_ID}`]}>
                <Routes>
                    <Route
                        path="/channel/group/:groupId"
                        element={<GroupChannelPage />}
                    />
                    <Route
                        path="/channel"
                        element={<div data-testid="channel-route" />}
                    />
                </Routes>
            </MemoryRouter>
        );
        const view = render(build());
        return { ...view, rerender: () => view.rerender(build()) };
    }

    it('没聚焦任何账号：整页锁定，不显示「正在读取频道信息…」，也不发请求', () => {
        seedOwnerScopeAccounts(['usr_a', 'usr_b']);
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: '' }
        }));

        renderInGroupChannelRouter(<GroupChannelPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(
            screen.getByText('accounts.aggregate.actions_locked')
        ).toBeTruthy();
        expect(screen.queryByTestId('group-channel-state')).toBeNull();
        expect(screen.queryByTestId('group-channel-progress')).toBeNull();
        expect(mocks.controller.lookup).not.toHaveBeenCalled();
    });

    it('查询失败（presence_disabled）：给「打开开关并重试」而不是一直转圈', async () => {
        const user = userEvent.setup();
        mocks.state.lookupError = { [GROUP_ID]: 'presence_disabled' };
        renderInGroupChannelRouter(<GroupChannelPage />);

        expect(screen.queryByTestId('group-channel-progress')).toBeNull();
        expect(screen.getByTestId('group-channel-state').textContent).toContain(
            'view.channel_group.errors.presence_disabled'
        );
        expect(screen.getByTestId('group-channel-primary').textContent).toBe(
            'view.channel_group.state.enable_presence'
        );
        await user.click(screen.getByTestId('group-channel-primary'));
        expect(mocks.channelController.setEnabled).toHaveBeenCalledWith(true);
    });

    it('查询失败（network）：显示原因 + 「重试」，点了重新查', async () => {
        const user = userEvent.setup();
        mocks.state.lookupError = { [GROUP_ID]: 'network' };
        renderInGroupChannelRouter(<GroupChannelPage />);

        expect(screen.queryByTestId('group-channel-progress')).toBeNull();
        expect(screen.getByTestId('group-channel-error').textContent).toContain(
            'view.channel_group.errors.network'
        );
        expect(screen.getByTestId('group-channel-primary').textContent).toBe(
            'view.channel_group.state.retry'
        );
        // 不会去申请加入（连频道有没有都还不知道）
        expect(mocks.controller.join).not.toHaveBeenCalled();

        const before = mocks.controller.lookup.mock.calls.length;
        await user.click(screen.getByTestId('group-channel-primary'));
        expect(mocks.controller.lookup.mock.calls.length).toBe(before + 1);
    });

    it('查询失败（network）：按 2s → 5s → 15s 自动重试', async () => {
        vi.useFakeTimers();
        try {
            mocks.state.lookupError = { [GROUP_ID]: 'network' };
            renderInGroupChannelRouter(<GroupChannelPage />);
            const before = mocks.controller.lookup.mock.calls.length;

            await act(async () => {
                await vi.advanceTimersByTimeAsync(1999);
            });
            expect(mocks.controller.lookup.mock.calls.length).toBe(before);

            await act(async () => {
                await vi.advanceTimersByTimeAsync(1);
            });
            expect(mocks.controller.lookup.mock.calls.length).toBe(before + 1);

            // 第二次失败：隔 5 秒
            await act(async () => {
                await vi.advanceTimersByTimeAsync(4999);
            });
            expect(mocks.controller.lookup.mock.calls.length).toBe(before + 1);
            await act(async () => {
                await vi.advanceTimersByTimeAsync(1);
            });
            expect(mocks.controller.lookup.mock.calls.length).toBe(before + 2);

            // 第三次失败：隔 15 秒
            await act(async () => {
                await vi.advanceTimersByTimeAsync(14_999);
            });
            expect(mocks.controller.lookup.mock.calls.length).toBe(before + 2);
            await act(async () => {
                await vi.advanceTimersByTimeAsync(1);
            });
            expect(mocks.controller.lookup.mock.calls.length).toBe(before + 3);

            // 之后每 60 秒一次
            await act(async () => {
                await vi.advanceTimersByTimeAsync(60_000);
            });
            expect(mocks.controller.lookup.mock.calls.length).toBe(before + 4);
        } finally {
            vi.useRealTimers();
        }
    });

    it('重试成功后原因清掉：回到正常的频道信息', async () => {
        mocks.state.lookupError = { [GROUP_ID]: 'network' };
        const view = renderPage();
        expect(screen.getByTestId('group-channel-error').textContent).toContain(
            'view.channel_group.errors.network'
        );

        mocks.state.lookupError = {};
        mocks.state.lookup = { [GROUP_ID]: { exists: false } };
        mocks.getGroupProfile.mockResolvedValue({
            id: GROUP_ID,
            name: '摸鱼群',
            iconUrl: '',
            ownerId: MY_USER_ID
        });
        view.rerender();

        expect(screen.queryByTestId('group-channel-error')).toBeNull();
        await waitFor(() => {
            expect(
                screen.getByTestId('group-channel-state').textContent
            ).toContain('view.channel_group.state.not_created_description');
        });
    });

    it('打开频道失败：不再停在「正在读取…」，给出原因与「重试」', async () => {
        const user = userEvent.setup();
        mocks.state.lookup = { [GROUP_ID]: { ...LOOKUP_EXISTS, joined: true } };
        mocks.controller.open.mockRejectedValueOnce(
            Object.assign(new Error('offline'), { code: 'network' })
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        await waitFor(() => {
            expect(
                screen.getByTestId('group-channel-error').textContent
            ).toContain('view.channel_group.errors.network');
        });
        expect(screen.queryByTestId('group-channel-progress')).toBeNull();
        expect(screen.getByTestId('group-channel-primary').textContent).toBe(
            'view.channel_group.state.retry'
        );

        mocks.controller.open.mockResolvedValue(undefined);
        await user.click(screen.getByTestId('group-channel-primary'));
        await waitFor(() => {
            expect(mocks.controller.open).toHaveBeenCalledTimes(2);
        });
    });

    it('打开频道失败（凭证刚被轮换 → unauthorized）：同样给出原因与「重试」', async () => {
        mocks.state.lookup = { [GROUP_ID]: { ...LOOKUP_EXISTS, joined: true } };
        mocks.controller.open.mockRejectedValueOnce(
            Object.assign(new Error('unauthorized'), { code: 'unauthorized' })
        );
        renderInGroupChannelRouter(<GroupChannelPage />);

        await waitFor(() => {
            expect(
                screen.getByTestId('group-channel-error').textContent
            ).toContain('view.channel_group.errors.unauthorized');
        });
        expect(screen.queryByTestId('group-channel-progress')).toBeNull();
    });

    it('会话被服务器终止（被封禁）：显示原因与「返回频道」，不自动重开', async () => {
        const user = userEvent.setup();
        mocks.state.lookup = { [GROUP_ID]: { ...LOOKUP_EXISTS, joined: true } };
        mocks.state.sessionError = { groupId: GROUP_ID, code: 'banned' };
        renderInGroupChannelRouter(<GroupChannelPage />);

        expect(screen.getByTestId('group-channel-error').textContent).toContain(
            'view.channel_group.errors.banned'
        );
        expect(screen.getByTestId('group-channel-back')).toBeTruthy();
        // 终态：不自动重试（既不申请加入，也不重新打开）
        expect(mocks.controller.join).not.toHaveBeenCalled();
        expect(mocks.controller.open).not.toHaveBeenCalled();

        // 「重试」是手动的：控制器重新 join / open 时会清掉这条终止原因
        await user.click(screen.getByTestId('group-channel-primary'));
        expect(mocks.controller.open).toHaveBeenCalledWith(GROUP_ID);
    });
});

describe('GroupChannelPage 带着邀请进来', () => {
    beforeEach(() => {
        mocks.controller.join.mockImplementation(() => Promise.resolve());
        mocks.controller.open.mockImplementation(() => Promise.resolve());
    });

    it('带 groupChannelInvite 状态进入、还不是成员：自动加入一次', async () => {
        mocks.state.lookup = { [GROUP_ID]: LOOKUP_EXISTS };
        renderInGroupChannelRouter(<GroupChannelPage />, {
            state: { groupChannelInvite: true }
        });

        await waitFor(() => {
            expect(mocks.controller.join).toHaveBeenCalledWith(GROUP_ID, {
                displayName: '阿七',
                avatarUrl: ''
            });
        });
        // 只发一次：邀请触发的加入和进页面的自动加入不会各发一遍。
        expect(mocks.controller.join).toHaveBeenCalledTimes(1);
    });

    it('已经是成员：不调用 join（直接打开频道）', async () => {
        mocks.state.lookup = {
            [GROUP_ID]: { ...LOOKUP_EXISTS, joined: true }
        };
        renderInGroupChannelRouter(<GroupChannelPage />, {
            state: { groupChannelInvite: true }
        });

        await waitFor(() => {
            expect(mocks.controller.open).toHaveBeenCalledWith(GROUP_ID);
        });
        expect(mocks.controller.join).not.toHaveBeenCalled();
    });

    it('join 失败：不反复重试', async () => {
        mocks.state.lookup = { [GROUP_ID]: LOOKUP_EXISTS };
        mocks.controller.join.mockImplementation(() =>
            Promise.reject(
                Object.assign(new Error('verify_timeout'), {
                    code: 'verify_timeout'
                })
            )
        );
        renderInGroupChannelRouter(<GroupChannelPage />, {
            state: { groupChannelInvite: true }
        });

        await waitFor(() => {
            expect(mocks.controller.join).toHaveBeenCalledTimes(1);
        });
        // 失败之后的重渲染、路由状态被清掉都不会再发一次。
        await act(async () => {
            await Promise.resolve();
        });
        await new Promise((resolve) => {
            setTimeout(resolve, 30);
        });
        expect(mocks.controller.join).toHaveBeenCalledTimes(1);
    });
});

/** 把当前路由状态打出来（用来确认邀请状态被清掉）。 */
function InviteStateProbe() {
    const location = useLocation();
    return (
        <div data-testid="invite-state">
            {JSON.stringify(location.state ?? null)}
        </div>
    );
}

/** 同一次挂载里再带着邀请状态进来一次（新的 location.key）。 */
function ReenterWithInviteButton() {
    const navigate = useNavigate();
    return (
        <button
            type="button"
            data-testid="reenter-with-invite"
            onClick={() => {
                navigate(`/channel/group/${GROUP_ID}`, {
                    state: { groupChannelInvite: true }
                });
            }}
        >
            reenter
        </button>
    );
}

describe('GroupChannelPage 邀请状态的清理', () => {
    beforeEach(() => {
        mocks.controller.join.mockImplementation(() => Promise.resolve());
        mocks.controller.open.mockImplementation(() => Promise.resolve());
    });

    it('已经是成员：不加入，并把路由状态清掉（不留在这条历史里）', async () => {
        mocks.state.lookup = {
            [GROUP_ID]: { ...LOOKUP_EXISTS, joined: true }
        };
        renderInGroupChannelRouter(
            <>
                <GroupChannelPage />
                <InviteStateProbe />
            </>,
            { state: { groupChannelInvite: true } }
        );

        await waitFor(() => {
            expect(screen.getByTestId('invite-state').textContent).toBe('null');
        });
        expect(mocks.controller.join).not.toHaveBeenCalled();
    });

    it('频道不存在：不加入，并把路由状态清掉', async () => {
        mocks.state.lookup = { [GROUP_ID]: { exists: false } };
        renderInGroupChannelRouter(
            <>
                <GroupChannelPage />
                <InviteStateProbe />
            </>,
            { state: { groupChannelInvite: true } }
        );

        await waitFor(() => {
            expect(screen.getByTestId('invite-state').textContent).toBe('null');
        });
        expect(mocks.controller.join).not.toHaveBeenCalled();
    });

    it('同一次挂载里再次带新的邀请状态进来：仍然处理（再加入一次）', async () => {
        const user = userEvent.setup();
        mocks.state.lookup = { [GROUP_ID]: LOOKUP_EXISTS };
        renderInGroupChannelRouter(
            <>
                <GroupChannelPage />
                <ReenterWithInviteButton />
            </>,
            { state: { groupChannelInvite: true } }
        );

        await waitFor(() => {
            expect(mocks.controller.join).toHaveBeenCalledTimes(1);
        });
        await user.click(screen.getByTestId('reenter-with-invite'));
        await waitFor(() => {
            expect(mocks.controller.join).toHaveBeenCalledTimes(2);
        });
    });
});
