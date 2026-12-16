// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/economy/useEconomyBalance', () => ({
    useEconomyBalance: () => ({ data: 2450, refetch: vi.fn() })
}));

vi.mock('@/repositories/selfProfileRepository', () => ({
    default: { getSelfProfileBioHistory: vi.fn().mockResolvedValue([]) }
}));

import { useAssistantChatStore } from '@/state/assistantChatStore';

import { EntityDialogTabs } from '../../EntityDialogScaffold';
import { UserDialogProfileBackgroundProvider } from './UserDialogInfoCard';
import {
    UserDialogActivitySummaryPanel,
    UserDialogBioPanel,
    UserDialogInfoTab,
    UserDialogNotePanel,
    UserDialogPresenceSection,
    UserDialogProfileInfoPanel
} from './UserDialogInfoTab';

afterEach(cleanup);

describe('UserDialogActivitySummaryPanel', () => {
    it('shows the relationship timeline without navigating on click', async () => {
        const onOpenInstanceHistory = vi.fn();
        const history = [
            {
                rowId: 3,
                type: 'Unfriend' as const,
                created_at: '2026-09-01T00:00:00Z'
            },
            {
                rowId: 2,
                type: 'Friend' as const,
                created_at: '2026-01-01T00:00:00Z'
            },
            {
                rowId: 1,
                type: 'Unfriend' as const,
                created_at: '2025-01-01T00:00:00Z'
            }
        ];
        render(
            <UserDialogActivitySummaryPanel
                friendedAt="2024-01-01T00:00:00Z"
                relationshipHistory={history}
                onOpenInstanceHistory={onOpenInstanceHistory}
                isCurrentUser={false}
                isOnline={false}
                lastSeen={undefined}
                offlineDurationMs={0}
                onlineDurationMs={0}
                profile={{ id: 'usr_test' }}
                userTimeSpent={0}
                userJoinCount={0}
            />
        );
        const trigger = screen.getByRole('button', {
            name: /dialog.user.info.unfriended/
        });
        expect(trigger.textContent).not.toContain('2024');
        fireEvent.click(trigger);
        const popup = await screen.findByRole('dialog', {
            name: 'dialog.user.info.relationship_history'
        });
        expect(
            within(popup)
                .getAllByRole('listitem')
                .map((row) => row.querySelector('time')?.dateTime)
        ).toEqual(history.map((row) => row.created_at));
        expect(popup.textContent).toContain('2026');
        expect(
            within(popup).getAllByText('view.friend_log.filters.Unfriend')
        ).toHaveLength(2);
        expect(
            within(popup).getByText('view.friend_log.filters.Friend')
        ).toBeTruthy();
        expect(onOpenInstanceHistory).not.toHaveBeenCalled();
    });

    it('opens a single relationship event only after clicking', async () => {
        const user = userEvent.setup();
        render(
            <UserDialogActivitySummaryPanel
                friendedAt={undefined}
                relationshipHistory={[
                    {
                        rowId: 1,
                        type: 'Friend',
                        created_at: '2026-09-01T00:00:00Z'
                    }
                ]}
                isCurrentUser={false}
                isOnline={false}
                lastSeen={undefined}
                offlineDurationMs={0}
                onlineDurationMs={0}
                profile={{ id: 'usr_test' }}
                userTimeSpent={0}
                userJoinCount={0}
            />
        );
        const trigger = screen.getByRole('button', {
            name: /dialog.user.info.friended/
        });
        await user.hover(trigger);
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 400));
        });
        expect(screen.queryByRole('dialog')).toBeNull();
        await user.click(trigger);
        const popup = await screen.findByRole('dialog', {
            name: 'dialog.user.info.relationship_history'
        });
        expect(within(popup).getAllByRole('listitem')).toHaveLength(1);
    });

    it('does not offer an empty relationship popup', () => {
        render(
            <UserDialogActivitySummaryPanel
                friendedAt={undefined}
                relationshipHistory={[]}
                isCurrentUser={false}
                isOnline={false}
                lastSeen={undefined}
                offlineDurationMs={0}
                onlineDurationMs={0}
                profile={{ id: 'usr_test' }}
                userTimeSpent={0}
                userJoinCount={0}
            />
        );
        expect(
            screen.queryByRole('button', { name: /dialog.user.info.friended/ })
        ).toBeNull();
        expect(screen.getByText('dialog.user.info.friended')).toBeTruthy();
    });

    it('opens instance history from join count but not time together', () => {
        const onOpenInstanceHistory = vi.fn();

        render(
            <UserDialogActivitySummaryPanel
                friendedAt={undefined}
                isCurrentUser={false}
                isOnline={false}
                lastSeen={undefined}
                offlineDurationMs={0}
                onlineDurationMs={0}
                onOpenInstanceHistory={onOpenInstanceHistory}
                profile={{ id: 'usr_test' }}
                userTimeSpent={3_600_000}
                userJoinCount={3}
            />
        );

        fireEvent.click(
            screen.getByRole('button', {
                name: /dialog\.user\.info\.join_count/
            })
        );
        expect(
            screen.queryByRole('button', {
                name: /dialog\.user\.info\.time_together/
            })
        ).toBeNull();
        expect(screen.getByText('dialog.user.info.time_together')).toBeTruthy();

        expect(onOpenInstanceHistory).toHaveBeenCalledOnce();
    });

    it('keeps encounter rows with placeholders when another user has no history', () => {
        render(
            <UserDialogActivitySummaryPanel
                friendedAt={undefined}
                isCurrentUser={false}
                isOnline={false}
                lastSeen={undefined}
                offlineDurationMs={0}
                onlineDurationMs={0}
                onOpenInstanceHistory={vi.fn()}
                profile={{ id: 'usr_test' }}
                userTimeSpent={0}
                userJoinCount={0}
            />
        );

        expect(
            screen
                .getAllByText(/^dialog\.user\.info\./)
                .map((element) => element.textContent)
        ).toEqual([
            'dialog.user.info.vrcx_info',
            'dialog.user.info.offline_for',
            'dialog.user.info.last_seen',
            'dialog.user.info.friended',
            'dialog.user.info.time_together',
            'dialog.user.info.join_count'
        ]);
        expect(screen.getAllByText('—')).toHaveLength(5);
    });

    it('labels the presence duration as time online while the user is online', () => {
        render(
            <UserDialogActivitySummaryPanel
                friendedAt={undefined}
                isCurrentUser={false}
                isOnline
                lastSeen={undefined}
                offlineDurationMs={0}
                onlineDurationMs={3_600_000}
                profile={{ id: 'usr_test' }}
                userTimeSpent={0}
                userJoinCount={0}
            />
        );

        expect(screen.getByText('dialog.user.info.online_for')).toBeTruthy();
        expect(screen.queryByText('dialog.user.info.offline_for')).toBeNull();
    });

    it('hides the friended date for the current user', () => {
        render(
            <UserDialogActivitySummaryPanel
                friendedAt="2026-08-12T00:00:00Z"
                isCurrentUser
                isOnline={false}
                lastSeen={undefined}
                offlineDurationMs={0}
                onlineDurationMs={0}
                profile={{ id: 'usr_self' }}
                userTimeSpent={3_600_000}
                userJoinCount={0}
            />
        );

        expect(screen.queryByText('dialog.user.info.friended')).toBeNull();
        expect(
            screen
                .getAllByText(/^dialog\.user\.info\./)
                .map((element) => element.textContent)
        ).toEqual([
            'dialog.user.info.vrcx_info',
            'dialog.user.info.offline_for',
            'dialog.user.info.play_time'
        ]);
    });

    it('does not offer an assistant entry on the profile page', () => {
        render(
            <UserDialogActivitySummaryPanel
                friendedAt={undefined}
                isCurrentUser={false}
                isOnline={false}
                lastSeen={undefined}
                offlineDurationMs={0}
                onlineDurationMs={0}
                profile={{ id: 'usr_test', displayName: 'Mika' }}
                userTimeSpent={0}
                userJoinCount={0}
            />
        );

        expect(
            screen.queryByRole('button', { name: 'assistant.title' })
        ).toBeNull();
        expect(useAssistantChatStore.getState().open).toBe(false);
    });
});

