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

import { FriendNumberLegacyRestoreField } from './FriendNumberLegacyRestoreField';

const KEY = 'view.settings.social.friend_number_legacy_restore';
const AUTH = {
    endpoint: 'https://api.example.test',
    websocket: 'wss://ws.example.test'
};

const PREVIEW = {
    available: true,
    reason: null,
    legacyDbPath: 'C:\\Users\\HHH\\AppData\\Roaming\\VRCX\\VRCX.sqlite3',
    matched: 40,
    toChange: 12,
    unchanged: 28,
    targetOnly: 3,
    legacyOnly: 2,
    invalidSource: 1,
    conflicts: 4,
    currentMax: 43,
    legacyMax: 47,
    historyMax: 50,
    counter: 48
};

function previewCommand(): Mock {
    // bindings 里还没有这个命令（未重生成），经局部别名取 mock。
    return (commands as unknown as Record<string, Mock>)
        .appFriendNumbersLegacyRestorePreview;
}

function applyCommand(): Mock {
    return (commands as unknown as Record<string, Mock>)
        .appFriendNumbersLegacyRestoreApply;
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
    return render(<FriendNumberLegacyRestoreField />);
}

function checkButton() {
    return screen.getByRole('button', {
        name: new RegExp(`${KEY}\\.(check_button|checking)`)
    });
}

function restoreButton() {
    return screen.getByRole('button', {
        name: new RegExp(`${KEY}\\.(restore_button|restoring)`)
    });
}

function confirmDialog() {
    return useModalStore.getState().alertDialog;
}

function statusTexts() {
    return screen
        .queryAllByRole('status')
        .flatMap((node) => Array.from(node.querySelectorAll('span')))
        .map((node) => node.textContent);
}

async function openConfirmation() {
    await userEvent.click(restoreButton());
    expect(confirmDialog().open).toBe(true);
}

async function confirmRestore() {
    await act(async () => {
        useModalStore.getState().handleOk();
    });
}

async function cancelRestore() {
    await act(async () => {
        useModalStore.getState().handleCancel();
    });
}

