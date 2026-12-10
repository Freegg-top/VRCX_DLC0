import { useCallback, useEffect, useState } from 'react';

import vrchatModerationRepository from '@/repositories/vrchatModerationRepository';
import { resolveActingUserId } from '@/services/actingIdentityService';
import { refreshModerationSync } from '@/services/moderationSyncService';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useOwnerDataScopeKey } from '@/state/ownerDataScope';
import { useRuntimeStore } from '@/state/runtimeStore';

import { useModerationAccountScope } from './moderationAccountScope';
import { buildModerationRows } from './moderationLocalRows';
import type {
    ModerationLoadStatus,
    ModerationRow
} from './moderationPageTypes';

type ModerationRowsOptions = {
    refreshKey?: string;
};

const NO_ACCOUNT_DETAIL =
    'No authenticated user is available for the moderation snapshot.';

function errorMessage(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * 玩家管理页的数据源。
 *
 * 主数据源 = 远端 `playerModerations` 刷新结果（`refreshModerationSync` 的
 * `rows`，八种类型全保留）；聚焦非活跃账号时带 actingUserId —— 远端请求走它的
 * 隔离客户端，行归属账号也是它。
 *
 * 远端刷新失败时**不清空页面**：回落到该账号的本地分表快照（block / mute 现状），
 * 并把失败原因写进 `detail`；本地读也失败才进 error。
 *
 * 聚焦切换要重新查询，否则页面会停在上一个账号的名单上。
 */
export function useModerationRows({
    refreshKey = ''
}: ModerationRowsOptions = {}) {
    const { viewUserId } = useModerationAccountScope();
    const currentEndpoint = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    const authUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const authDisplayName = useRuntimeStore(
        (state) => state.auth.currentUserDisplayName
    );
    const registryDisplayName = useAccountRegistryStore((state) =>
        viewUserId
            ? (state.accountsById[viewUserId]?.displayName?.trim() ?? '')
            : ''
    );
    const ownerScopeKey = useOwnerDataScopeKey();
    // 兜底行（本地快照）的归属账号 = 视角账号。
    const sourceDisplayName =
        registryDisplayName ||
        (viewUserId === authUserId ? authDisplayName : '');
    const [rows, setRows] = useState<ModerationRow[]>([]);
    const [loadStatus, setLoadStatus] = useState<ModerationLoadStatus>('idle');
    const [detail, setDetail] = useState('');
    const [refreshToken, setRefreshToken] = useState(0);

    const loadRows = useCallback(async () => {
        try {
            const response = await refreshModerationSync(
                { userId: viewUserId, endpoint: currentEndpoint },
                // 聚焦非活跃账号 → 以它的隔离客户端拉远端快照；否则主会话（null）。
                resolveActingUserId() ?? null
            );
            return { rows: response.rows, refreshError: null as unknown };
        } catch (error) {
            const entries =
                await vrchatModerationRepository.getAllLocalModerations(
                    viewUserId
                );
            return {
                rows: buildModerationRows(entries, {
                    sourceUserId: viewUserId,
                    sourceDisplayName
                }),
                refreshError: error
            };
        }
    }, [currentEndpoint, sourceDisplayName, viewUserId]);

    /** 重新刷新（删除行之后复用，不改加载态）。 */
    const reloadRows = useCallback(
        async () => (await loadRows()).rows,
        [loadRows]
    );

    useEffect(() => {
        let active = true;
        if (!viewUserId) {
            setRows([]);
            setLoadStatus('idle');
            setDetail(NO_ACCOUNT_DETAIL);
            return () => {
                active = false;
            };
        }
        setLoadStatus('running');
        setDetail('');
        loadRows()
            .then(({ rows: nextRows, refreshError }) => {
                if (!active) {
                    return;
                }
                setRows(nextRows);
                if (refreshError && !nextRows.length) {
                    setLoadStatus('error');
                    setDetail(
                        errorMessage(
                            refreshError,
                            'Failed to refresh the moderation snapshot.'
                        )
                    );
                    return;
                }
                setLoadStatus('ready');
                setDetail(
                    refreshError
                        ? errorMessage(
                              refreshError,
                              'Failed to refresh the moderation snapshot.'
                          )
                        : ''
                );
            })
            .catch((error: unknown) => {
                if (!active) {
                    return;
                }
                setRows([]);
                setLoadStatus('error');
                setDetail(
                    errorMessage(error, 'Failed to load the moderation list.')
                );
            });
        return () => {
            active = false;
        };
    }, [loadRows, ownerScopeKey, refreshKey, refreshToken, viewUserId]);

    function refresh() {
        setRefreshToken((value) => value + 1);
    }

    return {
        currentEndpoint,
        currentUserId: viewUserId,
        detail,
        loadStatus,
        refresh,
        reloadRows,
        rows,
        setDetail,
        setRows
    };
}
