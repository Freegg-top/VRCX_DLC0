// @vitest-environment jsdom

import {
    act,
    cleanup,
    render,
    screen,
    waitFor,
    type RenderResult
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Mock } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    bootstrap: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', async () => ({
    ...(await import('@/test/mockCommands')).mockBindingsModule()
}));

vi.mock('@/services/friendBootstrapService', () => ({
    bootstrapFriendRoster: mocks.bootstrap
}));

// 默认 setup 的 t 会丢掉插值参数，这里保留下来以便断言账号名 / 结果数字。
vi.mock('react-i18next', async (importOriginal) => {
    const actual = await importOriginal<typeof import('react-i18next')>();
    return {
        ...actual,
        useTranslation: () => ({
            t: (key: string, options?: Record<string, unknown>) =>
                options
                    ? `${key}:${Object.entries(options)
                          .map(([name, value]) => `${name}=${String(value)}`)
                          .join(',')}`
                    : key,
            i18n: { language: 'en', changeLanguage: () => Promise.resolve() }
        })
    };
});

import { commands } from '@/platform/tauri/bindings';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { FriendNumberRepairField } from './FriendNumberRepairField';

const KEY = 'view.settings.social.friend_number_repair';
const AUTH = {
    endpoint: 'https://api.example.test',
    websocket: 'wss://ws.example.test'
};

function repairCommand(): Mock {
    // bindings 里还没有这个命令（未重生成），经局部别名取 mock。
    return (commands as unknown as Record<string, unknown>)
        .appFriendNumbersRepair as Mock;
}

function setCurrentUser(userId: string | null) {
    useRuntimeStore.setState((state) => ({
        auth: {
            ...state.auth,
            currentUserId: userId,
            currentUserDisplayName: userId ? 'Me' : '',
            currentUserEndpoint: userId ? AUTH.endpoint : '',
            currentUserWebsocket: userId ? AUTH.websocket : '',
            currentUserSnapshot: userId ? { id: userId } : null
        }
    }));
}

function renderField(): RenderResult {
    return render(<FriendNumberRepairField />);
}

function entryButton() {
    return screen.getByRole('button', {
        name: new RegExp(`${KEY}\\.(button|running)`)
    });
}

function confirmDialog() {
    return useModalStore.getState().alertDialog;
}

function refreshHint() {
    return screen.queryByText(`${KEY}.refresh_hint`);
}

async function openConfirmation() {
    await userEvent.click(entryButton());
    expect(confirmDialog().open).toBe(true);
}

async function confirmRepair() {
    await act(async () => {
        useModalStore.getState().handleOk();
    });
}

async function cancelRepair() {
    await act(async () => {
        useModalStore.getState().handleCancel();
    });
}

