import { commands, type RawJson } from '@/platform/tauri/bindings';
import { resolveActingUserId } from '@/services/actingIdentityService';
import { isRecord } from '@/shared/utils/record';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import {
    resolveFavoritesTargetUserId,
    useFavoriteStore
} from '@/state/favoriteStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import { syncStartupServicesTask } from './startupServicesStatus';

type FavoriteBootstrapOptions = {
    userId?: string;
    endpoint?: string;
    currentUserSnapshot?: RawJson;
};
type FavoriteBootstrapResult = {
    userId: string;
    stale: boolean;
    count: number;
};
type ActiveFavoriteHydration = {
    promise: Promise<FavoriteBootstrapResult>;
    invalidated: boolean;
};

const activeHydrations = new Map<string, ActiveFavoriteHydration>();

function normalizeUserId(value: unknown) {
    return typeof value === 'string'
        ? value.trim()
        : String(value ?? '').trim();
}

function getDisplayName(user: Record<string, unknown> | null | undefined) {
    return (
        normalizeUserId(user?.displayName) ||
        normalizeUserId(user?.username) ||
        normalizeUserId(user?.id)
    );
}

function favoriteBootstrapKey(
    userId: string,
    endpoint = '',
    actingUserId: string | null = null
) {
    return `${userId}\u0000${endpoint}\u0000${actingUserId ?? ''}`;
}

/**
 * 结果是否仍然「对当前目标账号有效」。
 *
 * 判据是**请求时带的目标账号**（聚焦账号或会话账号）现在还是不是目标 ——
 * 不再用活跃 `currentUserId` 二次否决：聚焦非活跃账号时活跃账号本来就不同，
 * 旧判据会把副号的收藏结果整份当 stale 丢掉。
 * 聚焦切换 / 会话轮换 / 端点变更 / 登出仍然会让在途结果作废。
 */
function isCurrentFavoriteBootstrapTarget(userId: string, endpoint = '') {
    const runtimeState = useRuntimeStore.getState();
    const sessionState = useSessionStore.getState();

    return (
        resolveFavoritesTargetUserId() === userId &&
        runtimeState.auth.currentUserEndpoint === endpoint &&
        sessionState.isLoggedIn &&
        sessionState.sessionPhase === 'ready'
    );
}

async function runFavoriteBootstrap({
    userId,
    endpoint = '',
    currentUserSnapshot,
    actingUserId,
    isCurrentTarget
}: FavoriteBootstrapOptions & {
    actingUserId: string | null;
    isCurrentTarget: () => boolean;
}): Promise<FavoriteBootstrapResult> {
    const currentSnapshot = isRecord(currentUserSnapshot)
        ? currentUserSnapshot
        : null;
    const normalizedUserId = normalizeUserId(userId || currentSnapshot?.id);
    if (!normalizedUserId) {
        throw new Error(
            'Favorites hydration requires an authenticated user id.'
        );
    }

    const displayName = getDisplayName(currentSnapshot) || normalizedUserId;
    // 切身份（聚焦副号）时不能拿活跃账号的名册去映射副号的收藏好友：
    // 后端查不到就回退到收藏自身的 favoriteId（即好友 userId），这才是对的。
    const friendRosterById = actingUserId
        ? {}
        : useFriendRosterStore.getState().friendsById;

    useFavoriteStore
        .getState()
        .setFavoritesLoading(
            normalizedUserId,
            `Loading favorites baseline for ${displayName}.`
        );
    useSessionStore.getState().setFavoritesLoaded(false);
    useRuntimeStore
        .getState()
        .setStartupTask(
            'services',
            'running',
            `Loading favorites baseline for ${displayName}.`
        );

    const result = await commands.appSocialFavoritesBaselineGet(
        {
            userId: normalizedUserId,
            endpoint,
            currentUserSnapshot: currentSnapshot,
            friendRosterById
        },
        // 聚焦非活跃账号 → 后端以该账号的会话取收藏；null = 活跃会话（零回归）。
        actingUserId
    );
    const snapshot = result.snapshot;

    if (result.stale || !snapshot) {
        if (isCurrentTarget()) {
            throw new Error(
                `Favorites baseline was stale for ${normalizedUserId}.`
            );
        }

        return {
            userId: normalizedUserId,
            stale: true,
            count: result.count
        };
    }

    if (!isCurrentTarget()) {
        return {
            userId: normalizedUserId,
            stale: true,
            count: result.count
        };
    }

    useFavoriteStore.getState().setFavoritesSnapshot(snapshot);
    useSessionStore.getState().setFavoritesLoaded(true);
    syncStartupServicesTask([snapshot.detail]);

    return {
        userId: normalizedUserId,
        stale: false,
        count: result.count
    };
}

