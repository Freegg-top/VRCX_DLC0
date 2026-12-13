// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    resetMobileOnboardingStoreForTests,
    useMobileOnboardingStore
} from '../state/mobileOnboardingStore';

const mocks = vi.hoisted(() => ({
    appConfigListValues: vi.fn(),
    appConfigSetValues: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appConfigListValues: (...args: unknown[]) =>
            mocks.appConfigListValues(...args),
        appConfigSetValues: (...args: unknown[]) =>
            mocks.appConfigSetValues(...args)
    }
}));

const {
    MOBILE_ONBOARDING_AUTO_OPEN_BUSY_RETRY_MS,
    MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS,
    MOBILE_ONBOARDING_AUTO_OPEN_MAX_BUSY_RETRIES,
    MOBILE_ONBOARDING_SEEN_CONFIG_KEY,
    MOBILE_ONBOARDING_SEEN_DB_KEY,
    isMobileOnboardingGuideSeen,
    isMobileOverlayBusy,
    markMobileOnboardingGuideSeen,
    startMobileOnboardingAutoOpen
} = await import('./mobileOnboardingController');

function addOverlay(onboarding = false): HTMLElement {
    const overlay = document.createElement('div');
    overlay.setAttribute('role', 'dialog');
    if (onboarding) {
        overlay.setAttribute('data-mobile-onboarding', '');
    }
    document.body.append(overlay);
    return overlay;
}

/** 先让读配置的 promise 落地，再推进定时器。 */
async function advance(ms: number): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(ms);
}

describe('mobile onboarding seen flag', () => {
    beforeEach(() => {
        mocks.appConfigListValues.mockReset().mockResolvedValue([]);
        mocks.appConfigSetValues.mockReset().mockResolvedValue(null);
        window.__TAURI_INTERNALS__ = {};
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        delete (window as { __TAURI_INTERNALS__?: unknown })
            .__TAURI_INTERNALS__;
    });

    it('keys the flag with a mobile prefix so it cannot clash with the desktop one', () => {
        expect(MOBILE_ONBOARDING_SEEN_CONFIG_KEY).toBe(
            'mobile_onboarding_dlcx_guide_seen'
        );
        expect(MOBILE_ONBOARDING_SEEN_DB_KEY).toBe(
            'config:vrcx_mobile_onboarding_dlcx_guide_seen'
        );
    });

    it('reports "not seen" when the config row is missing', async () => {
        await expect(isMobileOnboardingGuideSeen()).resolves.toBe(false);
        expect(mocks.appConfigListValues).toHaveBeenCalledTimes(1);
    });

    it('reports "seen" only for the exact "true" value', async () => {
        mocks.appConfigListValues.mockResolvedValue([
            { key: MOBILE_ONBOARDING_SEEN_DB_KEY, value: 'true' }
        ]);
        await expect(isMobileOnboardingGuideSeen()).resolves.toBe(true);

        mocks.appConfigListValues.mockResolvedValue([
            { key: MOBILE_ONBOARDING_SEEN_DB_KEY, value: 'false' }
        ]);
        await expect(isMobileOnboardingGuideSeen()).resolves.toBe(false);
    });

    it('refuses to read without a Tauri host (preview never auto-opens)', async () => {
        delete (window as { __TAURI_INTERNALS__?: unknown })
            .__TAURI_INTERNALS__;
        await expect(isMobileOnboardingGuideSeen()).rejects.toThrow();
        expect(mocks.appConfigListValues).not.toHaveBeenCalled();
    });

    it('writes the flag through the mobile command surface', async () => {
        await markMobileOnboardingGuideSeen();
        expect(mocks.appConfigSetValues).toHaveBeenCalledWith([
            { key: MOBILE_ONBOARDING_SEEN_DB_KEY, value: 'true' }
        ]);
    });

    it('never writes without a Tauri host', async () => {
        delete (window as { __TAURI_INTERNALS__?: unknown })
            .__TAURI_INTERNALS__;
        await markMobileOnboardingGuideSeen();
        expect(mocks.appConfigSetValues).not.toHaveBeenCalled();
    });
});

describe('isMobileOverlayBusy', () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    it('is false on a quiet screen', () => {
        expect(isMobileOverlayBusy()).toBe(false);
    });

    it('is true while another dialog is open', () => {
        const overlay = addOverlay();
        expect(isMobileOverlayBusy()).toBe(true);
        overlay.remove();
        expect(isMobileOverlayBusy()).toBe(false);
    });

    it('ignores the onboarding dialog itself', () => {
        addOverlay(true);
        expect(isMobileOverlayBusy()).toBe(false);
    });
});

