// DLCX 实时流 store 契约单测: 未配置 → notConfigured, 已配置 → 委托引擎。

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
    resetDLCXSettingsStoreForTests,
    useDLCXSettingsStore
} from '@/state/dlcxSettingsStore';

import {
    isDlcxWatchConfigured,
    readDlcxWatchSettings,
    registerDlcxWatchEngine,
    resetDlcxWatchStoreForTests,
    resolveDlcxWatchIdleState,
    useDlcxWatchStore
} from './dlcxWatchStore';

const engine = {
    start: vi.fn(),
    stop: vi.fn()
};

beforeEach(() => {
    engine.start.mockReset();
    engine.stop.mockReset();
    registerDlcxWatchEngine(engine);
    resetDLCXSettingsStoreForTests();
    resetDlcxWatchStoreForTests();
});

afterEach(() => {
    registerDlcxWatchEngine(null);
});

describe('useDlcxWatchStore', () => {
    test('starts off with no error', () => {
        expect(useDlcxWatchStore.getState().connectionState).toBe('off');
        expect(useDlcxWatchStore.getState().lastError).toBeNull();
    });

    test('reports notConfigured and never connects without a license key', () => {
        useDLCXSettingsStore.setState({
            licenseKey: '   ',
            apiBase: 'https://dlcx.test'
        });

        useDlcxWatchStore.getState().start();

        expect(useDlcxWatchStore.getState().connectionState).toBe(
            'notConfigured'
        );
        expect(engine.start).not.toHaveBeenCalled();
    });

    test('reports notConfigured without an api base', () => {
        useDLCXSettingsStore.setState({
            licenseKey: 'license-key',
            apiBase: ''
        });

        useDlcxWatchStore.getState().start();

        expect(useDlcxWatchStore.getState().connectionState).toBe(
            'notConfigured'
        );
        expect(engine.start).not.toHaveBeenCalled();
    });

    test('delegates start and stop to the registered engine', () => {
        useDLCXSettingsStore.setState({
            licenseKey: 'license-key',
            apiBase: 'https://dlcx.test'
        });

        useDlcxWatchStore.getState().start();
        expect(engine.start).toHaveBeenCalledTimes(1);

        useDlcxWatchStore.getState().stop();
        expect(engine.stop).toHaveBeenCalledTimes(1);
    });

    test('stop without an engine falls back to the idle state', () => {
        registerDlcxWatchEngine(null);
        useDLCXSettingsStore.setState({
            licenseKey: 'license-key',
            apiBase: 'https://dlcx.test'
        });

        useDlcxWatchStore.getState().stop();

        expect(useDlcxWatchStore.getState().connectionState).toBe('off');
    });

    test('exposes trimmed settings and the configured predicate', () => {
        useDLCXSettingsStore.setState({
            licenseKey: '  license-key  ',
            apiBase: '  https://dlcx.test  '
        });

        expect(readDlcxWatchSettings()).toEqual({
            licenseKey: 'license-key',
            apiBase: 'https://dlcx.test'
        });
        expect(isDlcxWatchConfigured()).toBe(true);
        expect(resolveDlcxWatchIdleState()).toBe('off');

        useDLCXSettingsStore.setState({ licenseKey: '' });
        expect(isDlcxWatchConfigured()).toBe(false);
        expect(resolveDlcxWatchIdleState()).toBe('notConfigured');
    });
});
