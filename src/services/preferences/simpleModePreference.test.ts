import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    appSystemCulture: vi.fn(),
    appLanguageChanged: vi.fn(),
    appRestartApplication: vi.fn(),
    appSetStartup: vi.fn(),
    appFeedPersistenceSetDisabled: vi.fn(),
    appGameLogPersistenceSetDisabled: vi.fn(),
    getRawValue: vi.fn(),
    getBool: vi.fn(),
    getString: vi.fn(),
    getInt: vi.fn(),
    getArray: vi.fn(),
    getObject: vi.fn(),
    setBool: vi.fn(),
    setString: vi.fn(),
    setInt: vi.fn(),
    setArray: vi.fn(),
    setMany: vi.fn(),
    setObject: vi.fn(),
    applyServerEntry: vi.fn(),
    storageGetString: vi.fn(),
    storageSetString: vi.fn(),
    publishPreferenceChanged: vi.fn(),
    configureRecentActionCooldown: vi.fn(),
    readRecentActionCooldown: vi.fn(),
    applyTrustColorClasses: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appSystemCulture: mocks.appSystemCulture,
        appLanguageChanged: mocks.appLanguageChanged,
        appRestartApplication: mocks.appRestartApplication,
        appSetStartup: mocks.appSetStartup,
        appFeedPersistenceSetDisabled: mocks.appFeedPersistenceSetDisabled,
        appGameLogPersistenceSetDisabled:
            mocks.appGameLogPersistenceSetDisabled,
        appSetTrayIconNotification: vi.fn(() => Promise.resolve()),
        appSetTaskbarOverlayNotification: vi.fn(() => Promise.resolve()),
        appNotificationActivityFiltersGet: () =>
            Promise.resolve({
                wrist: { version: 1, types: {} },
                vr: { version: 1, types: {} },
                hmd: { version: 1, types: {} },
                desktop: { version: 1, types: {} },
                webhook: { version: 1, types: {} },
                tts: { version: 1, types: {} },
                widget: { version: 1, types: {} }
            })
    }
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getRawValue: mocks.getRawValue,
        getBool: mocks.getBool,
        getString: mocks.getString,
        getInt: mocks.getInt,
        getArray: mocks.getArray,
        getObject: mocks.getObject,
        setBool: mocks.setBool,
        setString: mocks.setString,
        setInt: mocks.setInt,
        setArray: mocks.setArray,
        setMany: mocks.setMany,
        setObject: mocks.setObject,
        applyServerEntry: mocks.applyServerEntry
    }
}));

vi.mock('@/repositories/storageRepository', () => ({
    default: {
        getString: mocks.storageGetString,
        setString: mocks.storageSetString
    }
}));

vi.mock('@/shared/events/preferenceEvents', () => ({
    normalizePreferenceKey: (key: unknown) =>
        String(key || '')
            .replace(/^VRCX_/, '')
            .trim(),
    publishPreferenceChanged: mocks.publishPreferenceChanged
}));

vi.mock('../recentActionService', () => ({
    configureRecentActionCooldown: mocks.configureRecentActionCooldown,
    readRecentActionCooldown: mocks.readRecentActionCooldown
}));

vi.mock('../trustColorService', () => ({
    applyTrustColorClasses: mocks.applyTrustColorClasses
}));

vi.mock('../themeService', () => ({
    applyAppFontPreferences: vi.fn(),
    applyThemeColor: vi.fn(),
    applyThemeMode: vi.fn(),
    applyZoomLevel: vi.fn(),
    getCommunityThemeAppearanceThemeMode: vi.fn(),
    isCommunityThemeAppearanceControlled: vi.fn(() => false),
    normalizeAppCjkFontPack: (value: unknown) => String(value || 'noto'),
    normalizeAppFontFamily: (value: unknown) => String(value || 'geist'),
    normalizeZoomLevel: (value: unknown) => Number(value) || 100,
    resolveThemeColor: (value: unknown) => String(value || 'default')
}));

import {
    DEFAULT_PREFERENCES,
    normalizePreferenceSnapshot,
    usePreferencesStore
} from '@/state/preferencesStore';
import { useShellStore } from '@/state/shellStore';

import { setSimpleModePreference } from './preferenceGenericSetters';
import { loadPreferenceSnapshot } from './preferenceSnapshotLoader';

