// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSessionStore } from '@/state/sessionStore';

import type {
    MobileImportAccountConflict,
    MobileImportApplyResult,
    MobileImportInspection
} from '../../bindings';

const mocks = vi.hoisted(() => ({
    inspect: vi.fn(),
    apply: vi.fn(),
    logout: vi.fn()
}));

vi.mock('../../bindings', () => ({
    commands: {
        appMobileImportInspect: () => mocks.inspect(),
        appMobileImportApply: (
            expectedSha256: string | null,
            overwrite: boolean
        ) => mocks.apply(expectedSha256, overwrite)
    }
}));

vi.mock('../../runtime/mobileAuthController', () => ({
    logoutMobile: () => mocks.logout()
}));

import { ImportSettingsSection } from './ImportSettingsSection';

const BASE_INSPECTION: MobileImportInspection = {
    fileName: 'VRCX_DLC0.sqlite3',
    sizeBytes: 1048576,
    schemaVersion: 12,
    appVersion: '1.2.3',
    accounts: [{ userId: 'usr_a', displayName: 'Alice' }],
    tableCount: 42,
    integrityOk: true,
    newerThanApp: false,
    encryptedFieldsPresent: false,
    stagedSha256: 'deadbeef',
    rejectedReason: null,
    notes: ['Export the desktop database after closing the desktop app.']
};

const CONFLICT: MobileImportAccountConflict = {
    userId: 'usr_a',
    displayName: 'Alice',
    localFriendCount: 3,
    importedFriendCount: 9
};

const APPLIED: MobileImportApplyResult = {
    ok: true,
    importedAccounts: [{ userId: 'usr_a', displayName: 'Alice' }],
    backupPath: '/data/import-backup/2026-12-13',
    notes: [
        'The imported database replaces the whole profile database; local history is not merged.'
    ],
    conflicts: [],
    requiresRestart: true
};

const DECLINED: MobileImportApplyResult = {
    ok: false,
    importedAccounts: [{ userId: 'usr_a', displayName: 'Alice' }],
    backupPath: null,
    notes: [
        'Accounts from the imported database already exist on this device.'
    ],
    conflicts: [CONFLICT],
    requiresRestart: false
};

function button(name: string | RegExp): HTMLElement {
    return screen.getByRole('button', { name });
}

async function pickDatabase(): Promise<void> {
    await userEvent.click(button('mobileimport.inspect_action'));
}

async function waitForInspection(): Promise<void> {
    await waitFor(() => expect(mocks.inspect).toHaveBeenCalledTimes(1));
}

beforeEach(() => {
    mocks.inspect.mockReset();
    mocks.apply.mockReset();
    mocks.logout.mockReset().mockResolvedValue(undefined);
    useSessionStore.setState({ isLoggedIn: false });
});

afterEach(() => {
    useSessionStore.setState({ isLoggedIn: false });
    cleanup();
});

