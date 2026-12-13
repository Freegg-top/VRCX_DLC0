// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import type { PropsWithChildren, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { STATUS_BAR_CONFIG_KEYS } from '@/repositories/configKeys';
import {
    DEFAULT_PREFERENCES,
    usePreferencesStore
} from '@/state/preferencesStore';

const mocks = vi.hoisted(() => ({
    getString: vi.fn(),
    setString: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', async () =>
    (await import('@/test/mockCommands')).mockBindingsModule()
);

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: mocks.getString,
        getBool: vi.fn(() => Promise.resolve(false)),
        setString: mocks.setString,
        setBool: vi.fn(() => Promise.resolve())
    }
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn(), close: vi.fn() }
}));

vi.mock('@/services/preferencesService', () => ({
    loadPreferenceSnapshot: vi.fn(() => Promise.resolve())
}));

vi.mock('@/ui/shadcn/tooltip', () => ({
    Tooltip: ({ children }: PropsWithChildren) => <>{children}</>,
    TooltipContent: ({ children }: PropsWithChildren) => (
        <div role="tooltip">{children}</div>
    ),
    TooltipTrigger: ({ render }: { render?: ReactNode }) => <>{render}</>
}));

// 底栏各段全部换成带 testid 的桩，便于断言「哪些段在」。
function segmentStub(name: string) {
    return () => <span data-testid={name} />;
}

vi.mock('./status-bar/BackgroundModeButton', () => ({
    BackgroundModeButton: segmentStub('background-mode')
}));
vi.mock('./status-bar/ChatboxToggle', () => ({
    ChatboxToggle: segmentStub('chatbox')
}));
vi.mock('./status-bar/DesktopWidgetToggle', () => ({
    DesktopWidgetToggle: segmentStub('desktop-widget')
}));
vi.mock('./status-bar/DoNotDisturbMenu', () => ({
    DoNotDisturbMenu: segmentStub('do-not-disturb')
}));
vi.mock('./status-bar/GameIsolationToggle', () => ({
    GameIsolationToggle: segmentStub('game-isolation')
}));
vi.mock('./status-bar/OfflineRecordIndicator', () => ({
    OfflineRecordIndicator: segmentStub('offline-record')
}));
vi.mock('./status-bar/DlcxSegment', () => ({
    DlcxSegment: segmentStub('dlcx')
}));
vi.mock('./status-bar/NowPlayingSegment', () => ({
    NowPlayingSegment: segmentStub('now-playing')
}));
vi.mock('./status-bar/ProxySegment', () => ({
    ProxySegment: segmentStub('proxy')
}));
vi.mock('./status-bar/ConnectionSegments', () => ({
    ServersSegment: segmentStub('servers'),
    RealtimeConnectionSegment: segmentStub('websocket')
}));
vi.mock('./status-bar/GameSegments', () => ({
    VrchatSegment: segmentStub('vrchat'),
    SteamVrSegment: segmentStub('steamvr'),
    InstanceQueueSegment: segmentStub('instance-queue')
}));
vi.mock('./status-bar/TimeSegments', () => ({
    ClocksSegment: segmentStub('clocks'),
    AppUptimeSegment: segmentStub('uptime')
}));
vi.mock('./status-bar/ZoomSegment', () => ({
    ZoomSegment: segmentStub('zoom'),
    ZoomLevelQueueSync: () => null
}));
vi.mock('./status-bar/BackgroundTaskSegments', () => ({
    DataDirMigrationSegment: segmentStub('task-data-dir'),
    ProfileBackupSegment: segmentStub('task-profile-backup'),
    WorldCollectionImportSegment: segmentStub('task-world-collection'),
    FriendProfileLoadSegment: segmentStub('task-friend-profile'),
    MutualGraphSegment: segmentStub('task-mutual-graph'),
    MutualGraphRunToasts: () => null
}));

import {
    AppStatusBar,
    resolveStatusBarVisibility,
    SIMPLE_MODE_STATUS_BAR_VISIBILITY
} from './AppStatusBar';

