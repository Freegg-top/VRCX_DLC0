import {
    commands,
    type SocialUnfriendBatchItemResult,
    type SocialUnfriendBatchResult
} from '@/platform/tauri/bindings';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import { resolveActingUserId } from '@/services/actingIdentityService';
import { signalFriendLogChanged } from '@/services/friendLogMutationService';
import { useRuntimeStore } from '@/state/runtimeStore';

type FriendLike = {
    id?: string;
    displayName?: string;
};
type DeleteFriendOptions = {
    currentUserId?: string | null;
    endpoint?: string;
    friend?: FriendLike | null;
    userId?: string | null;
};
type DeleteFriendResult = {
    stale: boolean;
    userId: string;
    localError?: string;
};
type DeleteFriendsOptions = {
    expectedEndpoint: string;
    expectedOwnerUserId: string;
    friends?: FriendLike[];
};
type DeleteFriendsResult = SocialUnfriendBatchResult & {
    stale: boolean;
};

function normalizeUserId(value: unknown): string {
    return typeof value === 'string'
        ? value.trim()
        : String(value ?? '').trim();
}

function currentAuthScopeMatches(ownerUserId: string, endpoint: string) {
    const auth = useRuntimeStore.getState().auth;
    return (
        normalizeUserId(auth.currentUserId) === normalizeUserId(ownerUserId) &&
        normalizeUserId(auth.currentUserEndpoint) === normalizeUserId(endpoint)
    );
}

function removeFromArray(values: unknown, userId: string): string[] {
    return Array.isArray(values)
        ? values.filter((value) => normalizeUserId(value) !== userId)
        : [];
}

function patchCurrentUserSnapshotFriendArrays(userId: string): void {
    const runtimeStore = useRuntimeStore.getState();
    const snapshot = runtimeStore.auth.currentUserSnapshot;
    if (snapshot && typeof snapshot === 'object') {
        runtimeStore.setAuthBootstrap({
            currentUserSnapshot: {
                ...snapshot,
                friends: removeFromArray(snapshot.friends, userId),
                onlineFriends: removeFromArray(snapshot.onlineFriends, userId),
                activeFriends: removeFromArray(snapshot.activeFriends, userId),
                offlineFriends: removeFromArray(snapshot.offlineFriends, userId)
            }
        });
    }
}

async function deleteFriend({
    friend,
    userId,
    endpoint = '',
    currentUserId = ''
}: DeleteFriendOptions = {}): Promise<DeleteFriendResult> {
    const normalizedUserId = normalizeUserId(userId || friend?.id);
    if (!normalizedUserId) {
        throw new Error('deleteFriend requires a friend user id.');
    }

    // 聚合态只读：删好友必须以某个账号的身份执行，聚合时没有答案。
    // 两个调用方（好友列表 / 用户资料卡）都已有 catch → toast error.message 的链路，
    // 拦下时用户看到的就是「聚焦账号后可用」。
    throwIfAccountBoundActionLocked();

    // 聚焦非活跃账号 → 以该账号身份删好友；合流 / 聚焦活跃账号 → 不传字段。
    const actingUserId = resolveActingUserId();
    try {
        const outcome = await commands.appSocialUnfriend({
            targetUserId: normalizedUserId,
            targetDisplayName: normalizeUserId(friend?.displayName),
            ...(actingUserId ? { actingUserId } : {})
        });
        if (actingUserId) {
            // 切身份：副号的好友关系不进主会话快照，也不触发主会话的好友日志刷新
            // （活跃账号的好友列表没变）。主会话 scope 校验在这里不适用，直接按成功返回。
            return {
                stale: false,
                userId: normalizedUserId,
                localError:
                    outcome.status === 'remoteOkLocalFailed'
                        ? (outcome.localError ?? undefined)
                        : undefined
            };
        }
        if (
            !currentAuthScopeMatches(normalizeUserId(currentUserId), endpoint)
        ) {
            return {
                stale: true,
                userId: normalizedUserId
            };
        }
        patchCurrentUserSnapshotFriendArrays(normalizedUserId);
        signalFriendLogChanged();

        return {
            stale: false,
            userId: normalizedUserId,
            localError:
                outcome.status === 'remoteOkLocalFailed'
                    ? (outcome.localError ?? undefined)
                    : undefined
        };
    } catch (error) {
        if (actingUserId) {
            // 副号失败（含凭据过期）原样抛给调用方，由它按后端文案提示。
            throw error;
        }
        if (
            !currentAuthScopeMatches(normalizeUserId(currentUserId), endpoint)
        ) {
            return {
                stale: true,
                userId: normalizedUserId
            };
        }
        throw error;
    }
}

/**
 * 批量删好友。
 *
 * 注意：bindings 的 `SocialUnfriendBatchInput` 没有 `actingUserId`
 * （单条 `appSocialUnfriend` 才有），所以批量删除只能走主会话；
 * 聚焦非活跃账号时不做切身份，避免「看的是 A 的行、删的是 B 的好友」。
 */
async function deleteFriends({
    expectedEndpoint,
    expectedOwnerUserId,
    friends = []
}: DeleteFriendsOptions): Promise<DeleteFriendsResult> {
    const targets = Array.from(
        new Map(
            friends
                .map((friend) => {
                    const userId = normalizeUserId(friend?.id);
                    return [
                        userId,
                        {
                            userId,
                            displayName: normalizeUserId(friend?.displayName)
                        }
                    ] as const;
                })
                .filter(([userId]) => Boolean(userId))
        ).values()
    );
    if (!targets.length) {
        throw new Error('deleteFriends requires at least one friend user id.');
    }
    // 聚合态只读：批量删除只能走主会话，聚合时没有「以谁的身份」这个答案。
    throwIfAccountBoundActionLocked();
    const outcome = await commands.appSocialUnfriendSelection({
        targets
    });
    const stale =
        outcome.scopeChanged ||
        !currentAuthScopeMatches(expectedOwnerUserId, expectedEndpoint);
    const appliedItems = stale
        ? []
        : outcome.items.filter(isRemoteUnfriendApplied);
    if (appliedItems.length) {
        for (const item of appliedItems) {
            patchCurrentUserSnapshotFriendArrays(item.userId);
        }
        signalFriendLogChanged();
    }
    return {
        ...outcome,
        stale
    };
}

function isRemoteUnfriendApplied(item: SocialUnfriendBatchItemResult): boolean {
    return item.state === 'applied' || item.state === 'remoteOkLocalFailed';
}

const friendRelationshipService = Object.freeze({
    deleteFriend,
    deleteFriends
});

export { deleteFriend, deleteFriends };
export default friendRelationshipService;
