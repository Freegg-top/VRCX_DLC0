// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    within
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    GroupMemberRow,
    GroupProfileRecord
} from '@/domain/entities/group';

const observerCallbacks: IntersectionObserverCallback[] = [];

class IntersectionObserverStub {
    constructor(callback: IntersectionObserverCallback) {
        observerCallbacks.push(callback);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
        return [];
    }
}

vi.mock('@/components/UserListItem', () => ({
    UserListItem: ({
        displayName,
        subline
    }: {
        displayName: unknown;
        subline?: ReactNode;
    }) => (
        <div
            data-testid="member-tile"
            data-display-name={
                typeof displayName === 'string' ? displayName : ''
            }
        >
            {displayName}
            {subline}
        </div>
    )
}));

vi.mock('@/services/dialogService', () => ({
    openUserDialog: vi.fn()
}));

import { GroupMembersPanel } from './GroupMembersPanel';
import type { GroupDialogMembersModel } from './useGroupDialogMembers';

const group = {
    id: 'grp_1',
    name: 'Club',
    ownerId: 'usr_owner',
    roles: [
        {
            id: 'grol_owner',
            name: 'Group Owner',
            order: 0,
            isManagementRole: true
        },
        { id: 'grol_admin', name: 'Admin', order: 1, isManagementRole: true },
        { id: 'grol_mod', name: 'Moderator', order: 2, isManagementRole: true }
    ]
} as unknown as GroupProfileRecord;

function memberRow(
    userId: string,
    roles: { roleIds?: unknown; mRoleIds?: unknown } = {}
) {
    return {
        id: `gmem_${userId}`,
        userId,
        user: { id: userId, displayName: userId },
        roleIds: roles.roleIds ?? [],
        mRoleIds: roles.mRoleIds ?? [],
        visibility: 'visible',
        isRepresenting: false
    } as unknown as GroupMemberRow;
}

function memberRows(count: number, prefix = 'usr_member') {
    return Array.from({ length: count }, (_, index) =>
        memberRow(`${prefix}_${index}`)
    );
}

function membersModel(
    rows: GroupMemberRow[],
    overrides: Partial<GroupDialogMembersModel> = {}
): GroupDialogMembersModel {
    return {
        rows,
        staffRows: [],
        status: 'ready',
        error: '',
        loadedCount: rows.length,
        totalCount: rows.length,
        hasMore: false,
        isLoadingMore: false,
        query: '',
        isSearching: false,
        searchStatus: '',
        ...overrides
    };
}

function renderPanel({
    isOwner,
    members
}: {
    isOwner: boolean;
    members: GroupDialogMembersModel;
}) {
    const onLoadMore = vi.fn();
    render(
        <GroupMembersPanel
            active
            group={group}
            isOwner={isOwner}
            members={members}
            onExport={vi.fn()}
            onLoadMore={onLoadMore}
            onQueryChange={vi.fn()}
            onRefresh={vi.fn()}
        />
    );
    return { onLoadMore };
}

function headerButton(title: string) {
    const button = screen.getByText(title).closest('button');
    if (!button) {
        throw new Error(`Missing section header: ${title}`);
    }
    return button;
}

function intersectLoadMore() {
    act(() => {
        for (const callback of observerCallbacks) {
            callback(
                [{ isIntersecting: true } as IntersectionObserverEntry],
                {} as IntersectionObserver
            );
        }
    });
}

