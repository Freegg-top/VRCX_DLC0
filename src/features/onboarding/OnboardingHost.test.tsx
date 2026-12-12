// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const configMocks = vi.hoisted(() => ({
    getBool: vi.fn<(key: string, fallback?: boolean) => Promise<boolean>>(),
    setBool: vi.fn<(key: string, value: boolean) => Promise<null>>()
}));

const commandMocks = vi.hoisted(() => ({
    appGetLegacyVrcxMigrationStatus:
        vi.fn<() => Promise<{ detected: boolean; available: boolean }>>(),
    appIsLegacyVrcxRunning: vi.fn<() => Promise<boolean>>()
}));

vi.mock('@/repositories/configRepository', () => ({
    default: { getBool: configMocks.getBool, setBool: configMocks.setBool }
}));

// 向导对话框挂载时会查一次旧版数据 (没有旧数据 → 不加「从旧版导入数据」这一步)。
vi.mock('@/platform/tauri/bindings', () => ({ commands: commandMocks }));

vi.mock('@/services/legacyVrcxMigrationService', () => ({
    promptLegacyVrcxForceMigration: vi.fn()
}));

vi.mock('@/services/toastService', () => ({ toast: { add: vi.fn() } }));

vi.mock('@/state/modalStore', () => ({
    useModalStore: <T,>(
        selector: (state: {
            alert: () => Promise<unknown>;
            confirm: () => Promise<unknown>;
        }) => T
    ) => selector({ alert: vi.fn(), confirm: vi.fn() })
}));

import { useRuntimeStore } from '@/state/runtimeStore';

import { OnboardingHost } from './OnboardingHost';
import { ONBOARDING_SEEN_CONFIG_KEY } from './onboardingSeen';
import {
    resetOnboardingStoreForTests,
    useOnboardingStore
} from './onboardingStore';
import {
    ONBOARDING_AUTO_OPEN_BUSY_RETRY_MS,
    ONBOARDING_AUTO_OPEN_DELAY_MS,
    ONBOARDING_AUTO_OPEN_MAX_BUSY_RETRIES
} from './useOnboardingAutoOpen';

function setMainUiReady(ready: boolean) {
    act(() => {
        useRuntimeStore.setState((state) => ({
            shell: {
                ...state.shell,
                backendRuntimeSnapshotHydrated: ready
            },
            auth: {
                ...state.auth,
                currentUserId: ready ? 'usr_ready' : null
            }
        }));
    });
}

function addBusyOverlay() {
    const overlay = document.createElement('div');
    overlay.setAttribute('data-slot', 'dialog-content');
    document.body.append(overlay);
    return overlay;
}

/** 先让配置读取的 promise 落地, 再推进定时器。 */
async function advance(ms: number) {
    await act(async () => {
        await Promise.resolve();
    });
    await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
    });
}

describe('OnboardingHost first-run auto open', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        configMocks.getBool.mockReset().mockResolvedValue(false);
        configMocks.setBool.mockReset().mockResolvedValue(null);
        commandMocks.appGetLegacyVrcxMigrationStatus
            .mockReset()
            .mockResolvedValue({ detected: false, available: false });
        commandMocks.appIsLegacyVrcxRunning
            .mockReset()
            .mockResolvedValue(false);
        resetOnboardingStoreForTests();
        setMainUiReady(false);
    });

    afterEach(() => {
        cleanup();
        resetOnboardingStoreForTests();
        setMainUiReady(false);
        Reflect.deleteProperty(document, 'hidden');
        vi.useRealTimers();
    });

    it('opens once after the main UI is ready when the guide was never seen', async () => {
        setMainUiReady(true);
        render(<OnboardingHost />);

        expect(configMocks.getBool).toHaveBeenCalledWith(
            ONBOARDING_SEEN_CONFIG_KEY,
            false
        );
        await advance(ONBOARDING_AUTO_OPEN_DELAY_MS - 1);
        expect(screen.queryByRole('dialog')).toBeNull();

        await advance(10);
        expect(screen.getByRole('dialog')).not.toBeNull();
        expect(useOnboardingStore.getState().open).toBe(true);
    });

    it('never opens again once the guide was seen', async () => {
        configMocks.getBool.mockResolvedValue(true);
        setMainUiReady(true);
        render(<OnboardingHost />);

        await advance(ONBOARDING_AUTO_OPEN_DELAY_MS * 4);

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(useOnboardingStore.getState().open).toBe(false);
        expect(configMocks.setBool).not.toHaveBeenCalled();
    });

    it('stays out of the way until the main UI is ready', async () => {
        render(<OnboardingHost />);

        await advance(ONBOARDING_AUTO_OPEN_DELAY_MS * 2);
        expect(configMocks.getBool).not.toHaveBeenCalled();
        expect(screen.queryByRole('dialog')).toBeNull();

        setMainUiReady(true);
        await advance(ONBOARDING_AUTO_OPEN_DELAY_MS + 10);
        expect(screen.getByRole('dialog')).not.toBeNull();
    });

    it('replays on demand even after the guide was seen', async () => {
        configMocks.getBool.mockResolvedValue(true);
        setMainUiReady(true);
        render(<OnboardingHost />);
        await advance(ONBOARDING_AUTO_OPEN_DELAY_MS * 2);
        expect(screen.queryByRole('dialog')).toBeNull();

        act(() => {
            useOnboardingStore.getState().openGuide();
        });

        expect(screen.getByRole('dialog')).not.toBeNull();
    });

    it('waits instead of interrupting while another dialog is open', async () => {
        setMainUiReady(true);
        const overlay = addBusyOverlay();
        render(<OnboardingHost />);

        await advance(ONBOARDING_AUTO_OPEN_DELAY_MS + 10);
        expect(screen.queryByRole('dialog')).toBeNull();
        // 没弹出来就不记「已看过」: 下次启动还会再试。
        expect(configMocks.setBool).not.toHaveBeenCalled();

        overlay.remove();
        await advance(ONBOARDING_AUTO_OPEN_BUSY_RETRY_MS + 10);
        expect(screen.getByRole('dialog')).not.toBeNull();
    });

    it('gives up for this session after repeated interruptions', async () => {
        setMainUiReady(true);
        const overlay = addBusyOverlay();
        render(<OnboardingHost />);

        await advance(
            ONBOARDING_AUTO_OPEN_DELAY_MS +
                ONBOARDING_AUTO_OPEN_BUSY_RETRY_MS *
                    (ONBOARDING_AUTO_OPEN_MAX_BUSY_RETRIES + 2)
        );

        expect(screen.queryByRole('dialog')).toBeNull();
        expect(configMocks.setBool).not.toHaveBeenCalled();

        overlay.remove();
        await advance(ONBOARDING_AUTO_OPEN_DELAY_MS * 2);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('waits for the window to come back to the foreground', async () => {
        setMainUiReady(true);
        let hidden = true;
        Object.defineProperty(document, 'hidden', {
            configurable: true,
            get: () => hidden
        });
        render(<OnboardingHost />);

        await advance(ONBOARDING_AUTO_OPEN_DELAY_MS + 10);
        expect(screen.queryByRole('dialog')).toBeNull();

        hidden = false;
        act(() => {
            document.dispatchEvent(new Event('visibilitychange'));
        });

        expect(screen.getByRole('dialog')).not.toBeNull();
    });
});