describe('UserDialogProfileInfoPanel', () => {
    it('opens Feed from last activity only for friends', () => {
        const onOpenFeed = vi.fn();
        const { rerender } = render(
            <UserDialogProfileInfoPanel
                isCurrentUser={false}
                isFriend={false}
                onOpenFeed={onOpenFeed}
                presenceActivityAt={'2026-08-12T00:00:00Z'}
                profile={{ id: 'usr_test' }}
                userUrl="https://vrchat.com/home/user/usr_test"
            />
        );

        expect(
            screen.queryByRole('button', {
                name: /dialog\.user\.info\.last_activity/
            })
        ).toBeNull();

        rerender(
            <UserDialogProfileInfoPanel
                isCurrentUser={false}
                isFriend
                onOpenFeed={onOpenFeed}
                presenceActivityAt={'2026-08-12T00:00:00Z'}
                profile={{ id: 'usr_test' }}
                userUrl="https://vrchat.com/home/user/usr_test"
            />
        );

        fireEvent.click(
            screen.getByRole('button', {
                name: /dialog\.user\.info\.last_activity/
            })
        );
        expect(onOpenFeed).toHaveBeenCalledOnce();
    });

    it('shows the last login and last activity times in a row tooltip', async () => {
        const user = userEvent.setup();
        render(
            <UserDialogProfileInfoPanel
                isCurrentUser={false}
                isFriend={false}
                presenceActivityAt={'2026-08-12T00:00:00Z'}
                profile={{
                    id: 'usr_test',
                    last_login: '2026-08-11T00:00:00Z'
                }}
                userUrl="https://vrchat.com/home/user/usr_test"
            />
        );

        await user.hover(screen.getByText('dialog.user.info.last_activity'));

        const tooltip = await waitFor(() => {
            const element = document.querySelector(
                '[data-slot="tooltip-content"]'
            );
            expect(element).not.toBeNull();
            return element as HTMLElement;
        });
        expect(tooltip.textContent).toContain('dialog.user.info.last_login');
        expect(tooltip.textContent).toContain('dialog.user.info.last_activity');
        expect(tooltip.textContent).toContain('2026');
    });

    it('keeps the player id and VRChat link rows with their actions', () => {
        const onCopyUserId = vi.fn();
        const onCopyUserUrl = vi.fn();
        const onOpenUserUrl = vi.fn();
        render(
            <UserDialogProfileInfoPanel
                isCurrentUser={false}
                isFriend={false}
                onCopyUserId={onCopyUserId}
                onCopyUserUrl={onCopyUserUrl}
                onOpenUserUrl={onOpenUserUrl}
                presenceActivityAt={undefined}
                profile={{ id: 'usr_test', allowAvatarCopying: true }}
                userUrl="https://vrchat.com/home/user/usr_test"
            />
        );

        expect(
            screen
                .getAllByText(/^dialog\.user\.info\./)
                .map((element) => element.textContent)
        ).toEqual([
            'dialog.user.info.header',
            'dialog.user.info.last_activity',
            'dialog.user.info.date_joined',
            'dialog.user.info.avatar_cloning',
            'dialog.user.info.avatar_cloning_allow',
            'dialog.user.info.id',
            'dialog.user.info.copy_id',
            'dialog.user.info.url'
        ]);

        fireEvent.click(
            screen.getByRole('button', { name: 'dialog.user.info.copy_id' })
        );
        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.open_link' })
        );
        fireEvent.click(
            screen.getByRole('button', { name: 'dialog.user.info.copy_url' })
        );
        expect(onCopyUserId).toHaveBeenCalledOnce();
        expect(onOpenUserUrl).toHaveBeenCalledOnce();
        expect(onCopyUserUrl).toHaveBeenCalledOnce();
    });

    it('shows the credits row only for the current user', () => {
        const { rerender } = render(
            <UserDialogProfileInfoPanel
                isCurrentUser={false}
                isFriend={false}
                presenceActivityAt={undefined}
                profile={{ id: 'usr_test' }}
                userUrl=""
            />
        );
        expect(screen.queryByText('dialog.user.info.vrc_credits')).toBeNull();

        rerender(
            <UserDialogProfileInfoPanel
                isCurrentUser
                isFriend={false}
                presenceActivityAt={undefined}
                profile={{ id: 'usr_self' }}
                userUrl=""
            />
        );
        expect(screen.getByText('dialog.user.info.vrc_credits')).toBeTruthy();
        expect(screen.getByText(`${(2450).toLocaleString()}V`)).toBeTruthy();
        expect(
            screen.queryByText('dialog.user.info.avatar_cloning')
        ).toBeNull();
    });
});