describe('GroupMembersPanel', () => {
    beforeEach(() => {
        observerCallbacks.length = 0;
        vi.stubGlobal('IntersectionObserver', IntersectionObserverStub);
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('expands the base bucket and keeps auto-loading for non-owners', () => {
        const rows = memberRows(100);
        const { onLoadMore } = renderPanel({
            isOwner: false,
            members: membersModel(rows, { totalCount: 500, hasMore: true })
        });

        expect(
            headerButton('dialog.group.role_name.everyone').getAttribute(
                'aria-expanded'
            )
        ).toBe('true');
        expect(screen.getByText('500')).toBeTruthy();
        expect(screen.getAllByTestId('member-tile')).toHaveLength(100);
        expect(
            screen.getByText('usr_member_0').getAttribute('data-display-name')
        ).toBe('usr_member_0');

        expect(observerCallbacks).toHaveLength(1);
        intersectLoadMore();
        expect(onLoadMore).toHaveBeenCalledTimes(1);
    });

    it('collapses a large base bucket for the owner and stops auto-loading', () => {
        const { onLoadMore } = renderPanel({
            isOwner: true,
            members: membersModel(memberRows(100), {
                totalCount: 500,
                hasMore: true
            })
        });

        expect(
            headerButton('dialog.group.role_name.everyone').getAttribute(
                'aria-expanded'
            )
        ).toBe('false');
        expect(screen.getByText('500')).toBeTruthy();
        expect(screen.queryAllByTestId('member-tile')).toHaveLength(0);
        expect(observerCallbacks).toHaveLength(0);

        intersectLoadMore();
        expect(onLoadMore).not.toHaveBeenCalled();
    });

    it('expands a small base bucket for the owner', () => {
        renderPanel({
            isOwner: true,
            members: membersModel(memberRows(50))
        });

        expect(
            headerButton('dialog.group.role_name.everyone').getAttribute(
                'aria-expanded'
            )
        ).toBe('true');
        expect(screen.getAllByTestId('member-tile')).toHaveLength(50);
    });

    it('lets the owner open a collapsed base bucket by hand', () => {
        renderPanel({
            isOwner: true,
            members: membersModel(memberRows(100), {
                totalCount: 500,
                hasMore: true
            })
        });

        fireEvent.click(headerButton('dialog.group.role_name.everyone'));

        expect(screen.getAllByTestId('member-tile')).toHaveLength(100);
    });

    it('lets a non-owner collapse the expanded base bucket by hand', () => {
        renderPanel({
            isOwner: false,
            members: membersModel(memberRows(100), {
                totalCount: 500,
                hasMore: true
            })
        });

        fireEvent.click(headerButton('dialog.group.role_name.everyone'));

        expect(
            headerButton('dialog.group.role_name.everyone').getAttribute(
                'aria-expanded'
            )
        ).toBe('false');
        expect(screen.queryAllByTestId('member-tile')).toHaveLength(0);
    });

    it('buckets a member by mRoleIds and shows the extra role chip', () => {
        renderPanel({
            isOwner: false,
            members: membersModel([
                memberRow('usr_staff', {
                    roleIds: null,
                    mRoleIds: ['grol_mod', 'grol_admin']
                }),
                memberRow('usr_plain')
            ])
        });

        // `roleIds` 不可见时靠 `mRoleIds` 落进管理角色分组。
        const adminSection = screen.getByText('Admin').closest('section');
        const baseSection = screen
            .getByText('dialog.group.role_name.everyone')
            .closest('section');
        expect(adminSection).toBeTruthy();
        expect(baseSection).toBeTruthy();

        const adminTiles = within(adminSection as HTMLElement).getAllByTestId(
            'member-tile'
        );
        expect(
            adminTiles.map((tile) => tile.getAttribute('data-display-name'))
        ).toEqual(['usr_staff']);
        // 分组自身的管理角色不再重复成标签，另一条管理角色要显示出来。
        expect(adminTiles[0].textContent).toContain('Moderator');
        expect(adminTiles[0].textContent).not.toContain('Admin');

        const baseTiles = within(baseSection as HTMLElement).getAllByTestId(
            'member-tile'
        );
        expect(
            baseTiles.map((tile) => tile.getAttribute('data-display-name'))
        ).toEqual(['usr_plain']);
    });

    it('buckets staff rows by the role ids the staff fetch tagged', () => {
        // 真实列表行不带角色 id：管理角色成员来自按角色过滤的 staff 行，由 hook 打上标签。
        renderPanel({
            isOwner: true,
            members: membersModel([memberRow('usr_plain')], {
                staffRows: [
                    memberRow('usr_owner', { roleIds: ['grol_owner'] }),
                    memberRow('usr_admin', { roleIds: ['grol_admin'] }),
                    memberRow('usr_both', {
                        roleIds: ['grol_admin', 'grol_mod']
                    })
                ]
            })
        });

        const ownerSection = screen
            .getByText('dialog.group.role_name.group_owner')
            .closest('section');
        const adminSection = screen.getByText('Admin').closest('section');
        const baseSection = screen
            .getByText('dialog.group.role_name.everyone')
            .closest('section');
        expect(ownerSection).toBeTruthy();
        expect(adminSection).toBeTruthy();
        expect(baseSection).toBeTruthy();
        // 只有真的按角色过滤到人的分组才会出现：Moderator 分组里没人，就不该有第三个管理分组。
        expect(
            (adminSection as HTMLElement).parentElement?.querySelectorAll(
                'section'
            )
        ).toHaveLength(3);

        const tileNames = (section: Element | null) =>
            within(section as HTMLElement)
                .getAllByTestId('member-tile')
                .map((tile) => tile.getAttribute('data-display-name'));

        expect(tileNames(ownerSection)).toEqual(['usr_owner']);
        expect(tileNames(adminSection)).toEqual(['usr_admin', 'usr_both']);
        expect(tileNames(baseSection)).toEqual(['usr_plain']);

        // Admin + Moderator 落进靠前的 Admin 分组，另一条管理角色显示成标签。
        const bothTile = within(adminSection as HTMLElement)
            .getAllByTestId('member-tile')
            .find(
                (tile) => tile.getAttribute('data-display-name') === 'usr_both'
            );
        expect(bothTile?.textContent).toContain('Moderator');
    });
});
