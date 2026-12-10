// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

const mocks = vi.hoisted(() => ({
    implRender: vi.fn()
}));

vi.mock('./FriendNetworkPageImpl', () => ({
    FriendNetworkPage: () => {
        mocks.implRender();
        return <div data-testid="friend-network-impl" />;
    }
}));

import { FriendNetworkPage } from './FriendNetworkPage';

describe('FriendNetworkPage', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        mocks.implRender.mockClear();
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
    });

    it('locks the page in the aggregate view without loading the page body', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<FriendNetworkPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(
            screen.getByText('accounts.aggregate.actions_locked')
        ).not.toBeNull();
        // 门挡住后连懒加载模块都不会加载，页面主体的动作（加载遇到过的玩家 /
        // 反查共同好友）在聚合态不可达。
        expect(mocks.implRender).not.toHaveBeenCalled();
        expect(screen.queryByTestId('friend-network-impl')).toBeNull();
    });

    it('renders the page body once an account is focused', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        render(<FriendNetworkPage />);

        expect(await screen.findByTestId('friend-network-impl')).not.toBeNull();
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
    });

    it('renders the page body unchanged for single-account users', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        render(<FriendNetworkPage />);

        expect(await screen.findByTestId('friend-network-impl')).not.toBeNull();
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
    });
});
