// @vitest-environment jsdom

// Pre-release review reproductions. No production code is changed by this file.
// Each test documents the post-fix behavior of one pre-release finding.

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import type { PropsWithChildren, ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pageMocks = vi.hoisted(() => ({
    controller: {
        open: vi.fn(async () => undefined),
        close: vi.fn(async () => undefined)
    }
}));

vi.mock('@/features/party/group/ui/core', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('@/features/party/group/ui/core')>();
    return {
        ...actual,
        loadGroupChannelController: async () => pageMocks.controller,
        runGroupChannelAction: async (
            action: (controller: typeof pageMocks.controller) => unknown
        ) => action(pageMocks.controller),
        runGroupChannelActionDetailed: async (
            action: (controller: typeof pageMocks.controller) => unknown
        ) => {
            try {
                return {
                    ok: true as const,
                    value: await action(pageMocks.controller)
                };
            } catch (error) {
                return { ok: false as const, error };
            }
        }
    };
});

vi.mock('@/components/accounts/AccountBoundPageGate', () => ({
    AccountBoundPageGate: ({ children }: PropsWithChildren) => children
}));
vi.mock('@/components/media/FadeInImage', () => ({
    FadeInImage: () => null
}));
vi.mock('@/services/entityMediaService', () => ({
    convertFileUrlToImageUrl: (url: string) => url
}));
vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));
vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn(), close: vi.fn() }
}));
vi.mock('@/platform/tauri/bindings', () => ({ commands: {} }));
vi.mock('@/features/party/shell/controller', () => ({
    runChannelAction: vi.fn()
}));
vi.mock('@/features/party/group/ui/groupChannelFeedback', () => ({
    toastGroupChannelError: vi.fn()
}));
vi.mock('@/features/party/group/ui/useGroupOwnerStates', () => ({
    useGroupOwnerStates: () => ({ states: {}, profiles: {} })
}));
vi.mock('@/features/party/group/ui/useGroupChannelModeration', () => ({
    useGroupChannelModeration: () => ({
        memberActions: {},
        banRequest: null,
        banBusy: false,
        confirmBan: vi.fn(),
        dismissBan: vi.fn()
    })
}));

vi.mock('@/features/party/group/ui/GroupChannelBackupDialog', () => ({
    GroupChannelBackupDialog: () => null
}));
vi.mock('@/features/party/group/ui/GroupChannelChat', () => ({
    GroupChannelChat: () => null
}));
vi.mock('@/features/party/group/ui/GroupChannelMembers', () => ({
    GroupChannelBanDialog: () => null
}));
vi.mock('@/features/party/group/ui/GroupChannelMembersPanel', () => ({
    GroupChannelMembersPanel: () => null
}));
vi.mock('@/features/party/group/ui/GroupChannelSettingsDialog', () => ({
    GroupChannelSettingsDialog: () => null
}));
vi.mock('@/features/party/group/ui/GroupChannelSidePanel', () => ({
    GroupChannelSidePanel: () => null
}));
vi.mock('@/features/party/group/ui/GroupChannelStateCard', () => ({
    GroupChannelStateCard: () => <div data-testid="group-state-card" />
}));
vi.mock('@/features/party/cinema', () => ({
    CinemaView: () => <div data-testid="review-cinema-view" />
}));

import type { ListenPlayerLike } from '../channel/stageSyncPorts';
import { GroupChannelApiError, type GroupChannelApi } from './groupChannelApi';
import {
    createGroupChannelController,
    type GroupChannelClock,
    type GroupChannelControllerDeps,
    type GroupChannelVrchatCommands
} from './groupChannelController';
import type { GroupChannelControllerApi } from './groupChannelControllerApi';
import type {
    GroupChannelSnapshot,
    StageSnapshot
} from './groupChannelProtocol';
import {
    resetGroupChannelStoreForTests,
    useGroupChannelStore
} from './groupChannelStore';
import { GroupChannelSessionHost } from './observers/GroupChannelSessionHost';
import { GroupChannelPage } from './ui/GroupChannelPage';
import { GroupCinemaPage } from './ui/GroupCinemaPage';

