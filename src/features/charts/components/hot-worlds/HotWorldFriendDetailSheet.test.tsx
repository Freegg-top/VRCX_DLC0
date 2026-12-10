// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { HotWorldRow } from '@/repositories/hotWorldsRepository';

import { HotWorldFriendDetailSheet } from './HotWorldFriendDetailSheet';

function worldRow(overrides: Partial<HotWorldRow> = {}): HotWorldRow {
    return {
        worldId: 'wrld_a',
        worldName: 'wrld_a',
        worldNameIsId: true,
        visitCount: 3,
        uniqueFriends: 2,
        lastVisited: '2026-12-01T10:00:00.000Z',
        trend: 'rising',
        ...overrides
    };
}

function renderSheet(selectedWorld: HotWorldRow | null) {
    return render(
        <HotWorldFriendDetailSheet
            friendDetail={[]}
            isLoading={false}
            onClose={vi.fn()}
            onOpenUser={vi.fn()}
            onOpenWorld={vi.fn()}
            selectedWorld={selectedWorld}
        />
    );
}

describe('HotWorldFriendDetailSheet title', () => {
    afterEach(() => {
        cleanup();
    });

    it('explains an id-shaped title', () => {
        renderSheet(worldRow());

        expect(
            screen.getByRole('button', { name: 'wrld_a' }).getAttribute('title')
        ).toBe('view.charts.hot_worlds.name_not_cached');
    });

    it('shows the resolved name without the hint', () => {
        renderSheet(worldRow({ worldName: 'World A', worldNameIsId: false }));

        expect(
            screen
                .getByRole('button', { name: 'World A' })
                .getAttribute('title')
        ).toBe('World A');
    });
});