const SAVED_VISIBILITY = {
    vrchat: true,
    steamvr: true,
    proxy: true,
    ws: true,
    instanceQueue: true,
    nowPlaying: true,
    uptime: true,
    zoom: true,
    clocks: true,
    servers: true,
    dlcx: true
};

const KEPT_SEGMENTS = [
    'vrchat',
    'websocket',
    'proxy',
    'do-not-disturb',
    'task-data-dir',
    'task-profile-backup',
    'task-world-collection',
    'task-friend-profile',
    'task-mutual-graph'
];

const HIDDEN_SEGMENTS = [
    'servers',
    'dlcx',
    'steamvr',
    'instance-queue',
    'now-playing',
    'clocks',
    'zoom',
    'uptime',
    'desktop-widget',
    'offline-record',
    'chatbox',
    'game-isolation',
    'background-mode'
];

function setSimpleMode(simpleMode: boolean) {
    usePreferencesStore
        .getState()
        .hydratePreferences({ ...DEFAULT_PREFERENCES, simpleMode });
}

beforeEach(() => {
    mocks.getString.mockReset();
    mocks.setString.mockReset();
    mocks.getString.mockImplementation((key: string) =>
        Promise.resolve(
            key === STATUS_BAR_CONFIG_KEYS.visibility
                ? JSON.stringify(SAVED_VISIBILITY)
                : null
        )
    );
    mocks.setString.mockResolvedValue(undefined);
});

afterEach(() => {
    cleanup();
});

describe('status bar simple mode', () => {
    it('overrides visibility only while simple mode is on', () => {
        const saved = { ...SAVED_VISIBILITY };
        const snapshot = { ...saved };

        expect(resolveStatusBarVisibility(saved, false)).toBe(saved);
        expect(resolveStatusBarVisibility(saved, true)).toBe(
            SIMPLE_MODE_STATUS_BAR_VISIBILITY
        );
        // 保存值不被改写。
        expect(saved).toEqual(snapshot);
        expect(SIMPLE_MODE_STATUS_BAR_VISIBILITY).toMatchObject({
            vrchat: true,
            ws: true,
            proxy: true
        });
    });

    it('keeps only the core segments and never persists the override', async () => {
        setSimpleMode(true);
        render(<AppStatusBar />);
        await act(async () => {});

        for (const testId of KEPT_SEGMENTS) {
            expect(screen.queryByTestId(testId)).not.toBeNull();
        }
        for (const testId of HIDDEN_SEGMENTS) {
            expect(screen.queryByTestId(testId)).toBeNull();
        }

        // 临时覆盖不落库：visibility / dlcxVisibility 都没被写。
        expect(mocks.setString).not.toHaveBeenCalledWith(
            STATUS_BAR_CONFIG_KEYS.visibility,
            expect.anything()
        );
        expect(mocks.setString).not.toHaveBeenCalledWith(
            STATUS_BAR_CONFIG_KEYS.dlcxVisibility,
            expect.anything()
        );
        expect(mocks.setString).not.toHaveBeenCalled();
    });

    it('shows every segment again in full mode', async () => {
        setSimpleMode(false);
        render(<AppStatusBar />);
        await act(async () => {});

        for (const testId of [...KEPT_SEGMENTS, ...HIDDEN_SEGMENTS]) {
            expect(screen.queryByTestId(testId)).not.toBeNull();
        }
    });

    it('applies the same rules in sidebar window mode', async () => {
        setSimpleMode(true);
        render(<AppStatusBar sidebarWindowMode />);
        await act(async () => {});

        expect(screen.queryByTestId('websocket')).not.toBeNull();
        expect(screen.queryByTestId('do-not-disturb')).not.toBeNull();
        expect(screen.queryByTestId('servers')).toBeNull();
        expect(screen.queryByTestId('desktop-widget')).toBeNull();
        expect(screen.queryByTestId('chatbox')).toBeNull();
    });
});
