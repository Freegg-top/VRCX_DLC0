// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const configMocks = vi.hoisted(() => ({
    getBool: vi.fn<(key: string, fallback?: boolean) => Promise<boolean>>(),
    setBool: vi.fn<(key: string, value: boolean) => Promise<null>>()
}));

const commandMocks = vi.hoisted(() => ({
    appGetLegacyVrcxMigrationStatus: vi.fn<
        () => Promise<{
            detected: boolean;
            available: boolean;
            dbPath?: string | null;
        }>
    >(),
    appIsLegacyVrcxRunning: vi.fn<() => Promise<boolean>>()
}));

const migrationMocks = vi.hoisted(() => ({
    promptLegacyVrcxForceMigration: vi.fn<() => Promise<void>>()
}));

const modalMocks = vi.hoisted(() => ({
    alert: vi.fn<() => Promise<{ ok: boolean; reason: string }>>(),
    confirm: vi.fn<() => Promise<{ ok: boolean; reason: string }>>()
}));

vi.mock('@/repositories/configRepository', () => ({
    default: { getBool: configMocks.getBool, setBool: configMocks.setBool }
}));

vi.mock('@/platform/tauri/bindings', () => ({ commands: commandMocks }));

vi.mock('@/services/legacyVrcxMigrationService', () => ({
    promptLegacyVrcxForceMigration:
        migrationMocks.promptLegacyVrcxForceMigration
}));

vi.mock('@/services/toastService', () => ({ toast: { add: vi.fn() } }));

vi.mock('@/state/modalStore', () => ({
    useModalStore: <T,>(
        selector: (state: {
            alert: typeof modalMocks.alert;
            confirm: typeof modalMocks.confirm;
        }) => T
    ) => selector({ alert: modalMocks.alert, confirm: modalMocks.confirm })
}));

import { OnboardingDialog } from './OnboardingDialog';
import { ONBOARDING_SEEN_CONFIG_KEY } from './onboardingSeen';
import { ONBOARDING_STEPS } from './onboardingSteps';
import {
    resetOnboardingStoreForTests,
    useOnboardingStore
} from './onboardingStore';

const TOTAL = ONBOARDING_STEPS.length;

function openGuide() {
    act(() => {
        useOnboardingStore.getState().openGuide();
    });
}

function button(name: string) {
    return screen.getByRole('button', { name });
}

function stepTitle() {
    return screen.getByRole('heading', { level: 2 }).textContent;
}

/** 让挂载时的旧版数据检测 (以及卡片里的进程检测) 落地。 */
async function settle() {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
}

/** 一路点「下一步」走到条件步骤 (基础步骤的最后一步之前)。 */
function walkToLegacyStep() {
    for (let index = 1; index < TOTAL; index += 1) {
        fireEvent.click(button('actions.next'));
    }
}

function resetLegacyMocks() {
    // 默认: 检测还没回来 —— 同步用例不会因为挂载时的异步检测多出一步。
    commandMocks.appGetLegacyVrcxMigrationStatus
        .mockReset()
        .mockReturnValue(new Promise(() => {}));
    commandMocks.appIsLegacyVrcxRunning.mockReset().mockResolvedValue(false);
    migrationMocks.promptLegacyVrcxForceMigration
        .mockReset()
        .mockResolvedValue(undefined);
    modalMocks.alert.mockReset().mockResolvedValue({ ok: true, reason: 'ok' });
    modalMocks.confirm
        .mockReset()
        .mockResolvedValue({ ok: false, reason: 'cancel' });
}

