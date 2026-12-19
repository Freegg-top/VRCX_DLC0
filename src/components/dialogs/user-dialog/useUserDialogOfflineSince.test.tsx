// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useFeedLiveStore } from '@/state/feedLiveStore';
import type { FeedLiveEntryPayload } from '@/state/feedLiveTypes';

const mocks = vi.hoisted(() => ({
    queryFeedLatest: vi.fn()
}));

vi.mock('@/repositories/feedRepository', () => ({
    default: { queryFeedLatest: mocks.queryFeedLatest }
}));
vi.mock('@/state/ownerDataScope', () => ({
    useOwnerDataScope: () => ['usr_owner']
}));

import {
    latestUserDialogPresenceTransition,
    useUserDialogOfflineSince
} from './useUserDialogOfflineSince';

const PERSISTED_OFFLINE = '2026-12-19T17:30:00Z';

function input() {
    return {
        currentUserId: 'usr_owner',
        enabled: true,
        endpoint: 'https://api.example.test',
        userId: 'usr_target'
    };
}

function presenceEntry(
    type: 'Online' | 'Offline',
    created_at: string,
    userId = 'usr_target'
): FeedLiveEntryPayload {
    return {
        type,
        created_at,
        userId,
        displayName: '',
        location: type === 'Offline' ? 'offline' : 'private',
        worldName: '',
        groupName: '',
        ownerUserId: 'usr_owner',
        ...(type === 'Offline' ? { time: 0 } : {})
    } as FeedLiveEntryPayload;
}

afterEach(cleanup);

describe('useUserDialogOfflineSince', () => {
    beforeEach(() => {
        useFeedLiveStore.getState().resetFeedLive();
        mocks.queryFeedLatest.mockReset();
        mocks.queryFeedLatest.mockResolvedValue({
            rows: [
                {
                    type: 'Offline',
                    userId: 'usr_target',
                    created_at: PERSISTED_OFFLINE
                }
            ],
            maxSequence: 0
        });
    });

    it('loads only the latest persisted presence transition in the selected owner scope', async () => {
        const { result } = renderHook(() => useUserDialogOfflineSince(input()));

        await waitFor(() => expect(result.current).toBe(PERSISTED_OFFLINE));
        expect(mocks.queryFeedLatest).toHaveBeenCalledWith({
            userId: 'usr_owner',
            filters: ['Online', 'Offline'],
            scopedUserIds: ['usr_target'],
            maxRows: 1,
            ownerUserIds: ['usr_owner']
        });
    });

    it('refreshes for live transitions and ignores another owner account', async () => {
        const { result } = renderHook(() => useUserDialogOfflineSince(input()));
        await waitFor(() => expect(result.current).toBe(PERSISTED_OFFLINE));

        act(() => {
            useFeedLiveStore.getState().pushEntries(
                [
                    {
                        sequence: 1,
                        entry: presenceEntry('Offline', '2026-12-19T17:45:00Z')
                    }
                ],
                { ownerUserId: 'usr_owner' }
            );
        });
        expect(result.current).toBe('2026-12-19T17:45:00Z');

        act(() => {
            useFeedLiveStore.getState().pushEntries(
                [
                    {
                        sequence: 2,
                        entry: presenceEntry('Online', '2026-12-19T17:50:00Z')
                    }
                ],
                { ownerUserId: 'usr_owner' }
            );
        });
        expect(result.current).toBe('');

        act(() => {
            useFeedLiveStore.getState().pushEntries(
                [
                    {
                        sequence: 1,
                        entry: {
                            ...presenceEntry('Offline', '2026-12-19T18:00:00Z'),
                            ownerUserId: 'usr_other'
                        }
                    }
                ],
                { ownerUserId: 'usr_other' }
            );
        });
        expect(result.current).toBe('');
    });

    it('does not use an older Offline event after a newer Online event', () => {
        expect(
            latestUserDialogPresenceTransition(
                [
                    {
                        type: 'Offline',
                        userId: 'usr_target',
                        created_at: PERSISTED_OFFLINE
                    },
                    {
                        type: 'Online',
                        userId: 'usr_target',
                        created_at: '2026-12-19T17:40:00Z'
                    }
                ],
                'usr_target'
            )
        ).toEqual({
            type: 'Online',
            createdAt: '2026-12-19T17:40:00Z',
            timestampMs: Date.parse('2026-12-19T17:40:00Z')
        });
    });
});
