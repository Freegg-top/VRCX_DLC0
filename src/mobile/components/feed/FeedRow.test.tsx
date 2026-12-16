// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { FriendRosterById } from '@/domain/friends/types';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';

import type { FeedRowOutput } from '../../bindings';
import { useMobileAccountScopeStore } from '../../state/mobileAccountScopeStore';
import { FeedRow } from './FeedRow';

const ACTIVE_ID = 'usr_a';
const OTHER_ID = 'usr_b';
const FRIEND_ID = 'usr_friend';

function row(overrides: Partial<FeedRowOutput>): FeedRowOutput {
    return {
        userId: FRIEND_ID,
        type: 'Online',
        created_at: '2026-12-13T00:00:00.000Z',
        ...overrides
    };
}

function renderRow(value: FeedRowOutput): HTMLElement {
    const { container } = render(
        <MemoryRouter>
            <FeedRow row={value} onOpenActions={() => {}} />
        </MemoryRouter>
    );
    return container;
}

/** 头像是 `alt=""` 的装饰图（无 img 角色），按标签取。 */
function avatarSrc(container: HTMLElement): string {
    return container.querySelector('img')?.getAttribute('src') ?? '';
}

beforeEach(() => {
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: ACTIVE_ID }
    }));
    useFriendRosterStore.setState({
        friendsById: {
            [FRIEND_ID]: {
                id: FRIEND_ID,
                displayName: 'Active View',
                iconUrl: 'https://img.test/active.png'
            }
        } as unknown as FriendRosterById
    });
    useSecondaryFriendRosterStore.setState({
        rostersByOwner: {
            [OTHER_ID]: {
                rowsById: {
                    [FRIEND_ID]: {
                        userId: FRIEND_ID,
                        displayName: 'Second View',
                        avatarUrl: 'https://img.test/second-live.png',
                        presence: null
                    }
                },
                lastGeneration: 0,
                revision: 0
            }
        }
    });
    useMobileAccountScopeStore.getState().reset();
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts: [],
        order: [],
        identitiesById: {},
        rostersByOwner: {
            [OTHER_ID]: {
                rowsById: {
                    [FRIEND_ID]: {
                        userId: FRIEND_ID,
                        displayName: 'Second Stored',
                        avatarUrl: 'https://img.test/second-stored.png',
                        friendNumber: 0
                    }
                }
            }
        }
    });
});

afterEach(() => {
    cleanup();
});

describe('FeedRow friend resolution', () => {
    it('uses the active roster for rows without another owner', () => {
        const container = renderRow(row({}));
        expect(avatarSrc(container)).toBe('https://img.test/active.png');
        expect(screen.getByText('Active View')).toBeTruthy();
    });

    it('uses the active roster for the active account own rows', () => {
        const container = renderRow(row({ ownerUserId: ACTIVE_ID }));
        expect(avatarSrc(container)).toBe('https://img.test/active.png');
    });

    it('uses the row owner live roster for another account rows', () => {
        const container = renderRow(row({ ownerUserId: OTHER_ID }));
        expect(avatarSrc(container)).toBe('https://img.test/second-live.png');
        expect(screen.getByText('Second View')).toBeTruthy();
    });

    it('falls back to the row owner stored roster when there is no live row', () => {
        useSecondaryFriendRosterStore.setState({ rostersByOwner: {} });
        const container = renderRow(row({ ownerUserId: OTHER_ID }));
        expect(avatarSrc(container)).toBe('https://img.test/second-stored.png');
        expect(screen.getByText('Second Stored')).toBeTruthy();
    });
});