describe('UserDialogInfoTab layout', () => {
    function cardTitles(column: HTMLElement) {
        return [...column.querySelectorAll('[data-slot="card-title"]')].map(
            (title) => title.textContent
        );
    }

    function renderInfoTab(bioHistoryUserId?: string) {
        return render(
            <EntityDialogTabs
                value="info"
                onValueChange={vi.fn()}
                tabs={[{ value: 'info', label: 'Info' }]}
            >
                <UserDialogInfoTab
                    presenceSection={{
                        presence: {
                            presenceLocation: 'offline',
                            visiblePresenceLocation: ''
                        },
                        actions: {}
                    }}
                    notesSection={{
                        profile: { id: 'usr_test' },
                        hideUserNotes: false,
                        memo: '',
                        hideUserMemos: false
                    }}
                    bioSection={{ profile: { id: 'usr_test', bio: 'hello' } }}
                    bioHistorySection={
                        bioHistoryUserId
                            ? { userId: bioHistoryUserId }
                            : undefined
                    }
                    profileInfoSection={{
                        isCurrentUser: false,
                        isFriend: false,
                        profile: { id: 'usr_test' },
                        presenceActivityAt: undefined,
                        userUrl: ''
                    }}
                    activitySummarySection={{
                        friendedAt: undefined,
                        isCurrentUser: false,
                        isOnline: false,
                        lastSeen: undefined,
                        offlineDurationMs: 0,
                        onlineDurationMs: 0,
                        profile: { id: 'usr_test' },
                        userTimeSpent: 0,
                        userJoinCount: 0
                    }}
                    homeLocationSection={{
                        isCurrentUser: false,
                        visibleHomeLocationTarget: ''
                    }}
                />
            </EntityDialogTabs>
        );
    }

    it('keeps the current room card in the main column above the bio', () => {
        const { container } = renderInfoTab();

        const grid = container.querySelector('.grid');
        expect(grid).not.toBeNull();
        const [mainColumn, sideColumn] = [
            ...(grid as HTMLElement).children
        ] as HTMLElement[];
        expect(mainColumn).toBeTruthy();
        expect(sideColumn).toBeTruthy();

        // 主列：当前房间 → 个人简介 → 线上备注 / 本地备注。
        expect(cardTitles(mainColumn)).toEqual([
            'dialog.user.info.current_instance',
            'dialog.user.info.bio',
            'dialog.user.info.note',
            'dialog.user.info.memo'
        ]);
        expect(within(mainColumn).getByText('location.offline')).toBeTruthy();

        // 窄列从顶部开始：VRCX 信息 → 信息（不再被当前房间挤下去）。
        expect(cardTitles(sideColumn)).toEqual([
            'dialog.user.info.vrcx_info',
            'dialog.user.info.header'
        ]);
    });

    it('puts the bio history card directly below the bio', () => {
        const { container } = renderInfoTab('usr_self');

        const grid = container.querySelector('.grid');
        expect(grid).not.toBeNull();
        const [mainColumn] = [
            ...(grid as HTMLElement).children
        ] as HTMLElement[];

        // 主列：简介变更历史紧跟简介卡片，排在备注卡片之前。
        expect(cardTitles(mainColumn)).toEqual([
            'dialog.user.info.current_instance',
            'dialog.user.info.bio',
            'dialog.user.info.bio_history_title',
            'dialog.user.info.note',
            'dialog.user.info.memo'
        ]);
    });
});

