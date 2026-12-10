// 云端共同好友回退服务测试：
// 触发条件（官方失败 + 无历史行 + 开关/卡密）、403/404 判定、隔离名单 fail-closed、
// 未配卡密零请求、失败不缓存（保持可重试）。

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appWebExecuteExternal: vi.fn()
    }
}));

import { commands } from '@/platform/tauri/bindings';
import { clearCloudObservationCache } from '@/services/dlcxUserCardData';
import {
    resetDLCXSettingsStoreForTests,
    useDLCXSettingsStore
} from '@/state/dlcxSettingsStore';

import {
    buildCloudMutualFallbackRows,
    clearCloudMutualFallbackCache,
    isOfficialMutualsUnavailable,
    loadCloudMutualFallback,
    selectCloudMutualFallbackEnabled,
    shouldLoadCloudMutualFallback
} from './dlcxMutualFallback';

const TARGET_ID = 'usr_target';
const FRIEND_ID = 'usr_friend';
const ISOLATED_ID = 'usr_isolated';

const execute = vi.mocked(commands.appWebExecuteExternal);

function configureStore({
    licenseKey = 'license-key',
    licenseStatus = 'ok' as
        | 'unknown'
        | 'checking'
        | 'ok'
        | 'invalid'
        | 'expired'
        | 'offline',
    enableTrace = true
}: {
    licenseKey?: string;
    licenseStatus?:
        | 'unknown'
        | 'checking'
        | 'ok'
        | 'invalid'
        | 'expired'
        | 'offline';
    enableTrace?: boolean;
} = {}) {
    resetDLCXSettingsStoreForTests();
    useDLCXSettingsStore.setState({
        licenseKey,
        licenseStatus,
        enableTrace,
        status: 'ready'
    });
}

function respond(data: unknown) {
    return { status: 200, data: JSON.stringify(data), raw: {} };
}

function requestUrls() {
    return execute.mock.calls.map((call) => String(call[0]?.url || ''));
}

describe('shouldLoadCloudMutualFallback', () => {
    it('never loads the cloud when the official request succeeded', () => {
        expect(
            shouldLoadCloudMutualFallback({
                officialSucceeded: true,
                historicalCount: 0,
                licenseKey: 'license-key',
                licenseStatus: 'ok'
            })
        ).toBe(false);
    });

    it('skips the cloud while a historical snapshot still has rows', () => {
        expect(
            shouldLoadCloudMutualFallback({
                officialSucceeded: false,
                historicalCount: 3,
                licenseKey: 'license-key',
                licenseStatus: 'ok'
            })
        ).toBe(false);
    });

    it('loads the cloud only for a failed official request with no history', () => {
        expect(
            shouldLoadCloudMutualFallback({
                officialSucceeded: false,
                historicalCount: 0,
                licenseKey: 'license-key',
                licenseStatus: 'ok'
            })
        ).toBe(true);
    });

    it('stays off without a usable license or with the trace switch off', () => {
        expect(
            shouldLoadCloudMutualFallback({
                officialSucceeded: false,
                historicalCount: 0,
                licenseKey: '',
                licenseStatus: 'ok'
            })
        ).toBe(false);
        expect(
            shouldLoadCloudMutualFallback({
                officialSucceeded: false,
                historicalCount: 0,
                licenseKey: 'license-key',
                licenseStatus: 'expired'
            })
        ).toBe(false);
        expect(
            shouldLoadCloudMutualFallback({
                officialSucceeded: false,
                historicalCount: 0,
                enableTrace: false,
                licenseKey: 'license-key',
                licenseStatus: 'ok'
            })
        ).toBe(false);
    });
});

describe('isOfficialMutualsUnavailable', () => {
    it('detects the backend 403/404 signal', () => {
        expect(
            isOfficialMutualsUnavailable(
                new Error(
                    'VRChat mutual friends request is unavailable (403 or 404).'
                )
            )
        ).toBe(true);
    });

    it('keeps ordinary network errors retryable', () => {
        expect(isOfficialMutualsUnavailable(new Error('network down'))).toBe(
            false
        );
    });
});

describe('selectCloudMutualFallbackEnabled', () => {
    it('requires both the trace switch and a usable license', () => {
        expect(
            selectCloudMutualFallbackEnabled({
                enableTrace: true,
                licenseKey: 'license-key',
                licenseStatus: 'ok'
            })
        ).toBe(true);
        expect(
            selectCloudMutualFallbackEnabled({
                enableTrace: false,
                licenseKey: 'license-key',
                licenseStatus: 'ok'
            })
        ).toBe(false);
        expect(
            selectCloudMutualFallbackEnabled({
                enableTrace: true,
                licenseKey: '  ',
                licenseStatus: 'ok'
            })
        ).toBe(false);
        expect(
            selectCloudMutualFallbackEnabled({
                enableTrace: true,
                licenseKey: 'license-key',
                licenseStatus: 'invalid'
            })
        ).toBe(false);
    });
});

