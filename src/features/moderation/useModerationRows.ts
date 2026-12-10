import { useEffect, useState } from 'react';

import { refreshModerationSync } from '@/services/moderationSyncService';
import { useOwnerDataScopeKey } from '@/state/ownerDataScope';
import { useRuntimeStore } from '@/state/runtimeStore';

import type {
    ModerationLoadStatus,
    ModerationRow
} from './moderationPageTypes';

type ModerationRowsOptions = {
    refreshKey?: string;
};

export function useModerationRows({
    refreshKey = ''
}: ModerationRowsOptions = {}) {
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const currentEndpoint = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    // 范围（聚焦 / 聚合）切换要重新查询：仓储层按范围决定查哪些账号，
    // 页面不重查就会停在上一个范围的名单上。
    const ownerScopeKey = useOwnerDataScopeKey();
    const [rows, setRows] = useState<ModerationRow[]>([]);
    const [loadStatus, setLoadStatus] = useState<ModerationLoadStatus>('idle');
    const [detail, setDetail] = useState('');
    const [refreshToken, setRefreshToken] = useState(0);

    useEffect(() => {
        let active = true;
        if (!currentUserId) {
            setRows([]);
            setLoadStatus('idle');
            setDetail(
                'No authenticated user is available for the moderation snapshot.'
            );
            return () => {
                active = false;
            };
        }
        setLoadStatus('running');
        setDetail('');
        refreshModerationSync({
            userId: currentUserId,
            endpoint: currentEndpoint
        })
            .then((response) => {
                if (!active) {
                    return;
                }
                setRows(response.rows);
                setLoadStatus('ready');
                setDetail('');
            })
            .catch(() => {
                if (!active) {
                    return;
                }
                setRows([]);
                setLoadStatus('error');
                setDetail('');
            });
        return () => {
            active = false;
        };
    }, [
        currentEndpoint,
        currentUserId,
        ownerScopeKey,
        refreshKey,
        refreshToken
    ]);

    function refresh() {
        setRefreshToken((value) => value + 1);
    }

    return {
        currentEndpoint,
        currentUserId,
        detail,
        loadStatus,
        refresh,
        rows,
        setDetail,
        setRows
    };
}