describe('OnboardingDialog', () => {
    beforeEach(() => {
        configMocks.getBool.mockReset().mockResolvedValue(false);
        configMocks.setBool.mockReset().mockResolvedValue(null);
        resetLegacyMocks();
        resetOnboardingStoreForTests();
    });

    afterEach(() => {
        cleanup();
        resetOnboardingStoreForTests();
    });

    it('renders nothing while closed', () => {
        render(<OnboardingDialog />);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(configMocks.setBool).not.toHaveBeenCalled();
    });

    it('opens on the first step and records the guide as seen', () => {
        render(<OnboardingDialog />);
        openGuide();

        expect(screen.getByRole('dialog')).not.toBeNull();
        expect(stepTitle()).toBe('welcome.title');
        expect(screen.getByText(`1 / ${TOTAL}`)).not.toBeNull();
        expect(screen.getByText('welcome.detail')).not.toBeNull();
        expect(configMocks.setBool).toHaveBeenCalledWith(
            ONBOARDING_SEEN_CONFIG_KEY,
            true
        );
    });

    it('walks forward and back through every step', () => {
        render(<OnboardingDialog />);
        openGuide();

        for (let index = 1; index < TOTAL; index += 1) {
            fireEvent.click(button('actions.next'));
            expect(stepTitle()).toBe(ONBOARDING_STEPS[index].titleKey);
            expect(screen.getByText(`${index + 1} / ${TOTAL}`)).not.toBeNull();
        }

        // 最后一步没有「跳过」, 主按钮变成「开始使用」。
        expect(
            screen.queryByRole('button', { name: 'actions.skip' })
        ).toBeNull();
        expect(button('actions.finish')).not.toBeNull();

        for (let index = TOTAL - 2; index >= 0; index -= 1) {
            fireEvent.click(button('actions.back'));
            expect(stepTitle()).toBe(ONBOARDING_STEPS[index].titleKey);
        }
        expect(
            screen.queryByRole('button', { name: 'actions.back' })
        ).toBeNull();
        expect(useOnboardingStore.getState().open).toBe(true);
    });

    it('skips and closes from any step', () => {
        render(<OnboardingDialog />);
        openGuide();
        fireEvent.click(button('actions.next'));
        fireEvent.click(button('actions.skip'));

        expect(useOnboardingStore.getState().open).toBe(false);
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(configMocks.setBool).toHaveBeenCalledWith(
            ONBOARDING_SEEN_CONFIG_KEY,
            true
        );
    });

    it('finishes on the last step', () => {
        render(<OnboardingDialog />);
        openGuide();
        for (let index = 1; index < TOTAL; index += 1) {
            fireEvent.click(button('actions.next'));
        }
        expect(stepTitle()).toBe('background.title');
        fireEvent.click(button('actions.finish'));

        expect(useOnboardingStore.getState().open).toBe(false);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('pages with the arrow keys and stops at both edges', () => {
        render(<OnboardingDialog />);
        openGuide();
        const dialog = screen.getByRole('dialog');

        fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
        expect(stepTitle()).toBe('welcome.title');

        fireEvent.keyDown(dialog, { key: 'ArrowRight' });
        expect(stepTitle()).toBe('basics.title');

        fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
        expect(stepTitle()).toBe('welcome.title');

        // 带修饰键的组合 (例如 Alt+←) 不拦截。
        fireEvent.keyDown(dialog, { key: 'ArrowRight', altKey: true });
        expect(stepTitle()).toBe('welcome.title');
    });

    it('closes on Escape', () => {
        render(<OnboardingDialog />);
        openGuide();

        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });

        expect(useOnboardingStore.getState().open).toBe(false);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('starts again from the first step when replayed', () => {
        render(<OnboardingDialog />);
        openGuide();
        fireEvent.click(button('actions.next'));
        fireEvent.click(button('actions.next'));
        expect(stepTitle()).toBe('accounts.title');

        act(() => {
            useOnboardingStore.getState().closeGuide();
        });
        openGuide();

        expect(stepTitle()).toBe('welcome.title');
    });
});

describe('OnboardingDialog legacy import step', () => {
    beforeEach(() => {
        configMocks.getBool.mockReset().mockResolvedValue(false);
        configMocks.setBool.mockReset().mockResolvedValue(null);
        resetLegacyMocks();
        resetOnboardingStoreForTests();
    });

    afterEach(() => {
        cleanup();
        resetOnboardingStoreForTests();
    });

    async function openWithLegacyData() {
        commandMocks.appGetLegacyVrcxMigrationStatus.mockResolvedValue({
            detected: true,
            available: true,
            dbPath: 'C:\\Users\\me\\AppData\\Roaming\\VRCX\\VRCX.sqlite3'
        });
        render(<OnboardingDialog />);
        await settle();
        openGuide();
    }

    it('adds one step before the closing step when legacy data can be imported', async () => {
        await openWithLegacyData();

        expect(screen.getByText(`1 / ${TOTAL + 1}`)).not.toBeNull();
        walkToLegacyStep();

        expect(stepTitle()).toBe('legacy_import.title');
        expect(screen.getByText(`${TOTAL} / ${TOTAL + 1}`)).not.toBeNull();
        expect(
            screen.getByText('legacy_import.point_coexist_description')
        ).not.toBeNull();
        expect(
            screen.getByText('legacy_import.point_copy_description')
        ).not.toBeNull();
        expect(
            screen.getByText('legacy_import.point_order_description')
        ).not.toBeNull();

        // 收尾步骤仍在最后。
        fireEvent.click(button('actions.next'));
        expect(stepTitle()).toBe('background.title');
        expect(button('actions.finish')).not.toBeNull();
    });

    it('checks the old app once the step is shown', async () => {
        await openWithLegacyData();
        walkToLegacyStep();
        await settle();

        expect(commandMocks.appIsLegacyVrcxRunning).toHaveBeenCalled();
        expect(screen.getByText('legacy_import.ready_banner')).not.toBeNull();
    });

    it('imports through the existing migration prompt when the old app is closed', async () => {
        await openWithLegacyData();
        walkToLegacyStep();
        await settle();

        await act(async () => {
            fireEvent.click(button('legacy_import.import_button'));
        });

        expect(
            migrationMocks.promptLegacyVrcxForceMigration
        ).toHaveBeenCalledTimes(1);
        expect(modalMocks.alert).not.toHaveBeenCalled();
        // 导完不关向导: 这一步还在, 可以继续往后走。
        expect(stepTitle()).toBe('legacy_import.title');
    });

    it('asks to close the old app first and imports nothing while it is running', async () => {
        commandMocks.appIsLegacyVrcxRunning.mockResolvedValue(true);
        await openWithLegacyData();
        walkToLegacyStep();
        await settle();

        expect(screen.getByText('legacy_import.running_banner')).not.toBeNull();
        expect(button('legacy_import.recheck_button')).not.toBeNull();

        await act(async () => {
            fireEvent.click(button('legacy_import.import_button'));
        });

        expect(modalMocks.alert).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'legacy_import.running_alert_title',
                description: 'legacy_import.running_alert_description'
            })
        );
        expect(
            migrationMocks.promptLegacyVrcxForceMigration
        ).not.toHaveBeenCalled();
    });

    it('moves on without importing when the user picks later', async () => {
        await openWithLegacyData();
        walkToLegacyStep();
        await settle();

        fireEvent.click(button('legacy_import.later_button'));

        expect(stepTitle()).toBe('background.title');
        expect(
            migrationMocks.promptLegacyVrcxForceMigration
        ).not.toHaveBeenCalled();
        expect(useOnboardingStore.getState().open).toBe(true);
    });

    it('keeps the plain guide when legacy data is detected but not importable', async () => {
        commandMocks.appGetLegacyVrcxMigrationStatus.mockResolvedValue({
            detected: true,
            available: false
        });
        render(<OnboardingDialog />);
        await settle();
        openGuide();

        expect(screen.getByText(`1 / ${TOTAL}`)).not.toBeNull();
        walkToLegacyStep();
        expect(stepTitle()).toBe('background.title');
        expect(
            screen.queryByRole('button', {
                name: 'legacy_import.import_button'
            })
        ).toBeNull();
    });

    it('keeps the plain guide when the status check fails', async () => {
        commandMocks.appGetLegacyVrcxMigrationStatus.mockRejectedValue(
            new Error('no backend')
        );
        render(<OnboardingDialog />);
        await settle();
        openGuide();

        expect(screen.getByText(`1 / ${TOTAL}`)).not.toBeNull();
        walkToLegacyStep();
        expect(stepTitle()).toBe('background.title');
    });
});
