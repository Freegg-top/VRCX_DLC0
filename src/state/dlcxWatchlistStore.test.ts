import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: vi.fn(),
        setString: vi.fn()
    }
}));

import configRepository from '@/repositories/configRepository';

import {
    DLCX_WATCHLIST_CONFIG_KEY,
    normalizeWatchId,
    parseWatchlistIds,
    resetDLCXWatchlistStoreForTests,
    useDLCXWatchlistStore
} from './dlcxWatchlistStore';

const mocks = {
    getString: vi.mocked(configRepository.getString),
    setString: vi.mocked(configRepository.setString)
};

function storedConfig(values: Record<string, string>) {
    mocks.getString.mockImplementation(
        (key: string, defaultValue: unknown = '') =>
            Promise.resolve(values[key] ?? String(defaultValue ?? ''))
    );
}

describe('dlcxWatchlistStore', () => {
    beforeEach(() => {
        mocks.getString.mockReset();
        mocks.setString.mockReset().mockResolvedValue(null);
        resetDLCXWatchlistStoreForTests();
    });

    it('normalizes ids the same way as the legacy store', () => {
        expect(normalizeWatchId(' USR_ABC-1 ')).toBe('usr_abc-1');
        expect(normalizeWatchId('usr_')).toBe('');
        expect(normalizeWatchId('alice')).toBe('');
        expect(normalizeWatchId(null)).toBe('');
    });

    it('parses the legacy flat array and drops invalid entries', () => {
        expect(
            parseWatchlistIds('["usr_abc","USR_DEF","nope","usr_abc"]')
        ).toEqual(['usr_abc', 'usr_def']);
        expect(parseWatchlistIds('{"a":1}')).toEqual([]);
        expect(parseWatchlistIds('not json')).toEqual([]);
        expect(parseWatchlistIds(undefined)).toEqual([]);
    });

    it('loads the cloud watchlist from the legacy config key', async () => {
        storedConfig({
            [DLCX_WATCHLIST_CONFIG_KEY]: '["usr_abc","usr_def"]'
        });

        await useDLCXWatchlistStore.getState().ensureLoaded();
        const state = useDLCXWatchlistStore.getState();

        expect(state.status).toBe('ready');
        expect(state.watchlist).toEqual(['usr_abc', 'usr_def']);
        expect(mocks.getString).toHaveBeenCalledWith(
            DLCX_WATCHLIST_CONFIG_KEY,
            '[]'
        );
    });

    it('keeps an empty list when the config read fails', async () => {
        mocks.getString.mockRejectedValue(new Error('read failed'));

        await useDLCXWatchlistStore.getState().ensureLoaded();

        expect(useDLCXWatchlistStore.getState().status).toBe('ready');
        expect(useDLCXWatchlistStore.getState().watchlist).toEqual([]);
    });

    it('adds an id and persists a flat string array', async () => {
        storedConfig({ [DLCX_WATCHLIST_CONFIG_KEY]: '["usr_abc"]' });
        await useDLCXWatchlistStore.getState().ensureLoaded();

        const added = await useDLCXWatchlistStore
            .getState()
            .addWatch('USR_DEF');

        expect(added).toBe(true);
        expect(useDLCXWatchlistStore.getState().watchlist).toEqual([
            'usr_abc',
            'usr_def'
        ]);
        expect(mocks.setString).toHaveBeenCalledWith(
            DLCX_WATCHLIST_CONFIG_KEY,
            '["usr_abc","usr_def"]'
        );
    });

    it('rejects duplicates and invalid ids without writing', async () => {
        storedConfig({ [DLCX_WATCHLIST_CONFIG_KEY]: '["usr_abc"]' });
        await useDLCXWatchlistStore.getState().ensureLoaded();

        expect(await useDLCXWatchlistStore.getState().addWatch('usr_abc')).toBe(
            false
        );
        expect(await useDLCXWatchlistStore.getState().addWatch('alice')).toBe(
            false
        );
        expect(mocks.setString).not.toHaveBeenCalled();
    });

    it('removes an id and persists the remaining list', async () => {
        storedConfig({
            [DLCX_WATCHLIST_CONFIG_KEY]: '["usr_abc","usr_def"]'
        });
        await useDLCXWatchlistStore.getState().ensureLoaded();

        expect(
            await useDLCXWatchlistStore.getState().removeWatch('USR_ABC')
        ).toBe(true);
        expect(useDLCXWatchlistStore.getState().watchlist).toEqual(['usr_def']);
        expect(mocks.setString).toHaveBeenCalledWith(
            DLCX_WATCHLIST_CONFIG_KEY,
            '["usr_def"]'
        );
        expect(
            await useDLCXWatchlistStore.getState().removeWatch('usr_zzz')
        ).toBe(false);
    });

    it('serializes concurrent writes so no id is lost', async () => {
        storedConfig({ [DLCX_WATCHLIST_CONFIG_KEY]: '[]' });
        await useDLCXWatchlistStore.getState().ensureLoaded();

        const store = useDLCXWatchlistStore.getState();
        await Promise.all([store.addWatch('usr_a'), store.addWatch('usr_b')]);

        expect(useDLCXWatchlistStore.getState().watchlist).toEqual([
            'usr_a',
            'usr_b'
        ]);
    });

    it('keeps the previous list when persisting fails', async () => {
        storedConfig({ [DLCX_WATCHLIST_CONFIG_KEY]: '["usr_abc"]' });
        await useDLCXWatchlistStore.getState().ensureLoaded();
        mocks.setString.mockRejectedValue(new Error('write failed'));

        await expect(
            useDLCXWatchlistStore.getState().addWatch('usr_def')
        ).rejects.toThrow('write failed');
        expect(useDLCXWatchlistStore.getState().watchlist).toEqual(['usr_abc']);
    });
});
