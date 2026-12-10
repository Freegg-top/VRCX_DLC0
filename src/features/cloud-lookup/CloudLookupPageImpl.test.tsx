// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    appWebExecuteExternal: vi.fn(),
    saveLicense: vi.fn(),
    setString: vi.fn(),
    getString: vi.fn(),
    probeLicense: vi.fn(),
    toastAdd: vi.fn(),
    runtimeState: {
        auth: {
            currentUserId: 'usr_self',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        }
    }
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appWebExecuteExternal: mocks.appWebExecuteExternal
    }
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: mocks.getString,
        setString: mocks.setString
    }
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: <T,>(selector: (state: typeof mocks.runtimeState) => T) =>
        selector(mocks.runtimeState)
}));

vi.mock('@/lib/useKnownUser', () => ({
    useKnownUserFact: () => null
}));

vi.mock('@/lib/useKnownUserOptions', () => ({
    useKnownUserOptions: () => []
}));

vi.mock('@/services/entityMediaService', () => ({
    userImage: () => ''
}));

vi.mock('@/services/dialogService', () => ({
    openUserDialog: vi.fn()
}));

vi.mock('@/services/toastService', () => ({
    toast: {
        add: mocks.toastAdd
    }
}));

vi.mock('@/state/modalStore', () => ({
    useModalStore: <T,>(selector: (state: { confirm: unknown }) => T) =>
        selector({
            confirm: vi.fn().mockResolvedValue({ ok: true, reason: 'ok' })
        })
}));

vi.mock('@/components/Location', () => ({
    Location: ({ location }: { location?: string | null }) => (
        <span data-testid="location">{location ?? ''}</span>
    )
}));

vi.mock('@/services/dlcxApiService', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('@/services/dlcxApiService')>();
    return {
        ...actual,
        probeLicense: mocks.probeLicense
    };
});

import {
    resetDLCXSettingsStoreForTests,
    useDLCXSettingsStore
} from '@/state/dlcxSettingsStore';

import { CloudLookupPageImpl } from './CloudLookupPageImpl';

function renderPage() {
    return render(<CloudLookupPageImpl />);
}

function configureStore(
    state: Partial<{
        licenseKey: string;
        licenseStatus: 'unknown' | 'ok' | 'invalid' | 'expired' | 'offline';
        cloudLookupTargets: string[];
    }>
) {
    useDLCXSettingsStore.setState({ status: 'ready', ...state });
}

describe('CloudLookupPageImpl', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getString.mockImplementation(
            (_key: string, defaultValue: unknown = '') =>
                Promise.resolve(String(defaultValue ?? ''))
        );
        mocks.setString.mockResolvedValue(null);
        mocks.probeLicense.mockResolvedValue('ok');
        resetDLCXSettingsStoreForTests();
    });

    afterEach(() => {
        cleanup();
    });

    it('shows the license gate instead of cloud data when no license is configured', async () => {
        configureStore({ licenseKey: '', licenseStatus: 'invalid' });

        renderPage();
        await screen.findByTestId('cloud-lookup-license');

        expect(
            screen.getByTestId('cloud-lookup-license-key-input')
        ).toBeDefined();
        expect(
            screen.queryByTestId('cloud-lookup-target-usr_alice')
        ).toBeNull();
    });

    it('saves the inline license configuration and probes the license', async () => {
        configureStore({ licenseKey: '', licenseStatus: 'invalid' });
        const user = userEvent.setup();

        renderPage();
        await user.type(
            screen.getByTestId('cloud-lookup-license-key-input'),
            'dlcx-test-key'
        );
        await user.click(screen.getByTestId('cloud-lookup-save-license'));

        await vi.waitFor(() => {
            expect(mocks.setString).toHaveBeenCalledWith(
                'VRCX_oversee_licenseKey',
                'dlcx-test-key'
            );
        });
        expect(mocks.setString).toHaveBeenCalledWith(
            'VRCX_oversee_apiBase',
            'https://api.freegg.top'
        );
        expect(mocks.probeLicense).toHaveBeenCalled();
        // 探测通过后 license 可用: 引导卡消失, 空目标态出现
        expect(
            await screen.findByTestId('cloud-lookup-targets-empty')
        ).toBeDefined();
        expect(screen.queryByTestId('cloud-lookup-license')).toBeNull();
    });

    it('renders the empty state when the license is configured but no targets exist', async () => {
        configureStore({ licenseKey: 'key', licenseStatus: 'ok' });

        renderPage();
        expect(screen.queryByTestId('cloud-lookup-license')).toBeNull();
        expect(
            await screen.findByTestId('cloud-lookup-targets-empty')
        ).toBeDefined();
    });

    it('adds a target by user id from the input and renders its card', async () => {
        configureStore({ licenseKey: 'key', licenseStatus: 'ok' });
        const user = userEvent.setup();

        renderPage();
        await user.type(
            screen.getByTestId('cloud-lookup-player-input'),
            'usr_target1'
        );
        await user.click(screen.getByTestId('cloud-lookup-add-target'));

        expect(
            await screen.findByTestId('cloud-lookup-target-usr_target1')
        ).toBeDefined();
        expect(mocks.setString).toHaveBeenCalledWith(
            'VRCX_oversee_cloudLookupTargets',
            '["usr_target1"]'
        );
        expect(mocks.toastAdd).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'success' })
        );
    });

    it('renders existing targets as cards with data sections', async () => {
        configureStore({
            licenseKey: 'key',
            licenseStatus: 'ok',
            cloudLookupTargets: ['usr_target1']
        });

        renderPage();
        const card = await screen.findByTestId(
            'cloud-lookup-target-usr_target1'
        );

        // 六区块: 历史 / 全量查询 / 同行 / 实例名册均挂在卡片内
        expect(
            card.querySelector(
                '[data-testid="cloud-lookup-history-section-usr_target1"]'
            )
        ).not.toBeNull();
        expect(
            card.querySelector(
                '[data-testid="cloud-lookup-lookup-section-usr_target1"]'
            )
        ).not.toBeNull();
        expect(
            card.querySelector(
                '[data-testid="cloud-lookup-companions-section-usr_target1"]'
            )
        ).not.toBeNull();
        expect(
            card.querySelector('[data-testid="cloud-lookup-roster-section"]')
        ).not.toBeNull();
        // 云端回溯按钮存在
        expect(
            card.querySelector(
                '[data-testid="cloud-lookup-backfill-usr_target1"]'
            )
        ).not.toBeNull();
    });
});
