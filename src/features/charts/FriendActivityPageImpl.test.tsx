// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

const mocks = vi.hoisted(() => ({
    instanceHistoryProps: [] as {
        embedded?: boolean;
        defaultMode?: string;
    }[]
}));

vi.mock('@/features/instance-history/InstanceHistoryPage', () => ({
    InstanceHistoryPage: (props: {
        embedded?: boolean;
        defaultMode?: string;
    }) => {
        mocks.instanceHistoryProps.push(props);
        return <div data-testid="instance-history" />;
    }
}));

import { FriendActivityPage } from './FriendActivityPageImpl';

describe('FriendActivityPage', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        mocks.instanceHistoryProps.length = 0;
    });

    it('renders the friend activity intro above the day-mode instance history', () => {
        render(<FriendActivityPage />);

        expect(
            screen.getByText('view.charts.friend_activity.header')
        ).not.toBeNull();
        expect(
            screen.getByText('view.charts.friend_activity.intro')
        ).not.toBeNull();
        expect(screen.getByTestId('instance-history')).not.toBeNull();
    });

    it('opens the embedded instance history in day mode', () => {
        render(<FriendActivityPage />);

        expect(mocks.instanceHistoryProps).toHaveLength(1);
        expect(mocks.instanceHistoryProps[0]?.defaultMode).toBe('day');
    });

    it('locks the whole page in the aggregate view without mounting the shell', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<FriendActivityPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(
            screen.getByText('accounts.aggregate.actions_locked')
        ).not.toBeNull();
        // 薄壳自己的标题 / 说明文案与内层页面都不渲染。
        expect(
            screen.queryByText('view.charts.friend_activity.header')
        ).toBeNull();
        expect(
            screen.queryByText('view.charts.friend_activity.intro')
        ).toBeNull();
        expect(screen.queryByTestId('instance-history')).toBeNull();
        expect(mocks.instanceHistoryProps).toHaveLength(0);
    });

    it('renders the shell once an account is focused', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        render(<FriendActivityPage />);

        expect(
            screen.getByText('view.charts.friend_activity.header')
        ).not.toBeNull();
        expect(screen.getByTestId('instance-history')).not.toBeNull();
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
    });
});
