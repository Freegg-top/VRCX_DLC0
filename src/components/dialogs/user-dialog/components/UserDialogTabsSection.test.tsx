// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UserDialogProfileBackgroundProvider } from './UserDialogInfoCard';

const mocks = vi.hoisted(() => ({
    infoTabProps: [] as Array<Record<string, unknown>>
}));

// 各页签面板与本用例无关：信息页只记录收到的 props，其余面板直接空渲染。
vi.mock('./UserDialogDataTabs', () => {
    const stub = () => null;
    return {
        UserDialogActivityTab: stub,
        UserDialogAvatarsTab: stub,
        UserDialogFavoriteWorldsTab: stub,
        UserDialogInstanceHistoryTab: stub,
        UserDialogJsonTab: stub,
        UserDialogMutualTab: stub,
        UserDialogWorldsTab: stub
    };
});
vi.mock('./UserDialogFeedTab', () => ({ UserDialogFeedTab: () => null }));
vi.mock('./UserDialogGroupsTab', () => ({ UserDialogGroupsTab: () => null }));
vi.mock('./UserDialogInfoTab', () => ({
    UserDialogInfoTab: (props: Record<string, unknown>) => {
        mocks.infoTabProps.push(props);
        return null;
    }
}));

import { UserDialogTabsSection } from './UserDialogTabsSection';

afterEach(cleanup);

type TabsSectionProps = ComponentProps<typeof UserDialogTabsSection>;

function createProps(info: Record<string, unknown> = {}): TabsSectionProps {
    return {
        tabsModel: {
            root: {
                activeTab: 'info',
                tabCounts: {},
                tabs: [{ value: 'info', label: 'Info' }]
            },
            info,
            presence: {},
            remote: {},
            mutual: {},
            groups: {},
            worlds: {},
            favoriteWorlds: {},
            avatars: {},
            history: {}
        },
        tabsCommands: { changeTab: vi.fn() }
    } as unknown as TabsSectionProps;
}

function renderTabsSection(
    hasProfileBackground: boolean,
    info: Record<string, unknown> = {}
) {
    return render(
        <UserDialogProfileBackgroundProvider active={hasProfileBackground}>
            <UserDialogTabsSection {...createProps(info)} />
        </UserDialogProfileBackgroundProvider>
    );
}

function tabList() {
    return document.querySelector<HTMLElement>('[data-slot="tabs-list"]');
}

describe('UserDialogTabsSection tab bar surface', () => {
    it('keeps the tab bar as-is when the profile has no background', () => {
        renderTabsSection(false);

        const list = tabList();
        expect(list).not.toBeNull();
        expect(list?.className).toContain('bg-transparent');
        expect(list?.className).toContain('rounded-none');
        expect(list?.className).not.toContain('bg-card/80');
    });

    it('gives the whole tab bar the card surface when the profile has a background', () => {
        renderTabsSection(true);

        const list = tabList();
        expect(list).not.toBeNull();
        expect(list?.className).toContain('bg-card/80');
        expect(list?.className).toContain('rounded-xl');
        expect(list?.className).toContain('px-3');
        expect(list?.className).not.toContain('bg-transparent');
        expect(list?.className).not.toContain('rounded-none');
    });
});

describe('UserDialogTabsSection bio history', () => {
    beforeEach(() => {
        mocks.infoTabProps.length = 0;
    });

    it('loads the bio history of the profile owner for the current user', () => {
        renderTabsSection(false, {
            isCurrentUser: true,
            profile: { id: 'usr_self' }
        });

        expect(mocks.infoTabProps.at(-1)?.bioHistorySection).toEqual({
            userId: 'usr_self'
        });
    });

    it('leaves the bio history out for other users', () => {
        renderTabsSection(false, {
            isCurrentUser: false,
            profile: { id: 'usr_other' }
        });

        expect(mocks.infoTabProps.at(-1)?.bioHistorySection).toBeUndefined();
    });
});
