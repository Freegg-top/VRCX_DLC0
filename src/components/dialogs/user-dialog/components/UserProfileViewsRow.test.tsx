// @vitest-environment jsdom

import {
    cleanup,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appUserProfileViewRecord: vi.fn(),
    appUserProfileViewGet: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({ commands: commandMocks }));

// 时间统一走假实现：断言里能直接看到用的是记录的哪个字段。
vi.mock('@/lib/dateTime', () => ({
    formatDateTime: (value: unknown) => `abs(${String(value)})`,
    formatRelativeTime: (value: unknown) => `rel(${String(value)})`
}));

// 其余键名原样返回；带插值的三个键按真实文案的口径拼出来。
vi.mock('react-i18next', async (importOriginal) => {
    const actual = await importOriginal<typeof import('react-i18next')>();
    const t = (
        key: string,
        options?: {
            count?: number;
            time?: string;
            first?: string;
            last?: string;
        }
    ) => {
        switch (key) {
            case 'dialog.user.info.profile_views_count':
                return `${options?.count} views`;
            case 'dialog.user.info.profile_views_last':
                return `last ${options?.time}`;
            case 'dialog.user.info.profile_views_title':
                return `first ${options?.first} / last ${options?.last}`;
            default:
                return key;
        }
    };
    const i18n = {
        language: 'en',
        resolvedLanguage: 'en',
        changeLanguage: () => Promise.resolve()
    };
    return {
        ...actual,
        useTranslation: () => ({ t, i18n, ready: true })
    };
});

import { useUserProfileViewStore } from '../userProfileViewState';
import { useUserProfileViewRecord } from '../useUserProfileViewRecord';
import { UserProfileViewsRow } from './UserProfileViewsRow';

function createRecord(overrides: Record<string, unknown> = {}) {
    return {
        userId: 'usr_target',
        viewCount: 1,
        firstViewedAt: '2026-12-01T10:00:00Z',
        lastViewedAt: '2026-12-19T10:00:00Z',
        ...overrides
    };
}

/** 资料页的最小替身：挂载即记一次浏览，下面渲染那一行。 */
function ProfileViewsProbe({
    userId,
    currentUserId
}: {
    userId: string;
    currentUserId: string;
}) {
    useUserProfileViewRecord(userId, currentUserId);
    return (
        <UserProfileViewsRow
            isCurrentUser={userId.trim() === currentUserId.trim()}
            userId={userId}
        />
    );
}

function renderRow(record: unknown, userId = 'usr_target') {
    useUserProfileViewStore.getState().set({
        userId,
        record: record as never
    });
    return render(
        <UserProfileViewsRow isCurrentUser={false} userId={userId} />
    );
}

beforeEach(() => {
    commandMocks.appUserProfileViewRecord
        .mockReset()
        .mockResolvedValue(createRecord());
    commandMocks.appUserProfileViewGet.mockReset().mockResolvedValue(null);
    useUserProfileViewStore.getState().reset();
});

afterEach(cleanup);