export function bootstrapFavorites(
    options: FavoriteBootstrapOptions
): Promise<FavoriteBootstrapResult> {
    const normalizedUserId = normalizeUserId(
        options.userId ||
            (isRecord(options.currentUserSnapshot)
                ? options.currentUserSnapshot.id
                : '')
    );
    const currentUserSnapshot = isRecord(options.currentUserSnapshot)
        ? options.currentUserSnapshot
        : null;

    if (!normalizedUserId || !currentUserSnapshot) {
        return Promise.reject(
            new Error('Favorites hydration requires an authenticated user id.')
        );
    }

    // 动作身份在**发起请求时**现算：聚焦非活跃账号 → 该账号；否则 null = 活跃会话。
    // 调用方不必各自再算一遍（少一处漏传就少一处「聚焦仍读活跃账号」）。
    const actingUserId = resolveActingUserId() ?? null;

    const activeKey = favoriteBootstrapKey(
        normalizedUserId,
        options.endpoint,
        actingUserId
    );
    const activeHydration = activeHydrations.get(activeKey);
    if (activeHydration && !activeHydration.invalidated) {
        return activeHydration.promise;
    }

    const hydration: ActiveFavoriteHydration = {
        promise: Promise.resolve({
            userId: normalizedUserId,
            stale: true,
            count: 0
        }),
        invalidated: false
    };
    const isCurrentTarget = () =>
        !hydration.invalidated &&
        isCurrentFavoriteBootstrapTarget(normalizedUserId, options.endpoint);
    const invalidateIfStale = () => {
        if (
            isCurrentFavoriteBootstrapTarget(normalizedUserId, options.endpoint)
        ) {
            return;
        }

        hydration.invalidated = true;
        if (activeHydrations.get(activeKey) === hydration) {
            activeHydrations.delete(activeKey);
        }
    };
    const unsubscribeSession = useSessionStore.subscribe(invalidateIfStale);
    const unsubscribeRuntime = useRuntimeStore.subscribe(invalidateIfStale);
    // 聚焦切换同样会让在途结果作废：旧账号的收藏不能落进新账号的 scope。
    const unsubscribeScope = useAccountScopeStore.subscribe(invalidateIfStale);
    const unsubscribeMultiAccount =
        useMultiAccountStore.subscribe(invalidateIfStale);
    const unsubscribeRegistry =
        useAccountRegistryStore.subscribe(invalidateIfStale);

    hydration.promise = runFavoriteBootstrap({
        ...options,
        userId: normalizedUserId,
        currentUserSnapshot,
        actingUserId,
        isCurrentTarget
    })
        .catch((error: unknown) => {
            if (isCurrentTarget()) {
                useRuntimeStore
                    .getState()
                    .setStartupTask(
                        'services',
                        'error',
                        error instanceof Error ? error.message : String(error)
                    );
                useFavoriteStore
                    .getState()
                    .setFavoritesError(
                        error instanceof Error ? error.message : String(error)
                    );
                useSessionStore.getState().setFavoritesLoaded(false);
            }

            throw error;
        })
        .finally(() => {
            unsubscribeSession();
            unsubscribeRuntime();
            unsubscribeScope();
            unsubscribeMultiAccount();
            unsubscribeRegistry();
            if (activeHydrations.get(activeKey) === hydration) {
                activeHydrations.delete(activeKey);
            }
        });

    activeHydrations.set(activeKey, hydration);
    return hydration.promise;
}