function installDocumentStub() {
    globalThis.document = {
        documentElement: {
            setAttribute: vi.fn(),
            classList: {
                add: vi.fn(),
                remove: vi.fn(),
                toggle: vi.fn(),
                contains: vi.fn(() => false)
            },
            style: {
                setProperty: vi.fn(),
                removeProperty: vi.fn()
            }
        }
    } as unknown as Document;
}

describe('simpleMode preference', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        installDocumentStub();
        usePreferencesStore.getState().hydratePreferences(DEFAULT_PREFERENCES);
        useShellStore.setState({
            locale: 'en',
            tableDensity: 'standard',
            notificationLayout: 'notification-center',
            navWidth: 240,
            rightSidebarOpen: true
        } as Partial<ReturnType<typeof useShellStore.getState>>);

        mocks.getRawValue.mockResolvedValue(null);
        mocks.getBool.mockImplementation((_key: string, fallback = false) =>
            Promise.resolve(Boolean(fallback))
        );
        mocks.getString.mockImplementation((_key: string, fallback = '') =>
            Promise.resolve(String(fallback ?? ''))
        );
        mocks.getInt.mockImplementation((_key: string, fallback = 0) =>
            Promise.resolve(Number(fallback))
        );
        mocks.getArray.mockImplementation((_key: string, fallback: unknown[]) =>
            Promise.resolve(fallback)
        );
        mocks.getObject.mockImplementation((_key: string, fallback: unknown) =>
            Promise.resolve(fallback)
        );
        mocks.setBool.mockResolvedValue(undefined);
        mocks.setString.mockResolvedValue(undefined);
        mocks.storageGetString.mockImplementation(
            (_key: string, fallback = '') =>
                Promise.resolve(String(fallback ?? ''))
        );
        mocks.appSystemCulture.mockResolvedValue('en-US');
    });

    it('defaults to false and normalizes stored values', () => {
        expect(DEFAULT_PREFERENCES.simpleMode).toBe(false);
        expect(normalizePreferenceSnapshot().simpleMode).toBe(false);
        expect(
            normalizePreferenceSnapshot({ simpleMode: true }).simpleMode
        ).toBe(true);
        expect(
            normalizePreferenceSnapshot({ simpleMode: 'true' }).simpleMode
        ).toBe(true);
        expect(
            normalizePreferenceSnapshot({ simpleMode: 'false' }).simpleMode
        ).toBe(false);
    });

    it('reads the persisted flag into the snapshot', async () => {
        mocks.getBool.mockImplementation((key: string, fallback = false) =>
            Promise.resolve(key === 'simpleMode' ? true : Boolean(fallback))
        );

        const snapshot = await loadPreferenceSnapshot();

        expect(mocks.getBool).toHaveBeenCalledWith('simpleMode', false);
        expect(snapshot.simpleMode).toBe(true);
        expect(usePreferencesStore.getState().simpleMode).toBe(true);
    });

    it('falls back to false when nothing is stored', async () => {
        const snapshot = await loadPreferenceSnapshot();

        expect(snapshot.simpleMode).toBe(false);
        expect(usePreferencesStore.getState().simpleMode).toBe(false);
    });

    it('switches the store before persisting and publishes the change', async () => {
        let resolveWrite: (() => void) | undefined;
        mocks.setBool.mockImplementation(
            () =>
                new Promise<void>((resolve) => {
                    resolveWrite = () => resolve();
                })
        );

        const pending = setSimpleModePreference(true);

        // 切换即时生效：落库还没完成，镜像已经更新。
        expect(usePreferencesStore.getState().simpleMode).toBe(true);
        expect(mocks.publishPreferenceChanged).toHaveBeenCalledWith(
            'simpleMode',
            true
        );
        expect(mocks.setBool).toHaveBeenCalledWith('simpleMode', true);

        resolveWrite?.();
        await expect(pending).resolves.toBe(true);
    });

    it('rolls the store back when persistence fails', async () => {
        usePreferencesStore
            .getState()
            .hydratePreferences({ ...DEFAULT_PREFERENCES, simpleMode: true });
        mocks.setBool.mockRejectedValueOnce(new Error('write failed'));

        await expect(setSimpleModePreference(false)).rejects.toThrow(
            'write failed'
        );

        expect(usePreferencesStore.getState().simpleMode).toBe(true);
        expect(mocks.publishPreferenceChanged).toHaveBeenLastCalledWith(
            'simpleMode',
            true
        );
    });
});
