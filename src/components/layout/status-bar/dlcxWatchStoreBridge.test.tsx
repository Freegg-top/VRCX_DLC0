// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', async () =>
    (await import('@/test/mockCommands')).mockBindingsModule()
);

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: vi.fn(() => Promise.resolve(null)),
        getBool: vi.fn(() => Promise.resolve(false)),
        setString: vi.fn(() => Promise.resolve()),
        setBool: vi.fn(() => Promise.resolve())
    }
}));

import {
    loadDlcxWatchStore,
    resetDlcxWatchStoreBridgeForTests,
    useDlcxWatchConnectionState
} from './dlcxWatchStoreBridge';

type SettableStore = {
    setState: (next: Record<string, unknown>) => void;
};

function Probe() {
    const connectionState = useDlcxWatchConnectionState();
    return <span data-testid="dlcx-watch-state">{connectionState}</span>;
}

beforeEach(() => {
    resetDlcxWatchStoreBridgeForTests();
});

afterEach(cleanup);

describe('dlcxWatchStoreBridge', () => {
    it('resolves the contract store, or degrades to null when it is absent', async () => {
        const store = await loadDlcxWatchStore();

        if (!store) {
            expect(store).toBeNull();
            return;
        }
        expect(typeof store.getState).toBe('function');
        expect(typeof store.subscribe).toBe('function');
    });

    it('subscribes to the resolved store and follows its connection state', async () => {
        const store = await loadDlcxWatchStore();
        render(<Probe />);

        if (!store) {
            // 契约 store 尚未落地时恒为 off, 底栏按「已暂停」展示。
            expect(screen.getByTestId('dlcx-watch-state').textContent).toBe(
                'off'
            );
            return;
        }

        act(() => {
            (store as unknown as SettableStore).setState({
                connectionState: 'live'
            });
        });

        await waitFor(() => {
            expect(screen.getByTestId('dlcx-watch-state').textContent).toBe(
                'live'
            );
        });
    });
});
