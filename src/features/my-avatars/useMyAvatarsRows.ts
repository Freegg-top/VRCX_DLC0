import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { userFacingErrorMessage } from '@/lib/errorDisplay';
import myAvatarRepository from '@/repositories/myAvatarRepository';
import vrchatEconomyRepository from '@/repositories/vrchatEconomyRepository';
import { resolveActingUserId } from '@/services/actingIdentityService';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import type {
    MyAvatarRow,
    MyAvatarsLoadStatus,
    MyAvatarsSource
} from './myAvatarsTypes';

/**
 * 动作身份（聚焦账号）的响应式读取。
 *
 * `resolveActingUserId()` 是命令式的（现读三个 store + 会话态镜像），
 * 这里订阅它依赖的 store：聚焦切换 / 会话轮换 / 总开关与账号数变化都会触发重渲染，
 * 重渲染时重新求值，从而让下面的读取重新发起，而不是继续用上一个账号的行。
 * 订阅值本身不参与计算，作用只是把 store 变化变成一次重渲染。
 */
function useActingUserId() {
    useAccountScopeStore((state) => state.focusedUserId);
    useMultiAccountStore((state) => state.enabled);
    useAccountRegistryStore((state) => state.accounts.length);
    useRuntimeSessionStateStore((state) => state);
    return resolveActingUserId();
}

export function useMyAvatarsRows(source: MyAvatarsSource) {
    const { t } = useTranslation();
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const currentEndpoint = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    const actingUserId = useActingUserId();
    // 读的是哪个账号：聚焦副号 → 副号；未切身份时就是提供会话的账号
    // （聚合态整页被门控，这里不会拿「活跃账号」当特权身份去读）。
    const scopedUserId = actingUserId ?? currentUserId;
    const currentAvatarId = useRuntimeStore((state) =>
        source === 'own' && !actingUserId
            ? state.auth.currentUserSnapshot?.currentAvatar || ''
            : ''
    );
    const previousAvatarSwapTime = useRuntimeStore((state) =>
        source === 'own' && !actingUserId
            ? Number(state.auth.currentUserSnapshot?.$previousAvatarSwapTime) ||
              0
            : 0
    );
    const requestIdRef = useRef(0);
    const [avatars, setAvatars] = useState<MyAvatarRow[]>([]);
    const [loadStatus, setLoadStatus] = useState<MyAvatarsLoadStatus>('idle');
    const [detail, setDetail] = useState('');
    const [refreshToken, setRefreshToken] = useState(0);

    useEffect(() => {
        const requestId = requestIdRef.current + 1;
        requestIdRef.current = requestId;
        if (!scopedUserId) {
            setAvatars([]);
            setLoadStatus('idle');
            setDetail(
                t(
                    'view.my_avatars.empty.no_authenticated_user_is_available_for_the_avatar_inventory'
                )
            );
            return;
        }
        setLoadStatus('running');
        setDetail('');
        // 切身份时不能用会话账号的「当前模型 / 上次换模时间」：
        // 那是另一个账号的实时穿戴数据，喂给副号会把时长算到副号头上。
        const request: Promise<MyAvatarRow[]> =
            source === 'licensed'
                ? vrchatEconomyRepository
                      .getLicensedAvatars({
                          userId: scopedUserId,
                          force: refreshToken > 0
                      })
                      .then((rows) =>
                          rows.map((row) => ({ ...row, $licensed: true }))
                      )
                : myAvatarRepository.getMyAvatars({
                      currentAvatarId,
                      previousAvatarSwapTime
                  });
        request
            .then((nextAvatars) => {
                if (requestIdRef.current !== requestId) {
                    return;
                }
                setAvatars(Array.isArray(nextAvatars) ? nextAvatars : []);
                setLoadStatus('ready');
                setDetail('');
            })
            .catch((error: unknown) => {
                if (requestIdRef.current !== requestId) {
                    return;
                }
                console.warn('Avatar inventory failed to load:', error);
                setAvatars([]);
                setLoadStatus('error');
                setDetail(
                    userFacingErrorMessage(
                        error,
                        t(
                            'view.my_avatars.error.avatar_inventory_failed_to_load'
                        )
                    )
                );
            });
    }, [
        actingUserId,
        currentAvatarId,
        currentEndpoint,
        previousAvatarSwapTime,
        refreshToken,
        scopedUserId,
        source,
        t
    ]);

    function refresh() {
        setRefreshToken((value) => value + 1);
    }

    return {
        avatars,
        detail,
        loadStatus,
        refresh,
        setAvatars,
        setDetail
    };
}