describe('UserDialogPresenceSection', () => {
    it('keeps the current room card with an offline placeholder', () => {
        render(
            <UserDialogPresenceSection
                presence={{
                    presenceLocation: 'offline',
                    visiblePresenceLocation: ''
                }}
                actions={{}}
            />
        );

        expect(
            screen.getByText('dialog.user.info.current_instance')
        ).toBeTruthy();
        expect(screen.getByText('location.offline')).toBeTruthy();
    });

    it('keeps the current room card with a private placeholder', () => {
        render(
            <UserDialogPresenceSection
                presence={{
                    presenceLocation: 'private',
                    visiblePresenceLocation: ''
                }}
                actions={{}}
            />
        );

        expect(screen.getByText('location.private')).toBeTruthy();
    });
});

describe('UserDialogNotePanel', () => {
    it('keeps both note cards with dashes when nothing is set', () => {
        const onEditMemo = vi.fn();
        render(
            <UserDialogNotePanel
                profile={{ id: 'usr_test' }}
                hideUserNotes={false}
                hideUserMemos={false}
                memo=""
                onEditMemo={onEditMemo}
            />
        );

        expect(screen.getByText('dialog.user.info.note')).toBeTruthy();
        expect(screen.getByText('dialog.user.info.memo')).toBeTruthy();
        expect(screen.getAllByText('—')).toHaveLength(2);
        expect(
            screen.queryByText('dialog.user.info.note_placeholder')
        ).toBeNull();
        fireEvent.click(screen.getAllByRole('button')[1]);
        expect(onEditMemo).toHaveBeenCalledOnce();
    });

    it('hides the cards the appearance settings switched off', () => {
        render(
            <UserDialogNotePanel
                profile={{ id: 'usr_test', note: 'hello' }}
                hideUserNotes
                hideUserMemos={false}
                memo=""
                onEditMemo={vi.fn()}
            />
        );

        expect(screen.queryByText('dialog.user.info.note')).toBeNull();
        expect(screen.getByText('dialog.user.info.memo')).toBeTruthy();
    });
});

