// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    refreshMobileVrcStatus: vi.fn<() => Promise<void>>(async () => undefined)
}));

vi.mock('../platform', () => ({
    hasTauriHost: () => true,
    openExternalLink: vi.fn(),
    // 测试里不当老内核：不给更新提示。
    getWebViewMajorVersion: () => null,
    MOBILE_WEBVIEW_TARGET_MAJOR: 100
}));

vi.mock('../runtime/mobileRuntimeBridge', () => ({
    refreshMobileVrcStatus: () => mocks.refreshMobileVrcStatus()
}));

vi.mock('../runtime/mobileAuthController', () => ({
    cancelActiveAttempt: vi.fn(),
    loginWithPassword: vi.fn(),
    loginWithSavedCredential: vi.fn(),
    restartLoginAttempt: vi.fn(),
    startDeviceLogin: vi.fn(),
    submitTwoFactorCode: vi.fn()
}));

vi.mock('../runtime/mobileAccountAddController', () => ({
    cancelMobileAccountAdd: vi.fn(),
    exitMobileAccountAddMode: vi.fn(),
    restartMobileAccountAddAttempt: vi.fn(),
    startMobileAccountAddWithDevice: vi.fn(),
    startMobileAccountAddWithPassword: vi.fn(),
    submitMobileAccountAddTwoFactor: vi.fn()
}));

import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import { useMobileAccountAddStore } from '../state/mobileAccountAddStore';
import { useMobileAuthStore } from '../state/mobileAuthStore';
import { LoginPage } from './LoginPage';

/**
 * 登录页底部的「VRChat 服务状态」条。
 *
 * 拿不到状态时（连不上 status.vrchat.com）不能只写「未知」：要给一句真相 + 可点的重试。
 */
describe('LoginPage server status strip', () => {
    beforeEach(() => {
        mocks.refreshMobileVrcStatus.mockReset();
        mocks.refreshMobileVrcStatus.mockResolvedValue(undefined);
        useMobileAuthStore.setState({
            busy: false,
            error: null,
            bootError: null,
            challenge: null,
            deviceApproval: null,
            savedSnapshot: null
        });
        useMobileAccountAddStore.setState({ active: false, error: null });
        useSessionStore.setState({ isLoggedIn: false });
        useRuntimeStore.getState().setVrcStatusState({
            status: '',
            indicator: '',
            summary: '',
            error: ''
        });
    });

    afterEach(() => {
        cleanup();
    });

    it('shows a retry action instead of a bare "unknown" when the status is missing', async () => {
        const user = userEvent.setup();
        render(<LoginPage />);

        expect(screen.queryByText('login.server_status_unknown')).toBeNull();
        const retry = screen.getByRole('button', {
            name: 'login.server_status_failed'
        });
        await user.click(retry);

        expect(mocks.refreshMobileVrcStatus).toHaveBeenCalledTimes(1);
        await waitFor(() => {
            expect(
                screen.getByRole('button', {
                    name: 'login.server_status_failed'
                })
            ).toBeTruthy();
        });
    });

    it('shows the plain status line when the status is known', () => {
        useRuntimeStore.getState().setVrcStatusState({
            status: 'All Systems Operational',
            indicator: 'none'
        });
        render(<LoginPage />);

        expect(screen.getByText('login.server_status')).toBeTruthy();
        expect(
            screen.queryByRole('button', { name: 'login.server_status_failed' })
        ).toBeNull();
    });

    it('does not fire overlapping retries while one is in flight', async () => {
        let release: (() => void) | undefined;
        mocks.refreshMobileVrcStatus.mockImplementation(
            () =>
                new Promise<void>((resolve) => {
                    release = resolve;
                })
        );
        const user = userEvent.setup();
        render(<LoginPage />);

        await user.click(
            screen.getByRole('button', { name: 'login.server_status_failed' })
        );
        const busy = screen.getByRole('button', {
            name: 'login.server_status_retrying'
        });
        expect((busy as HTMLButtonElement).disabled).toBe(true);
        await user.click(busy);
        expect(mocks.refreshMobileVrcStatus).toHaveBeenCalledTimes(1);

        release?.();
        await waitFor(() => {
            expect(
                screen.getByRole('button', {
                    name: 'login.server_status_failed'
                })
            ).toBeTruthy();
        });
    });
});

describe('LoginPage old WebView hint', () => {
    it('is hidden when the WebView version is unknown or current', () => {
        render(<LoginPage />);
        expect(screen.queryByText('login.webview_old')).toBeNull();
    });
});
