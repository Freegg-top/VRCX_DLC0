// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    copyTextToClipboard: vi.fn().mockResolvedValue(true)
}));

vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: mocks.copyTextToClipboard
}));

import {
    EntityDialogTabContent,
    EntityDialogTabs,
    EntityRawJson
} from './EntityDialogScaffold';

describe('EntityRawJson', () => {
    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
    });

    it('omits top-level app fields while preserving nested external JSON', async () => {
        render(
            <EntityRawJson
                value={{
                    id: 'usr_1',
                    $trustLevel: 'User',
                    metadata: {
                        $remoteField: 'preserved',
                        visible: true
                    }
                }}
            />
        );

        expect(screen.queryByText(/trustLevel/)).toBeNull();

        fireEvent.click(screen.getByText('"metadata":'));
        expect(screen.getByText('"$remoteField":')).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.copy' })
        );

        await waitFor(() => {
            expect(mocks.copyTextToClipboard).toHaveBeenCalledWith(
                JSON.stringify(
                    {
                        id: 'usr_1',
                        metadata: {
                            $remoteField: 'preserved',
                            visible: true
                        }
                    },
                    null,
                    2
                )
            );
        });
    });
});

describe('EntityDialogTabContent', () => {
    afterEach(() => {
        cleanup();
    });

    function renderTabs(activeTab: string, keptTabs: ReadonlySet<string>) {
        return (
            <EntityDialogTabs
                value={activeTab}
                onValueChange={vi.fn()}
                tabs={[
                    { value: 'info', label: 'Info' },
                    { value: 'groups', label: 'Groups' }
                ]}
                keptTabs={keptTabs}
            >
                <EntityDialogTabContent value="info">
                    <span>info panel</span>
                </EntityDialogTabContent>
                <EntityDialogTabContent value="groups">
                    <span>groups panel</span>
                </EntityDialogTabContent>
            </EntityDialogTabs>
        );
    }

    it('keeps inactive panels mounted only when they are listed as kept', () => {
        const view = render(renderTabs('groups', new Set(['groups'])));
        expect(screen.queryByText('info panel')).toBeNull();

        view.rerender(renderTabs('groups', new Set(['info', 'groups'])));
        expect(screen.getByText('info panel')).not.toBeNull();
        expect(screen.getByText('groups panel')).not.toBeNull();
    });

    it('renders the panel as a non-scrolling frame when frame is set', () => {
        render(
            <EntityDialogTabs
                value="groups"
                onValueChange={vi.fn()}
                tabs={[
                    { value: 'info', label: 'Info' },
                    { value: 'groups', label: 'Groups' }
                ]}
                keptTabs={new Set(['info', 'groups'])}
            >
                <EntityDialogTabContent value="info">
                    <span>info panel</span>
                </EntityDialogTabContent>
                <EntityDialogTabContent value="groups" frame>
                    <span>groups panel</span>
                </EntityDialogTabContent>
            </EntityDialogTabs>
        );

        const infoPanel = screen
            .getByText('info panel')
            .closest('[data-slot="tabs-content"]');
        const groupsPanel = screen
            .getByText('groups panel')
            .closest('[data-slot="tabs-content"]');

        // 默认面板自己滚动；frame 面板只留 8px 顶距，滚动交给卡片内部。
        expect(infoPanel?.className).toContain('overflow-auto');
        expect(infoPanel?.className).toContain('px-1');
        expect(groupsPanel?.className).toContain('overflow-hidden');
        expect(groupsPanel?.className).toContain('pt-2');
        expect(groupsPanel?.className).not.toContain('overflow-auto');
        expect(groupsPanel?.className).not.toContain('px-1');
    });
});

