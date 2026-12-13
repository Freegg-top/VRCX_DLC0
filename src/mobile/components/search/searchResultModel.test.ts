import { describe, expect, it } from 'vitest';

import {
    normalizeGroupResult,
    normalizeSearchResult,
    normalizeUserResult,
    normalizeWorldResult,
    parseSearchResponse,
    searchUserStatusLabelKey
} from './searchResultModel';

describe('parseSearchResponse', () => {
    it('parses a successful array response', () => {
        expect(
            parseSearchResponse({
                status: 200,
                data: JSON.stringify([{ id: 'usr_a' }])
            })
        ).toEqual([{ id: 'usr_a' }]);
    });

    it('throws with the VRChat error message on a failed status', () => {
        expect(() =>
            parseSearchResponse({
                status: 401,
                data: JSON.stringify({ error: { message: 'unauthorized' } })
            })
        ).toThrow('unauthorized');
    });

    it('throws when the body carries an error object on a 200', () => {
        expect(() =>
            parseSearchResponse({
                status: 200,
                data: JSON.stringify({ error: 'bad request' })
            })
        ).toThrow('bad request');
    });

    it('returns an empty list for an empty body', () => {
        expect(parseSearchResponse({ status: 200, data: '' })).toEqual([]);
    });
});

describe('normalizeUserResult', () => {
    it('maps the VRChat user payload', () => {
        const result = normalizeUserResult(
            {
                id: 'usr_a',
                displayName: 'Alice',
                username: 'alice',
                status: 'join me',
                statusDescription: 'hi',
                isFriend: true,
                currentAvatarThumbnailImageUrl: 'https://example.com/a.png'
            },
            null
        );
        expect(result).toMatchObject({
            kind: 'user',
            id: 'usr_a',
            displayName: 'Alice',
            username: 'alice',
            status: 'join me',
            statusDescription: 'hi',
            isFriend: true,
            imageUrl: 'https://example.com/a.png'
        });
    });

    it('drops rows without an id', () => {
        expect(normalizeUserResult({ displayName: 'Alice' }, null)).toBeNull();
        expect(normalizeUserResult('nope', null)).toBeNull();
    });
});

describe('normalizeWorldResult', () => {
    it('maps the VRChat world payload', () => {
        expect(
            normalizeWorldResult(
                {
                    id: 'wrld_a',
                    name: 'World',
                    authorName: 'Author',
                    capacity: 32,
                    occupants: 4,
                    favorites: 10,
                    heat: 2,
                    releaseStatus: 'public'
                },
                null
            )
        ).toMatchObject({
            kind: 'world',
            id: 'wrld_a',
            name: 'World',
            authorName: 'Author',
            capacity: 32,
            occupants: 4,
            favorites: 10,
            heat: 2
        });
    });
});

describe('normalizeGroupResult', () => {
    it('maps the VRChat group payload', () => {
        expect(
            normalizeGroupResult(
                {
                    id: 'grp_a',
                    name: 'Group',
                    shortCode: 'GRP',
                    discriminator: '1234',
                    memberCount: 42,
                    membershipStatus: 'member'
                },
                null
            )
        ).toMatchObject({
            kind: 'group',
            id: 'grp_a',
            shortCode: 'GRP',
            discriminator: '1234',
            memberCount: 42,
            membershipStatus: 'member'
        });
    });
});

describe('normalizeSearchResult', () => {
    it('dispatches on the active tab', () => {
        expect(
            normalizeSearchResult('world', { id: 'wrld_a' }, null)?.kind
        ).toBe('world');
        expect(
            normalizeSearchResult('group', { id: 'grp_a' }, null)?.kind
        ).toBe('group');
    });
});

describe('searchUserStatusLabelKey', () => {
    it('maps statuses and falls back to offline', () => {
        expect(searchUserStatusLabelKey('active')).toBe(
            'search.user.status_active'
        );
        expect(searchUserStatusLabelKey('join me')).toBe(
            'search.user.status_join_me'
        );
        expect(searchUserStatusLabelKey('')).toBe('search.user.status_offline');
    });
});
