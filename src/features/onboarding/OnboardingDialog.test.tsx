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

vi.mock('@/repositories/configRepository', () => ({
    default: { getBool: configMocks.getBool, setBool: configMocks.setBool }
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

describe('OnboardingDialog', () => {
    beforeEach(() => {
        configMocks.getBool.mockReset().mockResolvedValue(false);
        configMocks.setBool.mockReset().mockResolvedValue(null);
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