describe('friend number legacy restore setting', () => {
    let consoleWarn: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        vi.resetAllMocks();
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

    it('renders the entry with restore locked until a check ran', () => {
        seedOwnerScopeAccounts(['usr_self']);

        renderField();

        expect(screen.getByText(`${KEY}.label`)).toBeTruthy();
        expect(screen.getByText(`${KEY}.description`)).toBeTruthy();
        expect(
            screen.getByText(`${KEY}.target_account:account=usr_self`)
        ).toBeTruthy();
        expect(checkButton().hasAttribute('disabled')).toBe(false);
        expect(restoreButton().hasAttribute('disabled')).toBe(true);
    });

    it('is disabled and asks for a focused account in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        renderField();

        expect(screen.getByText(`${KEY}.focus_account_hint`)).toBeTruthy();
        expect(checkButton().hasAttribute('disabled')).toBe(true);
        expect(restoreButton().hasAttribute('disabled')).toBe(true);

        await userEvent.click(checkButton());

        expect(previewCommand()).not.toHaveBeenCalled();
        expect(applyCommand()).not.toHaveBeenCalled();
        expect(screen.queryByRole('status')).toBeNull();
    });

    it('checks the focused account and lists what can be restored', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        previewCommand().mockResolvedValue(PREVIEW);

        renderField();

        expect(
            screen.getByText(`${KEY}.target_account:account=usr_other`)
        ).toBeTruthy();

        await userEvent.click(checkButton());

        await waitFor(() =>
            expect(previewCommand()).toHaveBeenCalledWith('usr_other')
        );
        expect(previewCommand()).toHaveBeenCalledTimes(1);
        expect(applyCommand()).not.toHaveBeenCalled();
        expect(statusTexts()).toEqual([
            `${KEY}.preview_to_change:value=12`,
            `${KEY}.preview_unchanged:value=28`,
            `${KEY}.preview_target_only:value=3`,
            `${KEY}.preview_legacy_only:value=2`,
            `${KEY}.preview_conflicts:value=4`
        ]);
        expect(restoreButton().hasAttribute('disabled')).toBe(false);
    });

    it('shows the backend reason and keeps restore locked when the legacy data is unavailable', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        previewCommand().mockResolvedValue({
            ...PREVIEW,
            available: false,
            reason: 'legacy database is locked'
        });

        renderField();

        await userEvent.click(checkButton());

        await waitFor(() =>
            expect(
                screen.getByText(
                    `${KEY}.preview_unavailable:reason=legacy database is locked`
                )
            ).toBeTruthy()
        );
        expect(restoreButton().hasAttribute('disabled')).toBe(true);
        expect(applyCommand()).not.toHaveBeenCalled();
    });

    it('confirms and restores the focused account, then shows the result', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        previewCommand().mockResolvedValue(PREVIEW);
        applyCommand().mockResolvedValue({
            total: 43,
            changed: 12,
            keptTargetOnly: 3,
            reassigned: 4,
            backupPath: 'C:\\backup\\VRCX_DLC0.sqlite3.bak'
        });

        renderField();

        await userEvent.click(checkButton());
        await waitFor(() =>
            expect(restoreButton().hasAttribute('disabled')).toBe(false)
        );

        await openConfirmation();

        expect(confirmDialog().mode).toBe('confirm');
        expect(confirmDialog().title).toBe(`${KEY}.confirm_title`);
        expect(confirmDialog().description).toBe(
            `${KEY}.confirm_description:account=usr_other`
        );
        expect(confirmDialog().confirmText).toBe(`${KEY}.restore_button`);
        expect(applyCommand()).not.toHaveBeenCalled();

        await confirmRestore();

        await waitFor(() =>
            expect(applyCommand()).toHaveBeenCalledWith('usr_other')
        );
        expect(applyCommand()).toHaveBeenCalledTimes(1);
        expect(statusTexts()).toEqual([
            `${KEY}.success:total=43,changed=12,keptTargetOnly=3,reassigned=4`,
            `${KEY}.backup_path:path=C:\\backup\\VRCX_DLC0.sqlite3.bak`
        ]);
        // 检查结果已经过期（序号变了），恢复成功后不再显示。
        expect(
            screen.queryByText(`${KEY}.preview_to_change:value=12`)
        ).toBeNull();
        // 恢复成功后要重新检查才能再次恢复。
        expect(restoreButton().hasAttribute('disabled')).toBe(true);
        expect(checkButton().hasAttribute('disabled')).toBe(false);
    });

    it('refreshes the friend roster after a successful restore', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        previewCommand().mockResolvedValue(PREVIEW);
        applyCommand().mockResolvedValue({
            total: 43,
            changed: 12,
            keptTargetOnly: 3,
            reassigned: 4,
            backupPath: null
        });

        renderField();

        await userEvent.click(checkButton());
        await waitFor(() =>
            expect(restoreButton().hasAttribute('disabled')).toBe(false)
        );
        await openConfirmation();
        await confirmRestore();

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
        expect(screen.queryByText(`${KEY}.backup_path:path=null`)).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('only hints instead of refreshing another account when the restored account is not the active session', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        previewCommand().mockResolvedValue(PREVIEW);
        applyCommand().mockResolvedValue({
            total: 8,
            changed: 5,
            keptTargetOnly: 0,
            reassigned: 0,
            backupPath: null
        });

        renderField();

        await userEvent.click(checkButton());
        await waitFor(() =>
            expect(restoreButton().hasAttribute('disabled')).toBe(false)
        );
        await openConfirmation();
        await confirmRestore();

        await waitFor(() =>
            expect(screen.getByText(`${KEY}.refresh_hint`)).toBeTruthy()
        );
        expect(applyCommand()).toHaveBeenCalledWith('usr_other');
        expect(mocks.bootstrap).not.toHaveBeenCalled();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('does not restore anything when the confirmation is cancelled', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        previewCommand().mockResolvedValue(PREVIEW);

        renderField();

        await userEvent.click(checkButton());
        await waitFor(() =>
            expect(restoreButton().hasAttribute('disabled')).toBe(false)
        );
        await openConfirmation();
        await cancelRestore();

        expect(applyCommand()).not.toHaveBeenCalled();
        expect(mocks.bootstrap).not.toHaveBeenCalled();
        expect(
            screen.getByText(`${KEY}.preview_to_change:value=12`)
        ).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('keeps the check result and shows an error when the restore fails', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        previewCommand().mockResolvedValue(PREVIEW);
        applyCommand().mockRejectedValue(new Error('boom'));

        renderField();

        await userEvent.click(checkButton());
        await waitFor(() =>
            expect(restoreButton().hasAttribute('disabled')).toBe(false)
        );
        await openConfirmation();
        await confirmRestore();

        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toBe(
                `${KEY}.failed:error=boom`
            )
        );
        expect(
            screen.getByText(`${KEY}.preview_to_change:value=12`)
        ).toBeTruthy();
        expect(mocks.bootstrap).not.toHaveBeenCalled();
        expect(restoreButton().hasAttribute('disabled')).toBe(false);
    });

    it('shows an error when the check fails', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        previewCommand().mockRejectedValue(new Error('boom'));

        renderField();

        await userEvent.click(checkButton());

        await waitFor(() =>
            expect(screen.getByRole('alert').textContent).toBe(
                `${KEY}.check_failed:error=boom`
            )
        );
        expect(screen.queryByRole('status')).toBeNull();
        expect(restoreButton().hasAttribute('disabled')).toBe(true);
    });

    it('disables both buttons and shows progress while checking', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        let finishCheck: (value: unknown) => void = () => {};
        previewCommand().mockReturnValue(
            new Promise((resolve) => {
                finishCheck = resolve;
            })
        );

        renderField();

        await userEvent.click(checkButton());

        await waitFor(() =>
            expect(checkButton().hasAttribute('disabled')).toBe(true)
        );
        expect(restoreButton().hasAttribute('disabled')).toBe(true);
        expect(
            screen.getByRole('button', {
                name: new RegExp(`${KEY}\\.checking`)
            })
        ).toBeTruthy();

        await act(async () => {
            finishCheck(PREVIEW);
        });

        expect(checkButton().hasAttribute('disabled')).toBe(false);
        expect(restoreButton().hasAttribute('disabled')).toBe(false);
    });

    it('hides a previous account result after the focus changes', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        previewCommand().mockResolvedValue(PREVIEW);

        renderField();

        await userEvent.click(checkButton());
        await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());

        act(() => {
            focusOwnerScopeAccount('usr_self');
        });

        expect(screen.queryByRole('status')).toBeNull();
        expect(restoreButton().hasAttribute('disabled')).toBe(true);
        expect(
            screen.getByText(`${KEY}.target_account:account=usr_self`)
        ).toBeTruthy();
    });
});
