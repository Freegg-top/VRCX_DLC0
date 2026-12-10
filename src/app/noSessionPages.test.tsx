// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 「无会话时所有页面空态而非报错」的硬验收。
 *
 * 这里刻意不 mock 任何页面级 hook：只把 bindings 换成「命令一律返回空数据」
 * 的代理（与后端降级约定一致），然后在无会话（currentUserId = null、
 * sessionPhase = signed_out）下真实渲染主要页面 —— 任何一处访问未定义都会
 * 直接让测试红；同时断言 React 没有打过 console.error，且页面给出空态文案。
 */
const commandMocks = vi.hoisted(
    () => new Map<string, ReturnType<typeof vi.fn>>()
);

vi.mock('@/platform/tauri/bindings', () => {
    const commands = new Proxy(
        {},
        {
            get(_target, key) {
                if (typeof key !== 'string' || key === 'then') {
                    return undefined;
                }
                let command = commandMocks.get(key);
                if (!command) {
                    // 降级约定：命令返回空数据（空数组），不抛错。
                    command = vi.fn(() => Promise.resolve([]));
                    commandMocks.set(key, command);
                }
                return command;
            }
        }
    );
    return { commands };
});

import { HotWorldsPage } from '@/features/charts/HotWorldsPage';
import { FeedPage } from '@/features/feed/FeedPage';
import { FriendListPage } from '@/features/friends/FriendListPage';
import { FriendsLocationsPage } from '@/features/friends/FriendsLocationsPage';
import { VrcNotificationPage } from '@/features/notifications/VrcNotificationPage';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

/** 页面 → 该页面在无会话下必须出现的空态文案（i18n 键）。 */
const pages: Array<[string, ComponentType, string]> = [
    ['feed', FeedPage, 'empty_state.feed_title'],
    [
        'friends-locations',
        FriendsLocationsPage,
        'view.friend_list.empty.no_friends_match_the_current_filters'
    ],
    [
        'friend-list',
        FriendListPage,
        'view.friend_list.empty.no_friends_match_the_current_filters'
    ],
    ['notification', VrcNotificationPage, 'empty_state.notifications_title'],
    ['hot-worlds', HotWorldsPage, 'common.no_data']
];

function renderPage(Page: ComponentType) {
    return render(
        <MemoryRouter initialEntries={['/feed']}>
            <Page />
        </MemoryRouter>
    );
}

function calledCommands(pattern: RegExp): string[] {
    return [...commandMocks.entries()]
        .filter(
            ([name, mock]) => pattern.test(name) && mock.mock.calls.length > 0
        )
        .map(([name]) => name);
}

describe('无会话时主要页面渲染（空态而非报错）', () => {
    let consoleError: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        commandMocks.clear();
        consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        useRuntimeStore.getState().resetRuntimeState();
        useSessionStore.getState().resetSessionState();
        usePreferencesStore.setState({ preferencesHydrated: true });
        // 没有任何账号 + 没有会话：首次使用的最坏情况。
        useAccountRegistryStore.getState().setAccountRegistry({
            accounts: [],
            identities: [],
            order: []
        });
    });

    afterEach(() => {
        consoleError.mockRestore();
        cleanup();
    });

    for (const [name, Page, emptyStateKey] of pages) {
        it(`${name}：无会话时渲染空态且不报错`, async () => {
            renderPage(Page);

            expect(await screen.findByText(emptyStateKey)).toBeTruthy();
            expect(consoleError).not.toHaveBeenCalled();
        });
    }

    it('无会话时不发起任何账号相关的 Feed 查询', async () => {
        renderPage(FeedPage);
        await screen.findByText('empty_state.feed_title');

        expect(calledCommands(/^appFeed/)).toEqual([]);
    });

    it('无会话时不发起任何账号相关的通知查询', async () => {
        renderPage(VrcNotificationPage);
        await screen.findByText('empty_state.notifications_title');

        expect(calledCommands(/^appNotification/)).toEqual([]);
    });
});
