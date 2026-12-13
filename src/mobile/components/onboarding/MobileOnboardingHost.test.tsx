// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen
} from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import {
    MOBILE_ONBOARDING_AUTO_OPEN_BUSY_RETRY_MS,
    MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS,
    MOBILE_ONBOARDING_AUTO_OPEN_MAX_BUSY_RETRIES,
    MOBILE_ONBOARDING_SEEN_DB_KEY
} from '../../runtime/mobileOnboardingController';
import {
    openMobileOnboardingGuide,
    resetMobileOnboardingStoreForTests,
    useMobileOnboardingStore
} from '../../state/mobileOnboardingStore';
import { MobileOnboardingHost } from './MobileOnboardingHost';

const mocks = vi.hoisted(() => ({
    appConfigListValues: vi.fn(),
    appConfigSetValues: vi.fn()
}));

vi.mock('../../bindings', () => ({
    commands: {
        appConfigListValues: (...args: unknown[]) =>
            mocks.appConfigListValues(...args),
        appConfigSetValues: (...args: unknown[]) =>
            mocks.appConfigSetValues(...args)
    }
}));

function LocationProbe() {
    const location = useLocation();
    return <span data-testid="pathname">{location.pathname}</span>;
}

function renderHost(initialPath = '/friends') {
    return render(
        <MemoryRouter initialEntries={[initialPath]}>
            <LocationProbe />
            <MobileOnboardingHost />
        </MemoryRouter>
    );
}

function setMainUiReady(ready: boolean) {
    act(() => {
        useSessionStore.setState({ isLoggedIn: ready });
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
    overlay.setAttribute('role', 'dialog');
    document.body.append(overlay);
    return overlay;
}

/** 只看向导自己那一个对话框（别的浮层也是 `role="dialog"`，不能混）。 */
function guideDialog(): HTMLElement | null {
    return document.querySelector('[data-mobile-onboarding]');
}

/** 先让读配置的 promise 落地，再推进定时器。 */
async function advance(ms: number) {
    await act(async () => {
        await Promise.resolve();
    });
    await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
    });
}

function openGuide() {
    act(() => {
        openMobileOnboardingGuide();
    });
}

describe('MobileOnboardingHost first-run auto open', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        mocks.appConfigListValues.mockReset().mockResolvedValue([]);
        mocks.appConfigSetValues.mockReset().mockResolvedValue(null);
        window.__TAURI_INTERNALS__ = {};
        resetMobileOnboardingStoreForTests();
        setMainUiReady(false);
    });

    afterEach(() => {
        cleanup();
        document.body.replaceChildren();
        resetMobileOnboardingStoreForTests();
        setMainUiReady(false);
        Reflect.deleteProperty(document, 'hidden');
        delete (window as { __TAURI_INTERNALS__?: unknown })
            .__TAURI_INTERNALS__;
        vi.useRealTimers();
    });

    it('stays out of the way until the main UI is ready', async () => {
        renderHost();

        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS * 2);
        expect(mocks.appConfigListValues).not.toHaveBeenCalled();
        expect(guideDialog()).toBeNull();

        setMainUiReady(true);
        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS + 10);
        expect(guideDialog()).not.toBeNull();
    });

    it('opens once after the main UI is ready and records it as seen', async () => {
        setMainUiReady(true);
        renderHost();

        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS - 1);
        expect(guideDialog()).toBeNull();

        await advance(10);
        expect(guideDialog()).not.toBeNull();
        expect(useMobileOnboardingStore.getState().open).toBe(true);
        expect(mocks.appConfigSetValues).toHaveBeenCalledWith([
            { key: MOBILE_ONBOARDING_SEEN_DB_KEY, value: 'true' }
        ]);
    });

    it('never opens again once the guide was seen', async () => {
        mocks.appConfigListValues.mockResolvedValue([
            { key: MOBILE_ONBOARDING_SEEN_DB_KEY, value: 'true' }
        ]);
        setMainUiReady(true);
        renderHost();

        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS * 4);

        expect(guideDialog()).toBeNull();
        expect(useMobileOnboardingStore.getState().open).toBe(false);
        expect(mocks.appConfigSetValues).not.toHaveBeenCalled();
    });

    it('does not pop over the login page while an account is being added', async () => {
        setMainUiReady(true);
        renderHost('/login');

        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS * 2);

        expect(mocks.appConfigListValues).not.toHaveBeenCalled();
        expect(guideDialog()).toBeNull();
    });

    it('replays on demand even after the guide was seen', async () => {
        mocks.appConfigListValues.mockResolvedValue([
            { key: MOBILE_ONBOARDING_SEEN_DB_KEY, value: 'true' }
        ]);
        setMainUiReady(true);
        renderHost();
        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS * 2);
        expect(guideDialog()).toBeNull();

        openGuide();

        expect(guideDialog()).not.toBeNull();
    });

    it('waits instead of interrupting while another dialog is open', async () => {
        setMainUiReady(true);
        const overlay = addBusyOverlay();
        renderHost();

        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS + 10);
        expect(guideDialog()).toBeNull();
        // 没弹出来就不记「已看过」：下次启动还会再试。
        expect(mocks.appConfigSetValues).not.toHaveBeenCalled();

        overlay.remove();
        await advance(MOBILE_ONBOARDING_AUTO_OPEN_BUSY_RETRY_MS + 10);
        expect(guideDialog()).not.toBeNull();
    });

    it('gives up for this session after repeated interruptions', async () => {
        setMainUiReady(true);
        const overlay = addBusyOverlay();
        renderHost();

        await advance(
            MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS +
                MOBILE_ONBOARDING_AUTO_OPEN_BUSY_RETRY_MS *
                    (MOBILE_ONBOARDING_AUTO_OPEN_MAX_BUSY_RETRIES + 2)
        );

        expect(guideDialog()).toBeNull();
        expect(mocks.appConfigSetValues).not.toHaveBeenCalled();

        overlay.remove();
        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS * 2);
        expect(guideDialog()).toBeNull();
    });

    it('waits for the app to come back to the foreground', async () => {
        setMainUiReady(true);
        let hidden = true;
        Object.defineProperty(document, 'hidden', {
            configurable: true,
            get: () => hidden
        });
        renderHost();

        await advance(MOBILE_ONBOARDING_AUTO_OPEN_DELAY_MS + 10);
        expect(guideDialog()).toBeNull();

        hidden = false;
        act(() => {
            document.dispatchEvent(new Event('visibilitychange'));
        });

        expect(guideDialog()).not.toBeNull();
    });
});