describe('friend number repair setting', () => {
    let consoleWarn: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.bootstrap.mockResolvedValue({
            userId: 'usr_self',
            count: 3,
            detail: '',
            stale: false
        });
        consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        setCurrentUser('usr_self');
    });

    afterEach(() => {
        cleanup();
        consoleWarn.mockRestore();
        useModalStore.getState().resetModalState();
        resetOwnerScopeStores();
        useRuntimeStore.getState().resetRuntimeState();
    });

    it('renders the entry for the current account in single-account mode', () => {
        seedOwnerScopeAccounts(['usr_self']);

        renderField();

        expect(screen.getByText(`${KEY}.label`)).toBeTruthy();
        expect(screen.getByText(`${KEY}.description`)).toBeTruthy();
        expect(
            screen.getByText(`${KEY}.target_account:account=usr_self`)
        ).toBeTruthy();
        expect(entryButton().hasAttribute('disabled')).toBe(false);
    });

    it('is disabled and asks for a focused account in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        renderField();

        expect(screen.getByText(`${KEY}.focus_account_hint`)).toBeTruthy();
        expect(
            screen.queryByText(new RegExp(`${KEY}\\.target_account`))
        ).toBeNull();
        expect(entryButton().hasAttribute('disabled')).toBe(true);

        await userEvent.click(entryButton());

        expect(confirmDialog().open).toBe(false);
        expect(repairCommand()).not.toHaveBeenCalled();
        expect(mocks.bootstrap).not.toHaveBeenCalled();
    });

    it('confirms and repairs the focused account, then shows the result', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        repairCommand().mockResolvedValue({
            total: 120,
            renumbered: 37,
            changed: 21,
            appended: 2,
            orderedCount: 118
        });

        renderField();

        expect(
            screen.getByText(`${KEY}.target_account:account=usr_other`)
        ).toBeTruthy();

        await openConfirmation();

        expect(confirmDialog().mode).toBe('confirm');
        expect(confirmDialog().title).toBe(`${KEY}.confirm_title`);
        expect(confirmDialog().description).toBe(
            `${KEY}.confirm_description:account=usr_other`
        );
        expect(confirmDialog().confirmText).toBe(`${KEY}.button`);
        expect(repairCommand()).not.toHaveBeenCalled();

        await confirmRepair();

        await waitFor(() =>
            expect(repairCommand()).toHaveBeenCalledWith('usr_other')
        );
        expect(repairCommand()).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('status').textContent).toBe(
            `${KEY}.success:total=120,changed=21`
        );
        expect(entryButton().hasAttribute('disabled')).toBe(false);
    });

    it('refreshes the friend roster after a successful repair', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        repairCommand().mockResolvedValue({
            total: 12,
            renumbered: 4,
            changed: 3,
            appended: 0,
            orderedCount: 12
        });

        renderField();

        await openConfirmation();
        await confirmRepair();

        await waitFor(() =>
            expect(mocks.bootstrap).toHaveBeenCalledWith({
                userId: 'usr_self',
                endpoint: AUTH.endpoint,
                websocket: AUTH.websocket,
                currentUserSnapshot: { id: 'usr_self' },
                preserveLoadedState: true
            })
        );
        expect(mocks.bootstrap).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('status').textContent).toBe(
            `${KEY}.success:total=12,changed=3`
        );
        expect(refreshHint()).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('keeps the success and adds a hint when the roster refresh fails', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        repairCommand().mockResolvedValue({
            total: 12,
            renumbered: 4,
            changed: 3,
            appended: 0,
            orderedCount: 12
        });
        mocks.bootstrap.mockRejectedValue(new Error('vrchat unreachable'));

        renderField();

        await openConfirmation();
        await confirmRepair();

        await waitFor(() => expect(refreshHint()).toBeTruthy());
        expect(mocks.bootstrap).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('status').textContent).toBe(
            `${KEY}.success:total=12,changed=3`
        );
        expect(screen.queryByRole('alert')).toBeNull();
        expect(entryButton().hasAttribute('disabled')).toBe(false);
        expect(consoleWarn).toHaveBeenCalled();
    });

    it('adds a hint when the roster refresh comes back stale', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        repairCommand().mockResolvedValue({
            total: 12,
            renumbered: 4,
            changed: 3,
            appended: 0,
            orderedCount: 12
        });
        mocks.bootstrap.mockResolvedValue({
            userId: 'usr_self',
            count: 0,
            detail: 'Superseded friend roster baseline.',
            stale: true
        });

        renderField();

        await openConfirmation();
        await confirmRepair();

        await waitFor(() => expect(refreshHint()).toBeTruthy());
        expect(screen.getByRole('status').textContent).toBe(
            `${KEY}.success:total=12,changed=3`
        );
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('only hints instead of refreshing another account when the repaired account is not the active session', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        repairCommand().mockResolvedValue({
            total: 8,
            renumbered: 8,
            changed: 5,
            appended: 0,
            orderedCount: 8
        });

        renderField();

        await openConfirmation();
        await confirmRepair();

        await waitFor(() => expect(refreshHint()).toBeTruthy());
        expect(repairCommand()).toHaveBeenCalledWith('usr_other');
        expect(mocks.bootstrap).not.toHaveBeenCalled();
        expect(screen.getByRole('status').textContent).toBe(
            `${KEY}.success:total=8,changed=5`
        );
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('does not repair anything when the confirmation is cancelled', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        renderField();

        await openConfirmation();
        await cancelRepair();

        expect(repairCommand()).not.toHaveBeenCalled();
        expect(mocks.bootstrap).not.toHaveBeenCalled();
        expect(screen.queryByRole('status')).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('disables the button and shows progress while running', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        let finishRepair: (value: unknown) => void = () => {};
        repairCommand().mockReturnValue(
            new Promise((resolve) => {
                finishRepair = resolve;
            })
        );

        renderField();

        await openConfirmation();
        await confirmRepair();

        await waitFor(() =>
            expect(entryButton().hasAttribute('disabled')).toBe(true)
        );
        expect(
            screen.getByRole('button', { name: new RegExp(`${KEY}\\.running`) })
        ).toBeTruthy();
        expect(mocks.bootstrap).not.toHaveBeenCalled();

        await act(async () => {
            finishRepair({
                total: 3,
                renumbered: 3,
                changed: 0,
                appended: 0,
                orderedCount: 3
            });
        });

        expect(screen.getByRole('status').textContent).toBe(
            `${KEY}.success:total=3,changed=0`
        );
        expect(entryButton().hasAttribute('disabled')).toBe(false);
        await waitFor(() => expect(mocks.bootstrap).toHaveBeenCalledTimes(1));
        expect(refreshHint()).toBeNull();
    });

    it('shows an error when the command fails', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        repairCommand().mockRejectedValue(new Error('boom'));

        renderField();

        await openConfirmation();
        await confirmRepair();

        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toBe(
                `${KEY}.failed:error=boom`
            )
        );
        expect(screen.queryByRole('status')).toBeNull();
        expect(refreshHint()).toBeNull();
        expect(mocks.bootstrap).not.toHaveBeenCalled();
        expect(entryButton().hasAttribute('disabled')).toBe(false);
    });

    it('hides a previous account result after the focus changes', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        repairCommand().mockResolvedValue({
            total: 8,
            renumbered: 8,
            changed: 5,
            appended: 0,
            orderedCount: 8
        });

        renderField();

        await openConfirmation();
        await confirmRepair();
        await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
        await waitFor(() => expect(refreshHint()).toBeTruthy());

        act(() => {
            focusOwnerScopeAccount('usr_self');
        });

        expect(screen.queryByRole('status')).toBeNull();
        expect(refreshHint()).toBeNull();
        expect(
            screen.getByText(`${KEY}.target_account:account=usr_self`)
        ).toBeTruthy();
    });
});
