import { useCallback, useEffect, useRef, useState } from 'react';

import { commands } from '../../../bindings';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from '../../../runtime/mobileHost';

/**
 * 设置区块共用的「配置键读写」模型（通知补全 + 社交两个区块都用这一份）。
 *
 * 口径与桌面 `configRepository` 完全一致：
 * - 键归一：`VRCX_xxx` / `xxx` → configs 表里的 `config:vrcx_<全小写>`；
 * - 布尔落 `'true'` / `'false'`，整型落十进制字符串，字符串原样落；
 * - 缺键 / 值为 `'undefined'` 一律按默认值算（桌面 `getRawValue` 同口径）。
 *
 * 写入走乐观更新：先改界面镜像，再落库；失败时回滚到改动前的值并留下一条
 * 「本地化文案 + 可展开详情」的失败提示，绝不让界面停在「看起来改成功了」。
 */

export type MobileConfigValues = Map<string, string>;

export type MobileConfigStatus = 'loading' | 'ready' | 'error' | 'unavailable';

export type MobileConfigSaveFailure = {
    /** 失败的那次写入用的配置键（未归一的名字）。 */
    key: string;
    detail: string;
};

/**
 * 一次写入的结果：
 * - `saved`：已落库；
 * - `failed`：落库失败，界面已经回滚到改动前的值；
 * - `skipped`：上一次写入还没结束，这次直接被忽略（什么都没写，调用方应保留草稿）。
 */
export type MobileConfigCommitResult = 'saved' | 'failed' | 'skipped';

/** `VRCX_xxx` / `xxx` / `config:xxx` → 后端 configs 表里的 `config:vrcx_xxx`（全小写）。 */
export function toMobileConfigDbKey(key: string): string {
    const trimmed = String(key ?? '').trim();
    if (trimmed.startsWith('config:')) {
        return `config:${trimmed.slice(7).toLowerCase()}`;
    }
    const stripped = trimmed.startsWith('VRCX_') ? trimmed.slice(5) : trimmed;
    return `config:vrcx_${stripped.toLowerCase()}`;
}

function readRaw(values: MobileConfigValues, key: string): string | undefined {
    const raw = values.get(toMobileConfigDbKey(key));
    return raw === undefined || raw === 'undefined' ? undefined : raw;
}

export function readMobileConfigBool(
    values: MobileConfigValues,
    key: string,
    fallback: boolean
): boolean {
    const raw = readRaw(values, key);
    return raw === undefined ? fallback : raw === 'true';
}

export function readMobileConfigString(
    values: MobileConfigValues,
    key: string,
    fallback: string
): string {
    const raw = readRaw(values, key);
    return raw === undefined ? fallback : raw;
}

export function readMobileConfigInt(
    values: MobileConfigValues,
    key: string,
    fallback: number
): number {
    const raw = readRaw(values, key);
    if (raw === undefined) {
        return fallback;
    }
    const parsed = Number.parseInt(raw.trim(), 10);
    return Number.isFinite(parsed) ? parsed : fallback;
}

export function useMobileConfigSettings() {
    const [status, setStatus] = useState<MobileConfigStatus>(() =>
        isMobileHostAvailable() ? 'loading' : 'unavailable'
    );
    const [values, setValues] = useState<MobileConfigValues>(
        () => new Map<string, string>()
    );
    const [loadError, setLoadError] = useState<string | null>(null);
    const [savingKey, setSavingKey] = useState<string | null>(null);
    const [saveFailure, setSaveFailure] =
        useState<MobileConfigSaveFailure | null>(null);
    const valuesRef = useRef<MobileConfigValues>(new Map<string, string>());
    /** 同一时刻只允许一次写入：写入期间所有控件都是禁用的，这里再兜一层。 */
    const inFlightRef = useRef(false);
    const mountedRef = useRef(true);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const applyValues = useCallback((next: MobileConfigValues) => {
        valuesRef.current = next;
        if (mountedRef.current) {
            setValues(next);
        }
    }, []);

    const reload = useCallback(async () => {
        if (!isMobileHostAvailable()) {
            setStatus('unavailable');
            return;
        }
        setStatus('loading');
        setLoadError(null);
        // 重新整份读了一遍：上一次写入的失败提示已经过时。
        setSaveFailure(null);
        try {
            const rows = await commands.appConfigListValues();
            const next = new Map<string, string>();
            for (const row of rows ?? []) {
                next.set(String(row?.key ?? ''), String(row?.value ?? ''));
            }
            applyValues(next);
            if (mountedRef.current) {
                setStatus('ready');
            }
        } catch (error) {
            if (mountedRef.current) {
                setLoadError(describeMobileCommandError(error));
                setStatus('error');
            }
        }
    }, [applyValues]);

    useEffect(() => {
        void reload();
    }, [reload]);

    /**
     * 写一个配置键（界面先乐观更新，失败回滚）。
     *
     * @returns `saved` / `failed`（已回滚）/ `skipped`（上一次写入还没结束）。
     */
    const commit = useCallback(
        async (
            key: string,
            value: string
        ): Promise<MobileConfigCommitResult> => {
            if (inFlightRef.current) {
                return 'skipped';
            }
            inFlightRef.current = true;
            const dbKey = toMobileConfigDbKey(key);
            const previous = valuesRef.current.get(dbKey);
            const optimistic = new Map(valuesRef.current);
            optimistic.set(dbKey, value);
            applyValues(optimistic);
            setSavingKey(key);
            setSaveFailure(null);
            try {
                await commands.appConfigSetValues([{ key: dbKey, value }]);
                return 'saved';
            } catch (error) {
                const rollback = new Map(valuesRef.current);
                if (previous === undefined) {
                    rollback.delete(dbKey);
                } else {
                    rollback.set(dbKey, previous);
                }
                applyValues(rollback);
                if (mountedRef.current) {
                    setSaveFailure({
                        key,
                        detail: describeMobileCommandError(error)
                    });
                }
                return 'failed';
            } finally {
                inFlightRef.current = false;
                if (mountedRef.current) {
                    setSavingKey(null);
                }
            }
        },
        [applyValues]
    );

    return {
        status,
        values,
        loadError,
        savingKey,
        saveFailure,
        reload,
        commit
    };
}
