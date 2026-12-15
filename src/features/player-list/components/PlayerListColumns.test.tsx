// @vitest-environment jsdom

import { cleanup, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import type { AppRow } from '@/components/data-table/appTable';

import type { PlayerListRow } from '../playerListTypes';
import {
    playerListIconWeight,
    usePlayerListColumns
} from './PlayerListColumns';

function renderRankCell(row: Partial<PlayerListRow>) {
    const { result } = renderHook(() => usePlayerListColumns());
    const rank = result.current.find((column) => column.id === 'rank');
    if (typeof rank?.cell !== 'function') {
        throw new Error('missing rank cell');
    }
    const cell = rank.cell as (context: {
        row: AppRow<PlayerListRow>;
    }) => ReactNode;
    render(<>{cell({ row: { original: row } as AppRow<PlayerListRow> })}</>);
}

function renderIconCell(row: Partial<PlayerListRow>) {
    const { result } = renderHook(() => usePlayerListColumns());
    const icon = result.current.find((column) => column.id === 'icon');
    if (typeof icon?.cell !== 'function') {
        throw new Error('missing icon cell');
    }
    const cell = icon.cell as (context: {
        row: AppRow<PlayerListRow>;
    }) => ReactNode;
    render(<>{cell({ row: { original: row } as AppRow<PlayerListRow> })}</>);
}

afterEach(() => {
    cleanup();
});

describe('usePlayerListColumns rank', () => {
    it('shows the localized trust rank instead of the raw API label', () => {
        renderRankCell({
            trustClass: 'x-tag-veteran',
            trustLevel: 'Trusted User'
        });

        expect(
            screen.getByText(
                'view.settings.appearance.user_colors.trust_levels.trusted_user'
            )
        ).toBeTruthy();
    });

    it('falls back to the raw label for an unknown trust class', () => {
        renderRankCell({ trustClass: 'x-tag-other', trustLevel: 'Legend' });

        expect(screen.getByText('Legend')).toBeTruthy();
    });
});

describe('mutual badges in the icon column', () => {
    it('renders the mutual friends and mutual groups badges for non-friends with counts', () => {
        renderIconCell({
            mutualBadges: { friends: 7, groups: 3, optedOut: false }
        });

        // 角标 tooltip 通过 aria-label 暴露（测试环境 t 返回键名），数字直接渲染
        expect(
            screen.getByLabelText('table.playerList.mutual_friends')
        ).toBeTruthy();
        expect(screen.getByText('7')).toBeTruthy();
        expect(
            screen.getByLabelText(
                'view.player_list.mutual_badges.mutual_groups'
            )
        ).toBeTruthy();
        expect(screen.getByText('3')).toBeTruthy();
    });

    it('hides each badge on its own when only the other one has a count', () => {
        renderIconCell({
            mutualBadges: { friends: 0, groups: 3, optedOut: false }
        });
        expect(
            screen.queryByLabelText('table.playerList.mutual_friends')
        ).toBeNull();
        expect(screen.getByText('3')).toBeTruthy();
        cleanup();

        renderIconCell({
            mutualBadges: { friends: 7, groups: 0, optedOut: false }
        });
        expect(screen.getByText('7')).toBeTruthy();
        expect(
            screen.queryByLabelText(
                'view.player_list.mutual_badges.mutual_groups'
            )
        ).toBeNull();
    });

    it('hides the zero-count badges and shows nothing without badge data', () => {
        renderIconCell({
            mutualBadges: { friends: 0, groups: 0, optedOut: false }
        });
        expect(
            screen.queryByLabelText('table.playerList.mutual_friends')
        ).toBeNull();
        expect(
            screen.queryByLabelText(
                'view.player_list.mutual_badges.mutual_groups'
            )
        ).toBeNull();
        cleanup();

        renderIconCell({});
        expect(
            screen.queryByLabelText('table.playerList.mutual_friends')
        ).toBeNull();
        expect(
            screen.queryByLabelText(
                'view.player_list.mutual_badges.mutual_groups'
            )
        ).toBeNull();
    });

    it('shows no mutual badges for friends', () => {
        renderIconCell({
            isFriend: true,
            mutualBadges: { friends: 7, groups: 3, optedOut: false }
        });
        expect(
            screen.queryByLabelText('table.playerList.mutual_friends')
        ).toBeNull();
        expect(
            screen.queryByLabelText(
                'view.player_list.mutual_badges.mutual_groups'
            )
        ).toBeNull();
    });
});

describe('playerListIconWeight', () => {
    const base = {
        userId: 'usr_x',
        displayName: 'X'
    } as PlayerListRow;

    it('ranks mutual friend counts above mutual group counts', () => {
        // 好友档 (51-90) 全部高于群组档 (26-45)
        const withFriends = playerListIconWeight({
            ...base,
            mutualBadges: { friends: 1, groups: 0, optedOut: false }
        });
        const withGroups = playerListIconWeight({
            ...base,
            mutualBadges: { friends: 0, groups: 20, optedOut: false }
        });
        expect(withFriends).toBeGreaterThan(withGroups);
    });

    it('keeps friends above strangers regardless of mutual counts', () => {
        const friend = playerListIconWeight({
            ...base,
            isFriend: true
        });
        const stranger = playerListIconWeight({
            ...base,
            mutualBadges: { friends: 40, groups: 20, optedOut: false }
        });
        expect(friend).toBeGreaterThan(stranger);
    });

    it('sorts by mutual friend count descending within strangers', () => {
        const low = playerListIconWeight({
            ...base,
            mutualBadges: { friends: 2, groups: 0, optedOut: false }
        });
        const high = playerListIconWeight({
            ...base,
            mutualBadges: { friends: 12, groups: 1, optedOut: false }
        });
        expect(high).toBeGreaterThan(low);
    });

    it('penalizes blocked and muted players', () => {
        const plain = playerListIconWeight(base);
        const blocked = playerListIconWeight({ ...base, isBlocked: true });
        const muted = playerListIconWeight({ ...base, isMuted: true });
        expect(blocked).toBeLessThan(plain);
        expect(muted).toBeLessThan(plain);
    });

    it('ignores mutual badges on friends (原版：好友不参与共同好友计数)', () => {
        const friendWithBadge = playerListIconWeight({
            ...base,
            isFriend: true,
            mutualBadges: { friends: 30, groups: 10, optedOut: false }
        });
        const friendPlain = playerListIconWeight({
            ...base,
            isFriend: true
        });
        expect(friendWithBadge).toBe(friendPlain);
    });
});