describe('UserDialogBioPanel', () => {
    it('keeps the bio panel even when the bio is empty', () => {
        const { rerender } = render(
            <UserDialogBioPanel profile={{ id: 'usr_test', bio: '  ' }} />
        );
        expect(screen.getByText('dialog.user.info.bio')).toBeTruthy();
        expect(screen.getByText('—')).toBeTruthy();

        rerender(
            <UserDialogBioPanel
                profile={{ id: 'usr_self', bio: '' }}
                onEditBio={vi.fn()}
            />
        );
        expect(screen.getByText('dialog.user.info.bio')).toBeTruthy();
    });

    it('offers bio editing only when an edit handler is provided', () => {
        const onEditBio = vi.fn();
        const { rerender } = render(
            <UserDialogBioPanel profile={{ id: 'usr_test', bio: 'hello' }} />
        );
        expect(
            screen.queryByRole('button', {
                name: 'dialog.user.actions.edit_profile'
            })
        ).toBeNull();

        rerender(
            <UserDialogBioPanel
                profile={{ id: 'usr_self', bio: 'hello' }}
                onEditBio={onEditBio}
            />
        );
        fireEvent.click(
            screen.getByRole('button', {
                name: 'dialog.user.actions.edit_profile'
            })
        );
        expect(onEditBio).toHaveBeenCalledOnce();
    });
});

describe('资料页背景下的卡片底色', () => {
    function renderSummaryCard() {
        return render(
            <UserDialogActivitySummaryPanel
                friendedAt={undefined}
                isCurrentUser={false}
                isOnline={false}
                lastSeen={undefined}
                offlineDurationMs={0}
                onlineDurationMs={0}
                profile={{ id: 'usr_test' }}
                userTimeSpent={0}
                userJoinCount={0}
            />
        );
    }

    function cardClassName(container: HTMLElement) {
        return (
            container.querySelector<HTMLElement>('[data-slot="card"]')
                ?.className || ''
        );
    }

    it('keeps the 40% card surface without a profile background', () => {
        const { container } = renderSummaryCard();
        const className = cardClassName(container);

        expect(className).toContain('bg-card/40');
        expect(className).not.toContain('bg-card/80');
    });

    it('uses the 80% card surface while a profile background is active', () => {
        const { container } = render(
            <UserDialogProfileBackgroundProvider active>
                <UserDialogActivitySummaryPanel
                    friendedAt={undefined}
                    isCurrentUser={false}
                    isOnline={false}
                    lastSeen={undefined}
                    offlineDurationMs={0}
                    onlineDurationMs={0}
                    profile={{ id: 'usr_test' }}
                    userTimeSpent={0}
                    userJoinCount={0}
                />
            </UserDialogProfileBackgroundProvider>
        );
        const className = cardClassName(container);

        expect(className).toContain('bg-card/80');
        expect(className).not.toContain('bg-card/40');
    });

    it('falls back to 40% when the provider reports no background', () => {
        const { container } = render(
            <UserDialogProfileBackgroundProvider active={false}>
                <UserDialogActivitySummaryPanel
                    friendedAt={undefined}
                    isCurrentUser={false}
                    isOnline={false}
                    lastSeen={undefined}
                    offlineDurationMs={0}
                    onlineDurationMs={0}
                    profile={{ id: 'usr_test' }}
                    userTimeSpent={0}
                    userJoinCount={0}
                />
            </UserDialogProfileBackgroundProvider>
        );

        expect(cardClassName(container)).toContain('bg-card/40');
    });
});
