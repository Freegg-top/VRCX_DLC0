// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { HotWorldRow } from '@/repositories/hotWorldsRepository';

import { HotWorldsList, type RankedHotWorld } from './HotWorldsList';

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

function renderList(worlds: HotWorldRow[]) {
    const columns: RankedHotWorld[][] = [
        worlds.map((world, index) => ({ world, rank: index + 1 }))
    ];
    return render(
        <HotWorldsList
            columns={columns}
            maxFriends={2}
            onOpenDetail={vi.fn()}
            onOpenWorld={vi.fn()}
        />
    );
}

describe('HotWorldsList world name hint', () => {
    afterEach(() => {
        cleanup();
    });

    it('explains id-shaped names in the row title', () => {
        renderList([worldRow()]);

        // 仍显示 ID，title 给出可读提示。
        expect(screen.getByText('wrld_a').getAttribute('title')).toBe(
            'view.charts.hot_worlds.name_not_cached'
        );
    });

    it('shows the real name as the title once resolved', () => {
        renderList([worldRow({ worldName: 'World A', worldNameIsId: false })]);

        expect(screen.getByText('World A').getAttribute('title')).toBe(
            'World A'
        );
    });

    it('treats rows without the flag as already named', () => {
        renderList([
            worldRow({ worldName: 'World A', worldNameIsId: undefined })
        ]);

        expect(screen.getByText('World A').getAttribute('title')).toBe(
            'World A'
        );
    });
});
