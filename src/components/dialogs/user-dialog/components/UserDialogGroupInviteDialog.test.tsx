// @vitest-environment jsdom

// 「邀请用户进群组」对话框：对方已经是群成员时（VRChat 回 400 + 英文原话），
// 提示要走本地化文案，而不是把英文原话摆给用户看。

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    sendGroupInvite: vi.fn(),
    toastAdd: vi.fn()
}));

vi.mock('@/repositories/groupProfileRepository', () => ({
    default: { sendGroupInvite: mocks.sendGroupInvite }
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd, close: vi.fn() }
}));

vi.mock('@/services/entityMediaService', () => ({
    convertFileUrlToImageUrl: (url: string) => url
}));

vi.mock('@/components/accounts/accountBoundActionLock', () => ({
    useAccountBoundActionLock: () => ({ locked: false, lockHint: '' }),
    AccountBoundActionTooltip: ({ children }: { children: ReactNode }) =>
        children
}));

vi.mock('../useUserDialogGroupInviteGroups', () => ({
    useUserDialogGroupInviteGroups: () => ({
        groups: [
            {
                groupId: 'grp_a',
                name: 'Group A',
                shortCode: 'GA',
                iconUrl: ''
            }
        ],
        loading: false,
        permissionsDegraded: false,
        reload: vi.fn()
    })
}));

// 下拉框换成原生 <select>：这里只关心选完群之后发邀请的那一步。
vi.mock('@/ui/shadcn/combobox', () => ({
    Combobox: ({
        items,
        value,
        onValueChange,
        children
    }: {
        items: readonly string[];
        value: string | null;
        onValueChange: (value: string | null) => void;
        children: ReactNode;
    }) => (
        <div>
            <select
                data-testid="group-picker"
                value={value ?? ''}
                onChange={(event) => onValueChange(event.target.value || null)}
            >
                <option value="">--</option>
                {items.map((item) => (
                    <option key={item} value={item}>
                        {item}
                    </option>
                ))}
            </select>
            {children}
        </div>
    ),
    ComboboxInput: () => null,
    ComboboxContent: ({ children }: { children: ReactNode }) => (
        <div>{children}</div>
    ),
    ComboboxEmpty: () => null,
    ComboboxList: () => null,
    ComboboxItem: ({ children }: { children: ReactNode }) => (
        <div>{children}</div>
    )
}));

import { createRequestError } from '@/repositories/vrchatRequest';

import { UserDialogGroupInviteDialog } from './UserDialogGroupInviteDialog';

function inviteError(message: string, status = 400) {
    return createRequestError(message, status, 'groups/grp_a/invites');
}

async function inviteWith(error: unknown) {
    const user = userEvent.setup();
    mocks.sendGroupInvite.mockRejectedValue(error);
    render(
        <UserDialogGroupInviteDialog
            open
            endpoint="https://api.example.test"
            currentUserId="usr_self"
            targetUserId="usr_target"
            targetLabel="Zed Yang"
            onOpenChange={vi.fn()}
        />
    );

    await user.selectOptions(screen.getByTestId('group-picker'), 'grp_a');
    await user.click(
        screen.getByRole('button', { name: 'dialog.user.actions.invite' })
    );

    await waitFor(() => {
        expect(mocks.sendGroupInvite).toHaveBeenCalledWith({
            groupId: 'grp_a',
            userId: 'usr_target'
        });
    });
    await waitFor(() => {
        expect(mocks.toastAdd).toHaveBeenCalled();
    });
    return mocks.toastAdd.mock.calls.at(-1)?.[0];
}

beforeEach(() => {
    mocks.sendGroupInvite.mockReset();
    mocks.toastAdd.mockReset();
});

afterEach(cleanup);

describe('UserDialogGroupInviteDialog 邀请失败提示', () => {
    it.each([
        'Zed Yang is already a member of this group.',
        'Zed Yang is already a member of this group․',
        'User Zed Yang is already a member of this group.'
    ])('已经是群成员（%s）→ 本地化的普通提示', async (message) => {
        await expect(inviteWith(inviteError(message))).resolves.toMatchObject({
            type: 'info',
            title: 'dialog.user.toast.user_already_group_member'
        });
    });

    it('真的失败（403 权限不足）→ 仍然是发送失败的错误提示', async () => {
        await expect(
            inviteWith(inviteError('You do not have permission.', 403))
        ).resolves.toMatchObject({
            type: 'error',
            title: 'dialog.user.toast.failed_to_send_group_invite'
        });
    });
});
