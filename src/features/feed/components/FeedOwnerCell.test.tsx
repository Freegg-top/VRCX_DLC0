// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { FeedRow } from '@/components/feed/feedTypes';
import type {
    AccountIdentity,
    AccountRecord,
    AccountSlot
} from '@/shared/accounts/identity';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';

import { FeedRowOwnerSigil } from './FeedOwnerCell';

function identity(userId: string, slot: number): AccountIdentity {
    return {
        userId,
        slot: slot as AccountSlot,
        abbreviation: userId.slice(-2).toUpperCase(),
        abbreviationKind: 'latin'
    };
}

function account(userId: string, displayName: string): AccountRecord {
    return {
        userId,
        displayName,
        username: userId,
        avatarUrl: null,
        session: 'offline',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null
    };
}

function feedRow(overrides: Partial<FeedRow> = {}): FeedRow {
    return {
        type: 'GPS',
        userId: 'usr_friend',
        created_at: '2026-08-11T00:00:00Z',
        ...overrides
    };
}

describe('FeedRowOwnerSigil', () => {
    beforeEach(() => {
        useAccountRegistryStore.setState({
            identitiesById: {
                usr_a: identity('usr_a', 3),
                usr_b: identity('usr_b', 1),
                usr_c: identity('usr_c', 5)
            },
            accountsById: {
                usr_a: account('usr_a', 'Alpha'),
                usr_b: account('usr_b', 'Bravo'),
                usr_c: account('usr_c', 'Charlie')
            }
        });
    });

    afterEach(() => {
        cleanup();
    });

    it('renders one sigil for a single owner row', () => {
        const view = render(
            <FeedRowOwnerSigil row={feedRow({ ownerUserId: 'usr_a' })} />
        );

        const sigils = view.container.querySelectorAll('[role="img"]');
        expect(sigils).toHaveLength(1);
        expect(sigils[0].getAttribute('aria-label')).toBe('Alpha');
        expect(sigils[0].getAttribute('data-account-slot')).toBe('3');
        expect(view.container.firstElementChild?.className).not.toContain(
            'gap-0.5'
        );
    });

    it('renders one sigil per owner for a merged row, ordered by slot', () => {
        const view = render(
            <FeedRowOwnerSigil
                row={feedRow({
                    ownerUserId: 'usr_a',
                    ownerUserIds: ['usr_a', 'usr_b']
                })}
            />
        );

        const sigils = view.container.querySelectorAll('[role="img"]');
        expect(sigils).toHaveLength(2);
        // 槽位升序：1（usr_b）在前，3（usr_a）在后。
        expect(
            [...sigils].map((sigil) => sigil.getAttribute('data-account-slot'))
        ).toEqual(['1', '3']);
        expect(
            [...sigils].map((sigil) => sigil.getAttribute('aria-label'))
        ).toEqual(['Bravo', 'Alpha']);
        expect(view.container.firstElementChild?.className).toContain(
            'gap-0.5'
        );
    });

    it('skips owners without an identity and falls back to the owner id label', () => {
        const view = render(
            <FeedRowOwnerSigil
                row={feedRow({
                    ownerUserId: 'usr_a',
                    ownerUserIds: ['usr_a', 'usr_unknown']
                })}
            />
        );

        const sigils = view.container.querySelectorAll('[role="img"]');
        expect(sigils).toHaveLength(1);
        expect(sigils[0].getAttribute('aria-label')).toBe('Alpha');
    });

    it('renders nothing without an owner or without a registered account', () => {
        const empty = render(<FeedRowOwnerSigil row={feedRow()} />);
        expect(empty.container.innerHTML).toBe('');

        const unknown = render(
            <FeedRowOwnerSigil row={feedRow({ ownerUserId: 'usr_zzz' })} />
        );
        expect(unknown.container.innerHTML).toBe('');
    });
});