describe('startMobileOnboardingAutoOpen', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        mocks.appConfigListValues.mockReset().mockResolvedValue([]);
        mocks.appConfigSetValues.mockReset().mockResolvedValue(null);
        window.__TAURI_INTERNALS__ = {};
        resetMobileOnboardingStoreForTests();
    });

    afterEach(() => {
        document.body.replaceChildren();
        resetMobileOnboardingStoreForTests();
        Reflect.deleteProperty(document, 'hidden');
        delete (window as { __TAURI_INTERNALS__?: unknown })
            .__TAURI_INTERNALS__;
        vi.useRealTimers();
    });

    it('does nothing while the main UI is not ready', async () => {
        const settled = vi.fn();
        const stop = startMobileOnboardingAutoOpen({
            ready: false,
            onSettled: settled
        });

        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS * 2);

        expect(mocks.appConfigListValues).not.toHaveBeenCalled();
        expect(useMobileOnboardingStore.getState().open).toBe(false);
        expect(settled).not.toHaveBeenCalled();
        stop();
    });

    it('opens once after the delay when the guide was never seen', async () => {
        const settled = vi.fn();
        const stop = startMobileOnboardingAutoOpen({
            ready: true,
            onSettled: settled
        });

        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS - 1);
        expect(useMobileOnboardingStore.getState().open).toBe(false);

        await advance(10);
        expect(useMobileOnboardingStore.getState().open).toBe(true);
        expect(settled).toHaveBeenCalledTimes(1);
        stop();
    });

    it('never opens again once the guide was seen', async () => {
        mocks.appConfigListValues.mockResolvedValue([
            { key: MOBILE_ONBOARDING_SEEN_DB_KEY, value: 'true' }
        ]);
        const settled = vi.fn();
        const stop = startMobileOnboardingAutoOpen({
            ready: true,
            onSettled: settled
        });

        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS * 4);

        expect(useMobileOnboardingStore.getState().open).toBe(false);
        expect(settled).toHaveBeenCalledTimes(1);
        stop();
    });

    it('stays out of the way when the flag cannot be read', async () => {
        mocks.appConfigListValues.mockRejectedValue(new Error('no host'));
        const settled = vi.fn();
        const stop = startMobileOnboardingAutoOpen({
            ready: true,
            onSettled: settled
        });

        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS * 2);

        expect(useMobileOnboardingStore.getState().open).toBe(false);
        expect(settled).toHaveBeenCalledTimes(1);
        stop();
    });

    it('does not reopen a guide the user already opened', async () => {
        useMobileOnboardingStore.getState().openGuide();
        const settled = vi.fn();
        const stop = startMobileOnboardingAutoOpen({
            ready: true,
            onSettled: settled
        });

        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS * 2);

        expect(settled).toHaveBeenCalledTimes(1);
        stop();
    });

    it('waits instead of interrupting while another dialog is open', async () => {
        const overlay = addOverlay();
        const settled = vi.fn();
        const stop = startMobileOnboardingAutoOpen({
            ready: true,
            onSettled: settled
        });

        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS + 10);
        expect(useMobileOnboardingStore.getState().open).toBe(false);

        overlay.remove();
        await advance(MOBILE_ONBOARDING_AUTO_OPEN_BUSY_RETRY_MS + 10);
        expect(useMobileOnboardingStore.getState().open).toBe(true);
        stop();
    });

    it('gives up for this session after repeated interruptions', async () => {
        addOverlay();
        const settled = vi.fn();
        const stop = startMobileOnboardingAutoOpen({
            ready: true,
            onSettled: settled
        });

        await advance(
            MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS +
                MOBILE_ONBOARDING_AUTO_OPEN_BUSY_RETRY_MS *
                    (MOBILE_ONBOARDING_AUTO_OPEN_MAX_BUSY_RETRIES + 2)
        );

        expect(useMobileOnboardingStore.getState().open).toBe(false);
        expect(settled).toHaveBeenCalledTimes(1);

        document.body.replaceChildren();
        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS * 2);
        expect(useMobileOnboardingStore.getState().open).toBe(false);
        stop();
    });

    it('waits for the app to come back to the foreground', async () => {
        let hidden = true;
        Object.defineProperty(document, 'hidden', {
            configurable: true,
            get: () => hidden
        });
        const stop = startMobileOnboardingAutoOpen({ ready: true });

        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS + 10);
        expect(useMobileOnboardingStore.getState().open).toBe(false);

        hidden = false;
        document.dispatchEvent(new Event('visibilitychange'));

        expect(useMobileOnboardingStore.getState().open).toBe(true);
        stop();
    });

    it('stops scheduling once the caller cleans up', async () => {
        const stop = startMobileOnboardingAutoOpen({ ready: true });
        stop();

        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS * 2);

        expect(useMobileOnboardingStore.getState().open).toBe(false);
    });
});
