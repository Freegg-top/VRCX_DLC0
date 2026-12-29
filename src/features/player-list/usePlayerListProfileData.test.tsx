// @vitest-environment jsdom

import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), knownUsers: {} }));

vi.mock('@/repositories/userProfileRepository', () => ({
    default: { getUserProfile: mocks.getUser }
}));
vi.mock('@/platform/tauri/bindings', () => ({
    commands: { appFriendProfileBioList: vi.fn(async () => []) }
}));
vi.mock('@/lib/useKnownUser', () => ({
    useKnownUserFacts: () => mocks.knownUsers
}));

import type { UserProfileRecord } from '@/domain/entities/user';
import {
    clearEntityQueryCache,
    entityQueryPolicies,
    queryKeys
} from '@/lib/entityQueryCache';
import { queryClient } from '@/lib/queryClient';

import { usePlayerListProfileData } from './usePlayerListProfileData';

function Wrapper({ children }: PropsWithChildren) {
    return (
        <QueryClientProvider client={queryClient}>
            {children}
        </QueryClientProvider>
    );
}

afterEach(async () => {
    cleanup();
    await clearEntityQueryCache();
    mocks.getUser.mockReset();
});

describe('usePlayerListProfileData', () => {
    it('reuses normalized query profiles across renders and follows cache updates', async () => {
        mocks.getUser.mockResolvedValue({
            id: 'usr_one',
            displayName: 'One',
            tags: ['system_trust_basic'],
            bioLinks: ['https://example.com']
        });
        const props = {
            currentUserId: 'usr_self',
            playerSourceRows: [{ userId: 'usr_one' }]
        };
        const view = renderHook((input) => usePlayerListProfileData(input), {
            initialProps: props,
            wrapper: Wrapper
        });
        await waitFor(() =>
            expect(view.result.current.profilesByUserId.usr_one).toBeDefined()
        );
        const key = queryKeys.user('usr_one');
        const cached = queryClient.getQueryData<UserProfileRecord>(key);
        expect(view.result.current.profilesByUserId.usr_one).toBe(cached);
        view.rerender({
            ...props,
            playerSourceRows: [...props.playerSourceRows]
        });
        expect(view.result.current.profilesByUserId.usr_one).toBe(cached);
        expect(mocks.getUser).toHaveBeenCalledTimes(1);
        act(() => {
            queryClient.setQueryData<UserProfileRecord>(key, (current) =>
                current ? { ...current, statusDescription: 'updated' } : current
            );
        });
        await waitFor(() =>
            expect(
                view.result.current.profilesByUserId.usr_one?.statusDescription
            ).toBe('updated')
        );
        expect(view.result.current.profilesByUserId.usr_one?.bioLinks).toBe(
            cached?.bioLinks
        );
        expect(view.result.current.profilesByUserId.usr_one?.tags).toBe(
            cached?.tags
        );
    });

    it('reuses cached room profiles across remounts within the shared profile stale window', async () => {
        mocks.getUser.mockResolvedValue({
            id: 'usr_room',
            displayName: 'Room'
        });
        const props = {
            currentUserId: 'usr_self',
            playerSourceRows: [{ userId: 'usr_room' }]
        };
        const first = renderHook((input) => usePlayerListProfileData(input), {
            initialProps: props,
            wrapper: Wrapper
        });
        await waitFor(() =>
            expect(first.result.current.profilesByUserId.usr_room).toBeDefined()
        );
        expect(mocks.getUser).toHaveBeenCalledTimes(1);
        first.unmount();

        const second = renderHook((input) => usePlayerListProfileData(input), {
            initialProps: props,
            wrapper: Wrapper
        });
        await waitFor(() =>
            expect(
                second.result.current.profilesByUserId.usr_room
            ).toBeDefined()
        );
        expect(mocks.getUser).toHaveBeenCalledTimes(1);

        const query = queryClient
            .getQueryCache()
            .find({ queryKey: queryKeys.user('usr_room') });
        // Query 实例上的 options 来自观察者选项（含 staleTime），类型上未声明该字段。
        const options = query?.options as
            | { gcTime?: number; staleTime?: number }
            | undefined;
        expect(options?.staleTime).toBe(
            entityQueryPolicies.userAvatarLookup.staleTime
        );
        expect(options?.gcTime).toBe(
            entityQueryPolicies.userAvatarLookup.gcTime
        );
        expect(entityQueryPolicies.userAvatarLookup.staleTime).toBeGreaterThan(
            0
        );
    });
});
