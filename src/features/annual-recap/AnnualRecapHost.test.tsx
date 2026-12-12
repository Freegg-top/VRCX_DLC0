// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AnnualRecapView } from '@/platform/tauri/bindings';
import { toast } from '@/services/toastService';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { buildAnnualRecap } from './annualRecapData';
import { AnnualRecapHost } from './AnnualRecapHost';
import { useAnnualRecapStore } from './annualRecapStore';
import {
    ANNUAL_RECAP_START_DELAY_MS,
    stopAnnualRecapWarmup
} from './annualRecapWarmup';

vi.mock('./annualRecapData', () => ({
    buildAnnualRecap: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appAnnualRecapMarkNotified: vi.fn(() => Promise.resolve(null))
    }
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn(), close: vi.fn() }
}));

const build = vi.mocked(buildAnnualRecap);

function recap(year: number): AnnualRecapView {
    return { year, announce: false, notified: true } as AnnualRecapView;
}

async function runStartDelay() {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(ANNUAL_RECAP_START_DELAY_MS);
    });
}

describe('AnnualRecapHost owner wiring', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        build.mockReset();
        build.mockResolvedValue(recap(2026));
        resetOwnerScopeStores();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_session',
            currentUserDisplayName: 'Session',
            currentUserSnapshot: null
        });
        stopAnnualRecapWarmup();
    });

    afterEach(() => {
        cleanup();
        stopAnnualRecapWarmup();
        resetOwnerScopeStores();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: null,
            currentUserDisplayName: '',
            currentUserSnapshot: null
        });
        vi.useRealTimers();
    });

    it('warms up the focused account', async () => {
        seedOwnerScopeAccounts(['usr_session', 'usr_a']);
        focusOwnerScopeAccount('usr_a');
        render(<AnnualRecapHost />);
        await runStartDelay();

        expect(build).toHaveBeenCalledWith('usr_a', expect.any(Number), false);
        expect(useAnnualRecapStore.getState().ownerUserId).toBe('usr_a');
        expect(useAnnualRecapStore.getState().data?.year).toBe(2026);
    });

    it('warms up the session account when nothing is focused', async () => {
        seedOwnerScopeAccounts(['usr_session']);
        render(<AnnualRecapHost />);
        await runStartDelay();

        expect(build).toHaveBeenCalledWith(
            'usr_session',
            expect.any(Number),
            false
        );
        expect(useAnnualRecapStore.getState().ownerUserId).toBe('usr_session');
    });

    it('warms up nothing in the merged view', async () => {
        seedOwnerScopeAccounts(['usr_session', 'usr_a']);
        render(<AnnualRecapHost />);
        await runStartDelay();

        expect(build).not.toHaveBeenCalled();
        expect(useAnnualRecapStore.getState().status).toBe('idle');
    });

    it('drops the loaded recap when the focus moves to another account', async () => {
        seedOwnerScopeAccounts(['usr_session', 'usr_a', 'usr_b']);
        focusOwnerScopeAccount('usr_a');
        render(<AnnualRecapHost />);
        await runStartDelay();
        expect(useAnnualRecapStore.getState().data?.year).toBe(2026);

        await act(async () => {
            focusOwnerScopeAccount('usr_b');
        });
        // 旧账号的回顾立刻作废：切换聚焦不能还显示上一个账号的数据。
        expect(useAnnualRecapStore.getState().data).toBeNull();
        expect(useAnnualRecapStore.getState().ownerUserId).toBe('');
        expect(useAnnualRecapStore.getState().status).toBe('idle');

        await runStartDelay();
        expect(build).toHaveBeenLastCalledWith(
            'usr_b',
            expect.any(Number),
            false
        );
        expect(useAnnualRecapStore.getState().ownerUserId).toBe('usr_b');
    });

    it('drops the loaded recap when the focus returns to the merged view', async () => {
        seedOwnerScopeAccounts(['usr_session', 'usr_a']);
        focusOwnerScopeAccount('usr_a');
        render(<AnnualRecapHost />);
        await runStartDelay();
        expect(useAnnualRecapStore.getState().data?.year).toBe(2026);

        await act(async () => {
            focusOwnerScopeAccount(null);
        });
        expect(useAnnualRecapStore.getState().data).toBeNull();

        build.mockClear();
        await runStartDelay();
        expect(build).not.toHaveBeenCalled();
    });
});

describe('AnnualRecapHost regenerate toasts', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        build.mockReset();
        build.mockResolvedValue(recap(2026));
        vi.mocked(toast.add).mockClear();
        resetOwnerScopeStores();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_session',
            currentUserDisplayName: 'Session',
            currentUserSnapshot: null
        });
        stopAnnualRecapWarmup();
    });

    afterEach(() => {
        cleanup();
        stopAnnualRecapWarmup();
        resetOwnerScopeStores();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: null,
            currentUserDisplayName: '',
            currentUserSnapshot: null
        });
        vi.useRealTimers();
    });

    async function openPromptAndRegenerate(prepare?: () => void) {
        seedOwnerScopeAccounts(['usr_session', 'usr_a']);
        focusOwnerScopeAccount('usr_a');
        render(<AnnualRecapHost />);
        await runStartDelay();
        await act(async () => {
            useAnnualRecapStore.getState().setAssetsReady(true);
            useAnnualRecapStore.getState().setPromptOpen(true);
        });
        const button = screen.getByText('prompt.regenerate');
        prepare?.();
        await act(async () => {
            button.click();
            await vi.advanceTimersByTimeAsync(0);
        });
    }

    it('names the account when the recap is regenerated', async () => {
        await openPromptAndRegenerate();

        expect(build).toHaveBeenLastCalledWith(
            'usr_a',
            expect.any(Number),
            true
        );
        expect(toast.add).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'success',
                title: 'prompt.regenerate_done_for'
            })
        );
    });

    it('names the account when the regeneration fails', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {
            /* 预期内的失败日志 */
        });
        await openPromptAndRegenerate(() => {
            build.mockRejectedValue(new Error('nope'));
        });

        expect(toast.add).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'error',
                title: 'prompt.regenerate_failed_for'
            })
        );
        warn.mockRestore();
    });
});