const GROUP = 'grp_review';
const ME = 'usr_me';
const OWNER = 'usr_owner';

function emptyStage(): StageSnapshot {
    return { state: null, rev: 0, anchorServerMs: 0, participants: [] };
}

function snapshot(
    stage: 'listen' | 'watch' | null = null
): GroupChannelSnapshot {
    return {
        channel: {
            groupId: GROUP,
            title: 'Review channel',
            groupName: 'Review group',
            groupIconUrl: null,
            createdByUserId: OWNER,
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
                displayName: 'Me',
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

/** 测试里用来跳到别的页面（模拟用户离开 / `joinGroupListen` 的跳转）。 */
function NavTrigger({ to }: { to: string }) {
    const navigate = useNavigate();
    return (
        <button
            type="button"
            data-testid="review-nav"
            aria-label="离开群组频道页"
            onClick={() => navigate(to)}
        />
    );
}

/**
 * 渲染一个群组频道页面 + 会话宿主（`ChannelHost` 里就是这么挂的），并带一条
 * 「别的页面」的路由与一个跳转按钮。
 */
function renderRoute(path: string, route: string, element: ReactNode) {
    return render(
        <MemoryRouter initialEntries={[path]}>
            <GroupChannelSessionHost />
            <NavTrigger to="/elsewhere" />
            <Routes>
                <Route path={route} element={element} />
                <Route
                    path="/elsewhere"
                    element={<div data-testid="review-elsewhere" />}
                />
            </Routes>
        </MemoryRouter>
    );
}

function fakeListenPlayer(): ListenPlayerLike {
    const listeners = new Set<() => void>();
    const state = {
        queue: [],
        index: -1,
        current: null,
        positionMs: 0,
        playing: false,
        loading: false,
        error: null,
        durationMs: 0,
        queueReplace: vi.fn(),
        seekTo: vi.fn(),
        play: vi.fn(),
        pause: vi.fn(),
        queueClear: vi.fn()
    };
    return {
        getState: () => state,
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        }
    } as unknown as ListenPlayerLike;
}

function flush(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

function fakeClock(): GroupChannelClock & {
    advance(ms: number): Promise<void>;
} {
    let now = 1_000_000;
    let nextId = 1;
    const timers = new Map<number, { at: number; handler: () => void }>();
    return {
        now: () => now,
        setTimeout(handler, ms) {
            const id = nextId++;
            timers.set(id, { at: now + Math.max(0, ms), handler });
            return id;
        },
        clearTimeout(handle) {
            timers.delete(handle as number);
        },
        isHidden: () => false,
        async advance(ms) {
            const target = now + ms;
            for (;;) {
                const due = Array.from(timers.entries())
                    .filter(([, timer]) => timer.at <= target)
                    .sort((left, right) => left[1].at - right[1].at)[0];
                if (!due) {
                    break;
                }
                timers.delete(due[0]);
                now = Math.max(now, due[1].at);
                due[1].handler();
                await flush();
            }
            now = target;
            await flush();
        }
    };
}

const liveControllers: GroupChannelControllerApi[] = [];

function createStageHarness(eventsImpl?: GroupChannelApi['events']) {
    const clock = fakeClock();
    const setStage = vi.fn(async () => ({
        listen: { ...emptyStage(), participants: [ME] },
        watch: emptyStage(),
        me: { ...snapshot().me, stage: 'listen' as const }
    }));
    const api = {
        snapshot: vi.fn(async () => snapshot()),
        lookup: vi.fn(async () => ({
            [GROUP]: {
                exists: true,
                title: 'Review channel',
                groupName: 'Review group',
                groupIconUrl: null,
                createdByUserId: OWNER,
                memberCount: 1,
                joined: true
            }
        })),
        join: vi.fn(async () => snapshot()),
        events: vi.fn(eventsImpl ?? (() => new Promise(() => undefined))),
        setStage
    } as unknown as GroupChannelApi;
    const vrchat = {
        groupGet: vi.fn(async () => ({
            status: 200,
            data: JSON.stringify({ id: GROUP, ownerId: OWNER, name: 'Group' })
        })),
        groupMemberRoleIdsGet: vi.fn(),
        groupRolesGet: vi.fn()
    } as unknown as GroupChannelVrchatCommands;
    const leaveChannelStage = vi.fn(async () => {
        throw new GroupChannelApiError(0, 'network', null, 'offline');
    });
    const deps: GroupChannelControllerDeps = {
        api,
        store: useGroupChannelStore,
        clock,
        getIdentity: () => ({ userId: ME, displayName: 'Me', avatarUrl: '' }),
        hasLicense: () => true,
        vrchat,
        getCredential: () => 'party-token',
        getListenPlayer: () => fakeListenPlayer(),
        subscribeInbox: () => () => undefined,
        subscribeChannelStage: () => () => undefined,
        leaveChannelStage
    };
    const controller = createGroupChannelController(deps);
    liveControllers.push(controller);
    controller.init();
    return { controller, api, clock, setStage, leaveChannelStage };
}

beforeEach(() => {
    resetGroupChannelStoreForTests();
    pageMocks.controller.open.mockClear();
    pageMocks.controller.close.mockClear();
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
});

afterEach(() => {
    cleanup();
    for (const controller of liveControllers.splice(0)) {
        controller.dispose();
    }
    resetGroupChannelStoreForTests();
    vi.restoreAllMocks();
});

describe('pre-release route lifecycle blockers', () => {
    it('keeps a group listen session alive when the page navigates to Netease', async () => {
        useGroupChannelStore.getState().openActive(GROUP, snapshot('listen'));
        renderRoute(
            `/channel/group/${GROUP}`,
            '/channel/group/:groupId',
            <GroupChannelPage />
        );
        await waitFor(() =>
            expect(pageMocks.controller.open).toHaveBeenCalled()
        );

        // joinGroupListen() intentionally navigates to /netease-music. Closing here
        // detaches the listen engine and makes the Netease group capsule disappear.
        fireEvent.click(screen.getByTestId('review-nav'));

        await waitFor(() =>
            expect(screen.getByTestId('review-elsewhere')).toBeTruthy()
        );
        expect(pageMocks.controller.close).not.toHaveBeenCalled();
    });

    it('closes the group polling session when cinema is the last group page', async () => {
        useGroupChannelStore.getState().openActive(GROUP, snapshot());
        renderRoute(
            `/channel/group/${GROUP}/cinema`,
            '/channel/group/:groupId/cinema',
            <GroupCinemaPage />
        );

        // 从放映厅直接跳到别的页面（不是群组频道页、也不在活动里）→ 会话要关掉
        fireEvent.click(screen.getByTestId('review-nav'));

        await waitFor(() =>
            expect(pageMocks.controller.close).toHaveBeenCalled()
        );
    });
});

describe('pre-release stage exclusivity blocker', () => {
    it('does not enter a group stage when leaving the temporary stage fails', async () => {
        const h = createStageHarness();
        await h.controller.open(GROUP);

        await expect(
            h.controller.setStage(GROUP, 'listen')
        ).rejects.toMatchObject({ kind: 'network' });
        expect(h.setStage).not.toHaveBeenCalled();
    });
});

describe('pre-release terminal membership blocker', () => {
    it('closes the stale room when the events endpoint says banned', async () => {
        const h = createStageHarness(async () => {
            throw new GroupChannelApiError(409, 'banned', 'banned', 'banned');
        });
        await h.controller.open(GROUP);
        await flush();
        await flush();
        await flush();

        expect(useGroupChannelStore.getState().active).toBeNull();
    });
});

describe('pre-release reverify recovery blocker', () => {
    it('retries verification after a transient join failure', async () => {
        const expired = new GroupChannelApiError(
            403,
            'reverify_required',
            'reverify_required',
            'expired'
        );
        const h = createStageHarness(async () => {
            throw expired;
        });
        vi.mocked(h.api.join).mockRejectedValueOnce(
            new GroupChannelApiError(0, 'network', null, 'offline')
        );
        await h.controller.open(GROUP);
        await waitFor(() => expect(h.api.join).toHaveBeenCalledTimes(1));

        await h.clock.advance(2_000);

        expect(h.api.join).toHaveBeenCalledTimes(2);
    });
});