describe('MobileOnboardingHost guide navigation', () => {
    beforeEach(() => {
        mocks.appConfigListValues.mockReset().mockResolvedValue([]);
        mocks.appConfigSetValues.mockReset().mockResolvedValue(null);
        window.__TAURI_INTERNALS__ = {};
        resetMobileOnboardingStoreForTests();
        setMainUiReady(false);
    });

    afterEach(() => {
        cleanup();
        document.body.replaceChildren();
        resetMobileOnboardingStoreForTests();
        delete (window as { __TAURI_INTERNALS__?: unknown })
            .__TAURI_INTERNALS__;
    });

    it('renders nothing until it is opened', () => {
        const { container } = renderHost();
        expect(container.querySelector('[data-mobile-onboarding]')).toBeNull();
    });

    it('skip closes the guide', () => {
        renderHost();
        openGuide();

        fireEvent.click(
            screen.getByRole('button', { name: 'onboarding.actions.skip' })
        );

        expect(guideDialog()).toBeNull();
        expect(useMobileOnboardingStore.getState().open).toBe(false);
    });

    it('walks the steps with next / back and finishes on the last one', () => {
        renderHost();
        openGuide();

        expect(screen.getByText('onboarding.welcome.title')).toBeTruthy();
        expect(
            screen.queryByRole('button', { name: 'onboarding.actions.back' })
        ).toBeNull();

        fireEvent.click(
            screen.getByRole('button', { name: 'onboarding.actions.next' })
        );
        expect(screen.getByText('onboarding.tabs.title')).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', { name: 'onboarding.actions.back' })
        );
        expect(screen.getByText('onboarding.welcome.title')).toBeTruthy();

        for (let index = 0; index < 6; index += 1) {
            fireEvent.click(
                screen.getByRole('button', { name: 'onboarding.actions.next' })
            );
        }
        expect(screen.getByText('onboarding.ready.title')).toBeTruthy();
        expect(
            screen.queryByRole('button', { name: 'onboarding.actions.skip' })
        ).toBeNull();

        fireEvent.click(
            screen.getByRole('button', { name: 'onboarding.actions.finish' })
        );
        expect(guideDialog()).toBeNull();
    });

    it('"take me there" closes the guide and navigates to the route', () => {
        renderHost('/more');
        openGuide();

        fireEvent.click(
            screen.getByRole('button', { name: 'onboarding.actions.next' })
        );
        fireEvent.click(
            screen.getByRole('button', { name: 'onboarding.tabs.jump' })
        );

        expect(guideDialog()).toBeNull();
        expect(screen.getByTestId('pathname').textContent).toBe('/friends');
    });

    it('restarts from the first step on every open', () => {
        renderHost();
        openGuide();
        fireEvent.click(
            screen.getByRole('button', { name: 'onboarding.actions.next' })
        );
        expect(screen.getByText('onboarding.tabs.title')).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', { name: 'onboarding.actions.skip' })
        );
        openGuide();

        expect(screen.getByText('onboarding.welcome.title')).toBeTruthy();
    });
});