describe('EntityDialogTabs activeColor', () => {
    afterEach(() => {
        cleanup();
    });

    it('colors only the active tab trigger and the indicator with the theme color', () => {
        render(
            <EntityDialogTabs
                value="info"
                onValueChange={vi.fn()}
                tabs={[
                    { value: 'info', label: 'Info' },
                    { value: 'groups', label: 'Groups' }
                ]}
                activeColor="#12ab34"
            >
                <EntityDialogTabContent value="info">
                    <span>info panel</span>
                </EntityDialogTabContent>
            </EntityDialogTabs>
        );

        const triggers = [
            ...document.querySelectorAll<HTMLElement>('[data-slot="tabs-tab"]')
        ];
        expect(triggers).toHaveLength(2);
        // 老版口径：只有激活的页签带主题色，未选中的保持默认。
        expect(triggers[0].style.color).toBe('rgb(18, 171, 52)');
        expect(triggers[1].style.color).toBe('');

        const indicator = document.querySelector<HTMLElement>(
            '[data-slot="tab-indicator"]'
        );
        expect(indicator?.style.backgroundColor).toBe('rgb(18, 171, 52)');
    });

    it('keeps the default colors when no theme color is given', () => {
        render(
            <EntityDialogTabs
                value="info"
                onValueChange={vi.fn()}
                tabs={[{ value: 'info', label: 'Info' }]}
            >
                <EntityDialogTabContent value="info">
                    <span>info panel</span>
                </EntityDialogTabContent>
            </EntityDialogTabs>
        );

        const trigger = document.querySelector<HTMLElement>(
            '[data-slot="tabs-tab"]'
        );
        const indicator = document.querySelector<HTMLElement>(
            '[data-slot="tab-indicator"]'
        );
        expect(trigger?.style.color).toBe('');
        expect(indicator?.style.backgroundColor).toBe('');
    });
});

describe('EntityDialogTabs barClassName', () => {
    afterEach(() => {
        cleanup();
    });

    const tabs = [
        { value: 'info', label: 'Info' },
        { value: 'groups', label: 'Groups' }
    ];

    function renderTabs(props: { barClassName?: string; actions?: ReactNode }) {
        return render(
            <EntityDialogTabs
                value="info"
                onValueChange={vi.fn()}
                tabs={tabs}
                {...props}
            >
                <EntityDialogTabContent value="info">
                    <span>info panel</span>
                </EntityDialogTabContent>
            </EntityDialogTabs>
        );
    }

    function tabList() {
        return document.querySelector<HTMLElement>('[data-slot="tabs-list"]');
    }

    it('keeps the tab bar untouched when no barClassName is given', () => {
        renderTabs({});

        const list = tabList();
        expect(list).not.toBeNull();
        expect(list?.className).toContain('bg-transparent');
        expect(list?.className).toContain('rounded-none');
        expect(list?.className).toContain('border-b');
        expect(list?.className).not.toContain('bg-card/80');
    });

    it('puts barClassName on the tab list when there are no actions', () => {
        renderTabs({ barClassName: 'bg-card/80 rounded-xl px-3' });

        const list = tabList();
        expect(list?.className).toContain('bg-card/80');
        expect(list?.className).toContain('rounded-xl');
        expect(list?.className).toContain('px-3');
        expect(list?.className).toContain('border-b');
        // cn 会把同组的旧类去掉。
        expect(list?.className).not.toContain('bg-transparent');
        expect(list?.className).not.toContain('rounded-none');
    });

    it('puts barClassName on the whole row when there are actions', () => {
        renderTabs({
            barClassName: 'bg-card/80 rounded-xl px-3',
            actions: <button type="button">act</button>
        });

        const list = tabList();
        const row = list?.parentElement;
        expect(row).not.toBeNull();
        expect(row?.className).toContain('bg-card/80');
        expect(row?.className).toContain('rounded-xl');
        expect(row?.className).toContain('px-3');
        // 页签行本身保持透明，底色由整行统一铺，actions 那一段不会半截没底色。
        expect(list?.className).toContain('bg-transparent');
        expect(list?.className).not.toContain('bg-card/80');
        expect(row?.contains(screen.getByText('act'))).toBe(true);
    });
});