describe('UserProfileViewsRow', () => {
    it('counts the open and shows the first view', async () => {
        render(
            <ProfileViewsProbe userId="usr_target" currentUserId="usr_self" />
        );

        const row = await screen.findByTestId('user-profile-views');
        expect(commandMocks.appUserProfileViewRecord).toHaveBeenCalledTimes(1);
        expect(commandMocks.appUserProfileViewRecord).toHaveBeenCalledWith(
            'usr_target'
        );
        expect(
            within(row).getByText('dialog.user.info.profile_views')
        ).toBeTruthy();
        expect(
            within(row).getByText('dialog.user.info.profile_views_count_one')
        ).toBeTruthy();
        expect(
            within(row).getByText('dialog.user.info.profile_views_first')
        ).toBeTruthy();
        expect(within(row).queryByText(/^last /)).toBeNull();
    });

    it('shows the view count and the time of the previous visit on repeat visits', async () => {
        commandMocks.appUserProfileViewGet.mockResolvedValue(
            createRecord({
                viewCount: 2,
                lastViewedAt: '2026-12-10T09:00:00Z'
            })
        );
        commandMocks.appUserProfileViewRecord.mockResolvedValue(
            createRecord({ viewCount: 3 })
        );

        render(
            <ProfileViewsProbe userId="usr_target" currentUserId="usr_self" />
        );

        const row = await screen.findByTestId('user-profile-views');
        // 先读旧记录、再记这一次
        expect(commandMocks.appUserProfileViewGet).toHaveBeenCalledWith(
            'usr_target'
        );
        expect(within(row).getByText('3 views')).toBeTruthy();
        expect(
            within(row).getByText('last rel(2026-12-10T09:00:00Z)')
        ).toBeTruthy();
        expect(
            within(row).queryByText('dialog.user.info.profile_views_first')
        ).toBeNull();
        expect(
            within(row).queryByText('dialog.user.info.profile_views_count_one')
        ).toBeNull();
    });

    it('falls back to the new record time when the old record cannot be read', async () => {
        commandMocks.appUserProfileViewGet.mockRejectedValue(
            new Error('unreadable')
        );
        commandMocks.appUserProfileViewRecord.mockResolvedValue(
            createRecord({ viewCount: 2 })
        );

        render(
            <ProfileViewsProbe userId="usr_target" currentUserId="usr_self" />
        );

        const row = await screen.findByTestId('user-profile-views');
        expect(within(row).getByText('2 views')).toBeTruthy();
        expect(
            within(row).getByText('last rel(2026-12-19T10:00:00Z)')
        ).toBeTruthy();
    });

    it('leaves the row out until a record arrives', () => {
        render(
            <UserProfileViewsRow isCurrentUser={false} userId="usr_target" />
        );

        expect(screen.queryByTestId('user-profile-views')).toBeNull();
    });

    it('does not count or show the own profile', () => {
        render(
            <ProfileViewsProbe userId="usr_self" currentUserId="usr_self" />
        );

        expect(commandMocks.appUserProfileViewRecord).not.toHaveBeenCalled();
        expect(screen.queryByTestId('user-profile-views')).toBeNull();
    });

    it('keeps the row out when recording fails', async () => {
        const debugSpy = vi
            .spyOn(console, 'debug')
            .mockImplementation(() => undefined);
        commandMocks.appUserProfileViewRecord.mockRejectedValue(
            new Error('boom')
        );

        render(
            <ProfileViewsProbe userId="usr_target" currentUserId="usr_self" />
        );

        await waitFor(() => expect(debugSpy).toHaveBeenCalled());
        expect(screen.queryByTestId('user-profile-views')).toBeNull();
        debugSpy.mockRestore();
    });

    it('leaves the row out for unusable counts', () => {
        for (const viewCount of [Number.NaN, -2, 0]) {
            const { unmount } = renderRow(createRecord({ viewCount }));

            expect(screen.queryByTestId('user-profile-views')).toBeNull();
            unmount();
        }
    });

    it('ignores a record that belongs to another player', () => {
        useUserProfileViewStore.getState().set({
            userId: 'usr_other',
            record: createRecord({ userId: 'usr_other', viewCount: 5 }) as never
        });
        render(
            <UserProfileViewsRow isCurrentUser={false} userId="usr_target" />
        );

        expect(screen.queryByTestId('user-profile-views')).toBeNull();
    });

    it('shows the exact first and last times in the row tooltip', async () => {
        const user = userEvent.setup();
        renderRow(createRecord({ viewCount: 2 }));

        await user.hover(screen.getByText('dialog.user.info.profile_views'));

        const tooltip = await waitFor(() => {
            const element = document.querySelector(
                '[data-slot="tooltip-content"]'
            );
            expect(element).not.toBeNull();
            return element as HTMLElement;
        });
        expect(tooltip.textContent).toContain(
            'first abs(2026-12-01T10:00:00Z) / last abs(2026-12-19T10:00:00Z)'
        );
    });

    it('records once even when the account id arrives late', async () => {
        const { rerender } = render(
            <ProfileViewsProbe userId="usr_target" currentUserId="" />
        );
        expect(commandMocks.appUserProfileViewRecord).not.toHaveBeenCalled();

        rerender(
            <ProfileViewsProbe userId="usr_target" currentUserId="usr_self" />
        );
        await screen.findByTestId('user-profile-views');

        // 登录账号再变一次（切账号 / 刷新会话）也不能重复计数。
        rerender(
            <ProfileViewsProbe userId="usr_target" currentUserId="usr_second" />
        );
        expect(commandMocks.appUserProfileViewRecord).toHaveBeenCalledTimes(1);
    });

    it('clears the record when the profile closes', async () => {
        const { unmount } = render(
            <ProfileViewsProbe userId="usr_target" currentUserId="usr_self" />
        );
        await screen.findByTestId('user-profile-views');

        unmount();

        expect(useUserProfileViewStore.getState().current).toBeNull();
    });
});