describe('buildCloudMutualFallbackRows', () => {
    it('returns no rows when the isolation list is unknown', () => {
        expect(
            buildCloudMutualFallbackRows(
                {
                    results: [
                        {
                            other_id: FRIEND_ID,
                            display_name: 'Friend',
                            avatar_url: '',
                            instance_id: '',
                            co_seen_count: 2,
                            first_seen: '',
                            last_seen: '2026-01-01T00:00:00Z'
                        }
                    ]
                },
                TARGET_ID,
                null
            )
        ).toEqual([]);
    });

    it('drops isolated players, the target itself and duplicates', () => {
        const rows = buildCloudMutualFallbackRows(
            {
                results: [
                    {
                        other_id: FRIEND_ID,
                        display_name: 'Friend',
                        avatar_url: 'https://img.example/friend',
                        instance_id: '',
                        co_seen_count: 4,
                        first_seen: '',
                        last_seen: '2026-02-02T00:00:00Z'
                    },
                    { other_id: ISOLATED_ID },
                    { other_id: TARGET_ID },
                    { other_id: FRIEND_ID }
                ]
            },
            TARGET_ID,
            new Set([ISOLATED_ID])
        );

        expect(rows).toEqual([
            {
                id: FRIEND_ID,
                displayName: 'Friend',
                iconUrl: 'https://img.example/friend',
                coSeenCount: 4,
                lastSeen: '2026-02-02T00:00:00Z'
            }
        ]);
    });
});

describe('loadCloudMutualFallback', () => {
    beforeEach(() => {
        execute.mockReset();
        clearCloudMutualFallbackCache();
        clearCloudObservationCache();
        configureStore();
    });

    it('makes no cloud request at all without a license key', async () => {
        configureStore({ licenseKey: '' });

        await expect(loadCloudMutualFallback(TARGET_ID)).resolves.toEqual({
            state: 'disabled',
            rows: []
        });
        expect(execute).not.toHaveBeenCalled();
    });

    it('makes no cloud request when the trace switch is off', async () => {
        configureStore({ enableTrace: false });

        await expect(loadCloudMutualFallback(TARGET_ID)).resolves.toEqual({
            state: 'disabled',
            rows: []
        });
        expect(execute).not.toHaveBeenCalled();
    });

    it('fails closed when the isolation list cannot be read', async () => {
        execute.mockRejectedValue(new Error('isolated list offline'));

        await expect(loadCloudMutualFallback(TARGET_ID)).resolves.toEqual({
            state: 'unavailable',
            rows: []
        });
        // 名单不可知时连同处关系都不请求：一个云端行都不许泄漏。
        expect(requestUrls()).toEqual(['https://api.freegg.top/v1/isolated']);
    });

    it('returns isolated-filtered cloud rows and caches them', async () => {
        execute.mockImplementation(async (input) => {
            if (String(input.url).includes('/v1/isolated')) {
                return respond({ user_ids: [ISOLATED_ID] });
            }
            return respond({
                results: [
                    {
                        other_id: FRIEND_ID,
                        display_name: 'Cloud Friend',
                        avatar_url: 'https://img.example/cloud',
                        instance_id: 'wrld_x:1',
                        co_seen_count: 7,
                        first_seen: '2026-01-01T00:00:00Z',
                        last_seen: '2026-03-01T00:00:00Z'
                    },
                    { other_id: ISOLATED_ID, display_name: 'Hidden' }
                ]
            });
        });

        await expect(loadCloudMutualFallback(TARGET_ID)).resolves.toEqual({
            state: 'ready',
            rows: [
                {
                    id: FRIEND_ID,
                    displayName: 'Cloud Friend',
                    iconUrl: 'https://img.example/cloud',
                    coSeenCount: 7,
                    lastSeen: '2026-03-01T00:00:00Z'
                }
            ]
        });
        expect(requestUrls()).toEqual([
            'https://api.freegg.top/v1/isolated',
            `https://api.freegg.top/v1/connections/${TARGET_ID}?limit=50`
        ]);

        // 5 分钟 TTL 内复用结果，不重复打云端。
        await loadCloudMutualFallback(TARGET_ID);
        expect(requestUrls()).toHaveLength(2);
    });

    it('does not cache failures so the next attempt retries', async () => {
        execute.mockImplementation(async (input) => {
            if (String(input.url).includes('/v1/isolated')) {
                return respond({ user_ids: [] });
            }
            throw new Error('cloud offline');
        });

        await expect(loadCloudMutualFallback(TARGET_ID)).resolves.toEqual({
            state: 'unavailable',
            rows: []
        });
        await expect(loadCloudMutualFallback(TARGET_ID)).resolves.toEqual({
            state: 'unavailable',
            rows: []
        });
        expect(
            requestUrls().filter((url) => url.includes('/v1/connections/'))
        ).toHaveLength(2);
    });

    it('applies the requested limit for the friend-network predictions', async () => {
        execute.mockImplementation(async (input) => {
            if (String(input.url).includes('/v1/isolated')) {
                return respond({ user_ids: [] });
            }
            return respond({ results: [] });
        });

        await loadCloudMutualFallback(TARGET_ID, { limit: 200 });

        expect(requestUrls()).toContain(
            `https://api.freegg.top/v1/connections/${TARGET_ID}?limit=200`
        );
    });
});
