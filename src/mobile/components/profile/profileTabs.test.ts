import { describe, expect, it } from 'vitest';

import {
    formatProfileTabCount,
    normalizeProfileTabCounts,
    profileTabEvidence,
    resolveActiveProfileTab,
    resolveVisibleProfileTabs,
    sameProfileTabSet,
    type ProfileTabCounts
} from './profileTabs';

const COUNTS: ProfileTabCounts = {
    mutual: 3,
    groups: 0,
    worlds: 0,
    favoriteWorlds: 2,
    avatars: null
};

describe('normalizeProfileTabCounts', () => {
    it('maps the command output and keeps missing fields as null', () => {
        expect(
            normalizeProfileTabCounts({
                mutualFriends: 12,
                groups: null,
                worlds: 4,
                favoriteWorlds: undefined,
                avatars: 0
            })
        ).toEqual({
            mutual: 12,
            groups: null,
            worlds: 4,
            favoriteWorlds: null,
            avatars: 0
        });
    });

    it('never throws on garbage', () => {
        expect(normalizeProfileTabCounts(null)).toEqual({
            mutual: null,
            groups: null,
            worlds: null,
            favoriteWorlds: null,
            avatars: null
        });
    });
});

describe('profileTabEvidence', () => {
    it('uses the favourite worlds count for the worlds tab', () => {
        expect(profileTabEvidence('worlds', COUNTS)).toBe('yes');
        expect(
            profileTabEvidence('worlds', { ...COUNTS, favoriteWorlds: 0 })
        ).toBe('no');
    });

    it('reports unknown when the backend does not count that tab', () => {
        // 别人的模型计数恒为 null（后端只给自己算模型数）。
        expect(profileTabEvidence('avatars', COUNTS)).toBe('unknown');
        expect(profileTabEvidence('groups', null)).toBe('unknown');
    });
});

describe('formatProfileTabCount', () => {
    it('shows counts for the counted tabs only', () => {
        expect(formatProfileTabCount('mutual', COUNTS)).toBe('3');
        expect(formatProfileTabCount('groups', COUNTS)).toBe('0');
        expect(formatProfileTabCount('avatars', COUNTS)).toBe('');
        expect(formatProfileTabCount('worlds', COUNTS)).toBe('');
        expect(formatProfileTabCount('info', COUNTS)).toBe('');
        expect(formatProfileTabCount('mutual', null)).toBe('');
    });
});

describe('resolveVisibleProfileTabs', () => {
    it('shows every tab for a friend', () => {
        expect(
            resolveVisibleProfileTabs({
                isFriend: true,
                countsState: 'unavailable',
                counts: null,
                memoAvailable: false,
                hiddenTabs: []
            })
        ).toEqual(['info', 'mutual', 'groups', 'worlds', 'avatars', 'memo']);
    });

    it('keeps only tabs with data for a non-friend', () => {
        expect(
            resolveVisibleProfileTabs({
                isFriend: false,
                countsState: 'ready',
                counts: COUNTS,
                memoAvailable: false,
                hiddenTabs: []
            })
        ).toEqual(['info', 'mutual', 'worlds', 'avatars']);
    });

    it('hides every data tab when the counts are unavailable', () => {
        expect(
            resolveVisibleProfileTabs({
                isFriend: false,
                countsState: 'unavailable',
                counts: null,
                memoAvailable: false,
                hiddenTabs: []
            })
        ).toEqual(['info']);
    });

    it('shows the memo tab for a non-friend only when a note exists', () => {
        expect(
            resolveVisibleProfileTabs({
                isFriend: false,
                countsState: 'ready',
                counts: { ...COUNTS, mutual: 0, favoriteWorlds: 0 },
                memoAvailable: true,
                hiddenTabs: []
            })
        ).toEqual(['info', 'avatars', 'memo']);
    });

    it('hides tabs that finished loading empty', () => {
        expect(
            resolveVisibleProfileTabs({
                isFriend: false,
                countsState: 'ready',
                counts: COUNTS,
                memoAvailable: false,
                hiddenTabs: ['avatars']
            })
        ).toEqual(['info', 'mutual', 'worlds']);
    });
});

describe('resolveActiveProfileTab / sameProfileTabSet', () => {
    it('falls back to the info tab when the active tab is hidden', () => {
        expect(resolveActiveProfileTab('avatars', ['info', 'mutual'])).toBe(
            'info'
        );
        expect(resolveActiveProfileTab('mutual', ['info', 'mutual'])).toBe(
            'mutual'
        );
    });

    it('compares tab sets regardless of order', () => {
        expect(sameProfileTabSet(['info', 'mutual'], ['mutual', 'info'])).toBe(
            true
        );
        expect(sameProfileTabSet(['info'], ['info', 'mutual'])).toBe(false);
    });
});
