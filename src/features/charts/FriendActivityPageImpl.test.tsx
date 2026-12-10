// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
    afterEach(() => {
        cleanup();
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
});
