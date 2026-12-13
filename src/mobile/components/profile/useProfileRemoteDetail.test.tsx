// @vitest-environment jsdom

import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useMobileFriendDetailStore } from '../../state/mobileFriendDetailStore';
import {
    resetProfileRemoteDetailInFlight,
    useProfileRemoteDetail
} from './useProfileRemoteDetail';

const userGet = vi.fn();
const bioList = vi.fn();
const loadMobileFriendDetail = vi.fn();

vi.mock('../../bindings', () => ({
    commands: {
        appVrchatUserGet: (...args: unknown[]) => userGet(...args),
        appFriendProfileBioList: (...args: unknown[]) => bioList(...args)
    }
}));

vi.mock('../../runtime/mobileFriendDetailController', () => ({
    loadMobileFriendDetail: (...args: unknown[]) =>
        loadMobileFriendDetail(...args)
}));

vi.mock('@/repositories/userProfileRepository', () => ({
    default: {
        normalize: (json: unknown) => json
    }
}));

beforeEach(() => {
    userGet.mockReset().mockResolvedValue({
        status: 200,
        data: JSON.stringify({ id: 'usr_friend', displayName: 'Friend' })
    });
    bioList
        .mockReset()
        .mockResolvedValue([
            { userId: 'usr_friend', bio: '本地简介', bioLinks: [] }
        ]);
    loadMobileFriendDetail.mockReset();
    useMobileFriendDetailStore.getState().reset();
    resetProfileRemoteDetailInFlight();
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('useProfileRemoteDetail', () => {
    it('fetches the remote profile with the row owner identity', async () => {
        const { result } = renderHook(() =>
            useProfileRemoteDetail({
                userId: 'usr_friend',
                ownerUserId: 'usr_other',
                actingUserId: 'usr_other',
                isFriend: true
            })
        );

        await waitFor(() => expect(userGet).toHaveBeenCalledTimes(1));
        expect(userGet).toHaveBeenCalledWith({
            userId: 'usr_friend',
            force: false,
            dialog: true,
            isFriend: true,
            actingUserId: 'usr_other'
        });
        // 主会话路径（控制器）不参与：不给当前会话账号多打一次。
        expect(loadMobileFriendDetail).not.toHaveBeenCalled();
        // 本地简介表按 owner 读。
        expect(bioList).toHaveBeenCalledWith('usr_other');

        await waitFor(() => expect(result.current.profileStatus).toBe('ready'));
        expect(result.current.profile).toEqual({
            id: 'usr_friend',
            displayName: 'Friend'
        });
        expect(result.current.bio?.bio).toBe('本地简介');
    });

    it('keeps the session path untouched when there is no acting identity', async () => {
        renderHook(() =>
            useProfileRemoteDetail({
                userId: 'usr_friend',
                ownerUserId: 'usr_self',
                actingUserId: null,
                isFriend: true
            })
        );

        await waitFor(() =>
            expect(loadMobileFriendDetail).toHaveBeenCalledWith(
                'usr_friend',
                'usr_self',
                { isFriend: true }
            )
        );
        expect(userGet).not.toHaveBeenCalled();
        expect(bioList).not.toHaveBeenCalled();
    });

    it('loads nothing while disabled', async () => {
        renderHook(() =>
            useProfileRemoteDetail({
                userId: 'usr_friend',
                ownerUserId: '',
                actingUserId: null,
                isFriend: true,
                enabled: false
            })
        );

        await Promise.resolve();
        expect(loadMobileFriendDetail).not.toHaveBeenCalled();
        expect(userGet).not.toHaveBeenCalled();
    });

    it('reports a failed acting fetch on the page entry only', async () => {
        userGet.mockRejectedValue(new Error('VRChat request failed'));
        const { result } = renderHook(() =>
            useProfileRemoteDetail({
                userId: 'usr_friend',
                ownerUserId: 'usr_other',
                actingUserId: 'usr_other',
                isFriend: true
            })
        );

        await waitFor(() => expect(result.current.profileStatus).toBe('error'));
        expect(result.current.profile).toBeNull();
    });

    it('does not refetch within the freshness window', async () => {
        const { rerender } = renderHook(
            ({ actingUserId }: { actingUserId: string }) =>
                useProfileRemoteDetail({
                    userId: 'usr_friend',
                    ownerUserId: 'usr_other',
                    actingUserId,
                    isFriend: true
                }),
            { initialProps: { actingUserId: 'usr_other' } }
        );

        await waitFor(() => expect(userGet).toHaveBeenCalledTimes(1));
        rerender({ actingUserId: 'usr_other' });
        await waitFor(() =>
            expect(
                useMobileFriendDetailStore.getState().entriesById.usr_friend
                    ?.profileStatus
            ).toBe('ready')
        );
        expect(userGet).toHaveBeenCalledTimes(1);
    });
});
