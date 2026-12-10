// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/services/launchService', () => ({
    launchVrchat: vi.fn()
}));

vi.mock('@/services/directAccessService', () => ({
    tryOpenLaunchLocation: vi.fn()
}));

// 启动方式菜单组需要 Base UI 的 Menu.Root 上下文；这里只关心账号绑定动作的禁用状态。
vi.mock('@/components/launch/LaunchModeContextMenuGroup', () => ({
    LaunchModeContextMenuGroup: () => null
}));

import { useMultiAccountStore } from '@/state/multiAccountStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import {
    CurrentUserActionItems,
    FriendActionItems
} from './FriendsSidebarActionItems';

const Container = ({ children }: PropsWithChildren) => <>{children}</>;
const CheckboxItem = ({
    children,
    closeOnClick
}: PropsWithChildren<{ closeOnClick?: boolean }>) => (
    <button data-close-on-click={closeOnClick}>{children}</button>
);
const MenuItem = ({ children }: PropsWithChildren) => (
    <button>{children}</button>
);

describe('CurrentUserActionItems', () => {
    it('closes the menu immediately when selecting a social status or recent signature', () => {
        const html = renderToStaticMarkup(
            <CurrentUserActionItems
                friend={{
                    id: 'usr_self',
                    status: 'active',
                    statusDescription: 'Current signature',
                    statusHistory: ['Previous signature']
                }}
                MenuItem={MenuItem}
                CheckboxItem={CheckboxItem}
                Group={Container}
                Separator={() => null}
                Sub={Container}
                SubTrigger={Container}
                SubContent={Container}
            />
        );

        const checkboxItems = html.match(
            /<button data-close-on-click[^>]*>.*?<\/button>/g
        );
        expect(checkboxItems).toHaveLength(5);
        for (const item of checkboxItems ?? []) {
            expect(item).toContain('data-close-on-click="true"');
        }
        expect(html).toMatch(
            /data-close-on-click="true">.*?Previous signature.*?<\/button>/
        );
    });
});

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn(), close: vi.fn() }
}));

const ActionMenuItem = ({
    children,
    disabled,
    title
}: PropsWithChildren<{ disabled?: boolean; title?: string }>) => (
    <button data-disabled={disabled ? 'true' : 'false'} title={title}>
        {children}
    </button>
);

const friend = {
    id: 'usr_friend',
    displayName: 'Friend',
    state: 'online',
    status: 'active',
    location: 'wrld_friends:1'
};

/**
 * 用 jsdom 渲染（不能用 renderToStaticMarkup：zustand 在 SSR 下读的是
 * getInitialState，store 里预置的账号不会被看到，锁定判定会失真）。
 */
function renderFriendActions() {
    const { container } = render(
        <FriendActionItems
            friend={friend}
            friendLocation="wrld_friends:1"
            canUseFriendLocation
            canSendInvite
            canRequestInvite
            canBoop
            MenuItem={ActionMenuItem}
            Group={Container}
            Separator={() => null}
        />
    );
    return container.innerHTML;
}

describe('FriendActionItems account bound lock', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
    });

    it('keeps every action enabled for single-account users', () => {
        seedOwnerScopeAccounts(['usr_self']);

        const html = renderFriendActions();

        expect(html).not.toContain('data-account-bound-actions-hint');
        expect(html).not.toContain('data-disabled="true"');
    });

    it('disables account bound actions and explains why in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        const html = renderFriendActions();

        // 提示行 + 四个动作项（自我邀请 / 邀请 / 请求邀请 / Boop）全部禁用。
        expect(html).toContain('data-account-bound-actions-hint');
        expect(html).toContain('accounts.aggregate.actions_locked');
        expect(html.match(/data-disabled="true"/g)).toHaveLength(4);
        // 纯导航项（查看资料）不禁用。
        expect(html).toContain('common.actions.view_profile');
    });

    it('unlocks every action while an account is focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        const html = renderFriendActions();

        expect(html).not.toContain('data-account-bound-actions-hint');
        expect(html).not.toContain('data-disabled="true"');
    });

    it('never locks when the master toggle is off', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useMultiAccountStore.getState().setEnabled(false);

        const html = renderFriendActions();

        expect(html).not.toContain('data-account-bound-actions-hint');
    });
});
