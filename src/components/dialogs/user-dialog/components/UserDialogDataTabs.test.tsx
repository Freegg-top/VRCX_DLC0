// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CloudMutualFallbackRow } from '@/services/dlcxMutualFallback';

vi.mock('react-i18next', async (importOriginal) => ({
    ...(await importOriginal<typeof import('react-i18next')>()),
    useTranslation: () => ({
        t: (key: string, options?: Record<string, unknown>) =>
            options && Object.keys(options).length
                ? `${key}:${JSON.stringify(options)}`
                : key
    })
}));

vi.mock('../../EntityDialogScaffold', () => ({
    EntityDialogTabContent: ({ children }: { children: ReactNode }) => (
        <div>{children}</div>
    ),
    EntityRawJson: () => null
}));

vi.mock('../UserDialogViewParts', () => ({
    EntityList: ({
        rows,
        error
    }: {
        rows: readonly { id?: string }[];
        error?: string;
    }) => (
        <div data-testid="entity-list" data-error={error || ''}>
            {rows.map((row, index) => (
                <span key={`${row.id}:${index}`} data-testid="entity-row">
                    {row.id}
                </span>
            ))}
        </div>
    ),
    FavoriteWorldGroups: () => null,
    UserGroupSection: () => null
}));

vi.mock('./UserDialogMutualGraph', () => ({
    UserDialogMutualGraph: () => <div data-testid="mutual-graph" />
}));

vi.mock('./UserDialogSearchHeader', () => ({
    UserDialogSearchHeader: () => <div data-testid="search-header" />,
    UserDialogSortSelect: () => <div data-testid="sort-select" />
}));

vi.mock('@/components/layout/ToolbarControls', () => ({
    ToolbarIconButton: () => <div />,
    ToolbarSegmented: () => <div />,
    ToolbarActions: () => <div />,
    ToolbarRefreshButton: () => <div />,
    ToolbarSearch: () => <div />,
    ToolbarStatus: () => <div />,
    ToolbarViews: () => <div />
}));

import { UserDialogMutualTab } from './UserDialogDataTabs';

const cloudRow: CloudMutualFallbackRow = {
    id: 'usr_cloud_friend',
    displayName: 'Cloud Friend',
    iconUrl: 'https://img.example/cloud',
    coSeenCount: 5,
    lastSeen: '2026-03-01T00:00:00Z'
};

function renderMutualTab(
    overrides: Partial<Parameters<typeof UserDialogMutualTab>[0]> = {}
) {
    return render(
        <UserDialogMutualTab
            mutualFriends={[]}
            filteredMutualFriends={[]}
            visibleMutualFriends={[]}
            filteredCloudMutualFriends={[]}
            cloudMutualStatus="idle"
            mutualOfficialUnavailable={false}
            remoteStatus={{}}
            remoteErrors={{}}
            loadTab={vi.fn()}
            search={{
                mutual: '',
                groups: '',
                worlds: '',
                favoriteWorlds: '',
                avatars: ''
            }}
            setSearch={vi.fn()}
            mutualSort="alphabetical"
            setMutualSort={vi.fn()}
            {...overrides}
        />
    );
}

describe('UserDialogMutualTab cloud source labeling', () => {
    afterEach(cleanup);

    it('labels cloud rows with the cloud hint and badge', () => {
        renderMutualTab({
            mutualOfficialUnavailable: true,
            filteredCloudMutualFriends: [cloudRow],
            cloudMutualStatus: 'ready'
        });

        expect(
            screen.getByText(
                'dialog.user.mutual_friends.official_unavailable_notice'
            )
        ).not.toBeNull();
        expect(
            screen.getByText('dialog.user.mutual_friends.cloud_fallback_hint')
        ).not.toBeNull();
        expect(
            screen.getByText('dialog.user.mutual_friends.cloud_badge')
        ).not.toBeNull();
        expect(screen.getByText('usr_cloud_friend')).not.toBeNull();
    });

    it('labels the official rows too when cloud rows are mixed in', () => {
        renderMutualTab({
            mutualFriends: [{ id: 'usr_official_friend' }],
            filteredMutualFriends: [{ id: 'usr_official_friend' }],
            visibleMutualFriends: [{ id: 'usr_official_friend' }],
            filteredCloudMutualFriends: [cloudRow],
            cloudMutualStatus: 'ready'
        });

        expect(
            screen.getByText('dialog.user.mutual_friends.official_source_hint')
        ).not.toBeNull();
        expect(
            screen.getByText('dialog.user.mutual_friends.official_badge')
        ).not.toBeNull();
        expect(
            screen.getByText('dialog.user.mutual_friends.cloud_badge')
        ).not.toBeNull();
        expect(screen.getAllByTestId('entity-list')).toHaveLength(2);
    });

    it('does not show the generic empty state when the official API is unavailable', () => {
        renderMutualTab({
            mutualOfficialUnavailable: true,
            cloudMutualStatus: 'unavailable'
        });

        expect(screen.queryAllByTestId('entity-list')).toHaveLength(0);
        expect(
            screen.getByText(
                'dialog.user.mutual_friends.cloud_unavailable_notice'
            )
        ).not.toBeNull();
    });

    it('shows no cloud chrome for an official-only tab', () => {
        renderMutualTab({
            mutualFriends: [{ id: 'usr_official_friend' }],
            filteredMutualFriends: [{ id: 'usr_official_friend' }],
            visibleMutualFriends: [{ id: 'usr_official_friend' }]
        });

        expect(
            screen.queryByText('dialog.user.mutual_friends.cloud_badge')
        ).toBeNull();
        expect(
            screen.queryByText('dialog.user.mutual_friends.official_badge')
        ).toBeNull();
        expect(screen.getAllByTestId('entity-list')).toHaveLength(1);
    });

    it('keeps the retryable error for ordinary failures', () => {
        renderMutualTab({
            remoteStatus: { mutual: 'error' },
            remoteErrors: { mutual: 'network down' }
        });

        const list = screen.getByTestId('entity-list');
        expect(list.dataset.error).toBe('network down');
        expect(
            screen.queryByText(
                'dialog.user.mutual_friends.official_unavailable_notice'
            )
        ).toBeNull();
    });
});
