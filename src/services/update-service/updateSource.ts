import { useCallback, useEffect, useState } from 'react';

import type { AppUpdateSource } from '@/platform/tauri/bindings';
import configRepository from '@/repositories/configRepository';
import {
    onPreferenceChanged,
    publishPreferenceChanged
} from '@/shared/events/preferenceEvents';

/**
 * 更新下载源。
 *
 * - `s3`：本站源（默认，国内直连，约 5 分钟）
 * - `github`：GitHub 源（需代理，速度更快）
 *
 * 落库走 `configRepository`（DB 键 `config:vrcx_updatesource`），写回后广播
 * `vrcx:preference-changed`，让更新对话框 / 更新日志对话框 / 设置页保持同步。
 * 失败**不自动换源**：由用户在对话框里手动切。
 */
export const UPDATE_SOURCE_CONFIG_KEY = 'updateSource';

/**
 * 老版 VRCX-DLC 的同一个偏好（从旧库迁过来的键）。
 *
 * 新键没写过时用它做一次性迁移：读到旧值就写回新键，之后不再读旧键。
 */
export const LEGACY_UPDATE_SOURCE_CONFIG_KEY = 'VRCX_dlcx_updateSource';

export type UpdateSource = AppUpdateSource;

export const DEFAULT_UPDATE_SOURCE: UpdateSource = 's3';

export function normalizeUpdateSource(value: unknown): UpdateSource {
    return String(value ?? '')
        .trim()
        .toLowerCase() === 'github'
        ? 'github'
        : 's3';
}

export async function loadUpdateSource(): Promise<UpdateSource> {
    try {
        const stored = await configRepository.getString(
            UPDATE_SOURCE_CONFIG_KEY,
            ''
        );
        if (String(stored ?? '').trim()) {
            return normalizeUpdateSource(stored);
        }

        const legacy = await configRepository.getString(
            LEGACY_UPDATE_SOURCE_CONFIG_KEY,
            ''
        );
        if (String(legacy ?? '').trim()) {
            const migrated = normalizeUpdateSource(legacy);
            // 一次性迁移：写回新键，后端只认新键。
            await configRepository.setString(
                UPDATE_SOURCE_CONFIG_KEY,
                migrated
            );
            publishPreferenceChanged(UPDATE_SOURCE_CONFIG_KEY, migrated);
            return migrated;
        }

        return DEFAULT_UPDATE_SOURCE;
    } catch (error) {
        console.debug('[update-source] read preference failed:', error);
        return DEFAULT_UPDATE_SOURCE;
    }
}

/**
 * 先落库、再广播。
 *
 * 顺序很重要：对话框的「重新检查」挂在 `updateSource` 上，如果先广播/先改本地状态，
 * 后端可能在配置写进库之前就按旧源去取清单，界面会显示成「实际来源：<旧源>」。
 */
export async function saveUpdateSource(source: UpdateSource): Promise<void> {
    await configRepository.setString(UPDATE_SOURCE_CONFIG_KEY, source);
    publishPreferenceChanged(UPDATE_SOURCE_CONFIG_KEY, source);
}

export type UpdateSourceSetter = (source: UpdateSource) => void;

export function useUpdateSource(): [UpdateSource, UpdateSourceSetter] {
    const [source, setSource] = useState<UpdateSource>(DEFAULT_UPDATE_SOURCE);

    useEffect(() => {
        let active = true;
        loadUpdateSource()
            .then((next) => {
                if (active) {
                    setSource(next);
                }
            })
            .catch((error) => {
                console.debug('[update-source] read preference failed:', error);
            });
        const unsubscribe = onPreferenceChanged(
            UPDATE_SOURCE_CONFIG_KEY,
            (next) => {
                if (active && typeof next === 'string') {
                    setSource(normalizeUpdateSource(next));
                }
            }
        );
        return () => {
            active = false;
            unsubscribe();
        };
    }, []);

    const setPreference = useCallback((next: UpdateSource) => {
        // 不做乐观更新：本地状态等落库后的广播来改，
        // 这样挂在 `updateSource` 上的「重新检查」一定发生在配置写进库之后。
        void saveUpdateSource(next).catch((error) => {
            console.debug('[update-source] save preference failed:', error);
        });
    }, []);

    return [source, setPreference];
}
