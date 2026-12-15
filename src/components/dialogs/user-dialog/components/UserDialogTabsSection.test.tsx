// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { UserDialogProfileBackgroundProvider } from './UserDialogInfoCard';

// 各页签面板与本用例无关：只关心标签栏本身传了什么类名。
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
vi.mock('./UserDialogInfoTab', () => ({ UserDialogInfoTab: () => null }));

import { UserDialogTabsSection } from './UserDialogTabsSection';

afterEach(cleanup);

type TabsSectionProps = ComponentProps<typeof UserDialogTabsSection>;

function createProps(): TabsSectionProps {
    return {
        tabsModel: {
            root: {
                activeTab: 'info',
                tabCounts: {},
                tabs: [{ value: 'info', label: 'Info' }]
            },
            info: {},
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

function renderTabsSection(hasProfileBackground: boolean) {
    return render(
        <UserDialogProfileBackgroundProvider active={hasProfileBackground}>
            <UserDialogTabsSection {...createProps()} />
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