describe('ImportSettingsSection', () => {
    it('shows the rejection reason and keeps the import disabled', async () => {
        mocks.inspect.mockResolvedValue({
            ...BASE_INSPECTION,
            integrityOk: false,
            rejectedReason:
                'The database failed its integrity check: database disk image is malformed'
        });
        render(<ImportSettingsSection />);

        await pickDatabase();
        await waitForInspection();

        await waitFor(() =>
            expect(screen.getByText('mobileimport.rejected')).toBeTruthy()
        );
        // 拒绝原因直接可见。
        expect(
            screen.getByText(
                'The database failed its integrity check: database disk image is malformed'
            )
        ).toBeTruthy();
        expect(screen.queryByText('mobileimport.newer_than_app')).toBeNull();
        expect(
            (button('mobileimport.apply_action') as HTMLButtonElement).disabled
        ).toBe(true);

        await userEvent.click(button('mobileimport.apply_action'));
        expect(mocks.apply).not.toHaveBeenCalled();
    });

    it('says explicitly that a newer database cannot be imported', async () => {
        mocks.inspect.mockResolvedValue({
            ...BASE_INSPECTION,
            newerThanApp: true,
            rejectedReason:
                'The database was written by a newer build than this app (schema 99 / app 9.9.9); update the app first.'
        });
        render(<ImportSettingsSection />);

        await pickDatabase();
        await waitForInspection();

        await waitFor(() =>
            expect(screen.getByText('mobileimport.newer_than_app')).toBeTruthy()
        );
        expect(
            (button('mobileimport.apply_action') as HTMLButtonElement).disabled
        ).toBe(true);
    });

    it('reports a cancelled file picker without touching the database', async () => {
        mocks.inspect.mockResolvedValue(null);
        render(<ImportSettingsSection />);

        await pickDatabase();
        await waitForInspection();

        await waitFor(() =>
            expect(
                screen.getByText('mobileimport.inspect_cancelled')
            ).toBeTruthy()
        );
        expect(
            (button('mobileimport.apply_action') as HTMLButtonElement).disabled
        ).toBe(true);
        expect(mocks.apply).not.toHaveBeenCalled();
    });

    it('keeps a failed inspection behind a localized message with details', async () => {
        mocks.inspect.mockRejectedValue(
            new Error('Tauri command failed: only available on Android')
        );
        render(<ImportSettingsSection />);

        await pickDatabase();

        await waitFor(() =>
            expect(screen.getByText('mobileimport.inspect_failed')).toBeTruthy()
        );
        await userEvent.click(button(/mobileimport.inspect_failed/));
        expect(
            screen.getByText('Tauri command failed: only available on Android')
        ).toBeTruthy();
    });

    it('lists the inspected database and imports it with the staged digest', async () => {
        mocks.inspect.mockResolvedValue({
            ...BASE_INSPECTION,
            encryptedFieldsPresent: true
        });
        mocks.apply.mockResolvedValue(APPLIED);
        render(<ImportSettingsSection />);

        await pickDatabase();
        await waitForInspection();

        await waitFor(() =>
            expect(screen.getByText('VRCX_DLC0.sqlite3')).toBeTruthy()
        );
        expect(screen.getByText('1.0 MB')).toBeTruthy();
        expect(screen.getByText('Alice（usr_a）')).toBeTruthy();
        // 桌面按机器码加密的登录字段在手机上解不开。
        expect(screen.getByText('mobileimport.encrypted_fields')).toBeTruthy();
        expect(
            screen.getByText(
                'Export the desktop database after closing the desktop app.'
            )
        ).toBeTruthy();

        await userEvent.click(button('mobileimport.apply_action'));
        await waitFor(() =>
            expect(mocks.apply).toHaveBeenCalledWith('deadbeef', false)
        );
    });

    it('refuses to import while signed in and offers sign-out', async () => {
        mocks.inspect.mockResolvedValue(BASE_INSPECTION);
        mocks.logout.mockImplementation(async () => {
            useSessionStore.setState({ isLoggedIn: false });
        });
        useSessionStore.setState({ isLoggedIn: true });
        render(<ImportSettingsSection />);

        await pickDatabase();
        await waitForInspection();

        await waitFor(() =>
            expect(
                screen.getByText('mobileimport.logout_required')
            ).toBeTruthy()
        );
        expect(
            (button('mobileimport.apply_action') as HTMLButtonElement).disabled
        ).toBe(true);
        expect(mocks.apply).not.toHaveBeenCalled();

        await userEvent.click(button('mobileimport.logout_action'));
        await waitFor(() => expect(mocks.logout).toHaveBeenCalledTimes(1));
        await waitFor(() =>
            expect(
                (button('mobileimport.apply_action') as HTMLButtonElement)
                    .disabled
            ).toBe(false)
        );
    });

    it('lists account conflicts and needs an explicit overwrite', async () => {
        mocks.inspect.mockResolvedValue(BASE_INSPECTION);
        mocks.apply
            .mockResolvedValueOnce(DECLINED)
            .mockResolvedValueOnce(APPLIED);
        render(<ImportSettingsSection />);

        await pickDatabase();
        await waitForInspection();
        await userEvent.click(button('mobileimport.apply_action'));

        await waitFor(() =>
            expect(
                screen.getByText('mobileimport.conflicts_title')
            ).toBeTruthy()
        );
        expect(screen.getByText('mobileimport.conflict_row')).toBeTruthy();
        expect(
            screen.getByText('mobileimport.conflicts_nothing_changed')
        ).toBeTruthy();
        // 第一次调用不带覆盖确认，后端没有动任何文件。
        expect(mocks.apply).toHaveBeenCalledTimes(1);
        expect(mocks.apply).toHaveBeenLastCalledWith('deadbeef', false);
        expect(screen.queryByText('mobileimport.success_title')).toBeNull();
        expect(screen.queryByText('mobileimport.restart_required')).toBeNull();

        await userEvent.click(button('mobileimport.overwrite_action'));

        await waitFor(() =>
            expect(mocks.apply).toHaveBeenLastCalledWith('deadbeef', true)
        );
        await waitFor(() =>
            expect(screen.getByText('mobileimport.success_title')).toBeTruthy()
        );
    });

    it('asks for a restart after a successful import and stops offering another one', async () => {
        mocks.inspect.mockResolvedValue(BASE_INSPECTION);
        mocks.apply.mockResolvedValue(APPLIED);
        render(<ImportSettingsSection />);

        await pickDatabase();
        await waitForInspection();
        await userEvent.click(button('mobileimport.apply_action'));

        await waitFor(() =>
            expect(screen.getByText('mobileimport.success_title')).toBeTruthy()
        );
        expect(screen.getByText('mobileimport.restart_required')).toBeTruthy();
        expect(screen.getByText('mobileimport.backup_path')).toBeTruthy();
        expect(
            screen.getByText(
                'The imported database replaces the whole profile database; local history is not merged.'
            )
        ).toBeTruthy();
        expect(mocks.apply).toHaveBeenCalledTimes(1);
        expect(
            (button('mobileimport.apply_action') as HTMLButtonElement).disabled
        ).toBe(true);
        expect(
            (button('mobileimport.inspect_action') as HTMLButtonElement)
                .disabled
        ).toBe(true);
    });

    it('never reports success when the apply command fails', async () => {
        mocks.inspect.mockResolvedValue(BASE_INSPECTION);
        mocks.apply.mockRejectedValue(
            new Error('Tauri command failed: the staged copy no longer matches')
        );
        render(<ImportSettingsSection />);

        await pickDatabase();
        await waitForInspection();
        await userEvent.click(button('mobileimport.apply_action'));

        await waitFor(() =>
            expect(screen.getByText('mobileimport.apply_failed')).toBeTruthy()
        );
        expect(screen.queryByText('mobileimport.success_title')).toBeNull();
        expect(screen.queryByText('mobileimport.restart_required')).toBeNull();
        await userEvent.click(button(/mobileimport.apply_failed/));
        expect(
            screen.getByText(
                'Tauri command failed: the staged copy no longer matches'
            )
        ).toBeTruthy();
    });

    it('treats an unapplied result without conflicts as a failure', async () => {
        mocks.inspect.mockResolvedValue(BASE_INSPECTION);
        mocks.apply.mockResolvedValue({
            ...DECLINED,
            conflicts: [],
            notes: ['Nothing was changed.']
        });
        render(<ImportSettingsSection />);

        await pickDatabase();
        await waitForInspection();
        await userEvent.click(button('mobileimport.apply_action'));

        await waitFor(() =>
            expect(screen.getByText('mobileimport.apply_failed')).toBeTruthy()
        );
        expect(screen.queryByText('mobileimport.success_title')).toBeNull();
        expect(screen.queryByText('mobileimport.conflicts_title')).toBeNull();
    });
});
