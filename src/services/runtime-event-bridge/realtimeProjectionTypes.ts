import type { UserProfileEntity } from '@/domain/entities/user';
import type {
    FriendProjection,
    FriendProjectionPatch,
    RealtimeCurrentUserProjection,
    RealtimeEntryCorrection,
    RealtimeFeedProjection,
    RealtimeFeedUpsert,
    RealtimeInstanceClosedProjection,
    RealtimeNotificationProjection,
    RealtimeNotificationUpsert,
    RealtimeUserProjection
} from '@/platform/tauri/bindings';
import type { NotificationRow } from '@/repositories/notificationPersistenceRepository';
import type { FeedLivePatch } from '@/state/feedLiveTypes';

export type RealtimeFriendProjectionPayload = Omit<
    FriendProjection,
    'patches' | 'removals'
> & {
    patches: FriendProjectionPatch[];
    removals: string[];
    /**
     * 投影归属账号（并行在线改造后新增）。
     *
     * 缺省 = 主通道（活跃会话账号），走既有名册链路；带上且不等于活跃账号时
     * 路由到 secondaryFriendRosterStore。注意副通道的 generation 是该账号通道
     * 自己的，与主通道不同源。
     */
    ownerUserId?: string;
};

export type RealtimeEntryCorrectionPayload = Omit<
    RealtimeEntryCorrection,
    'fields'
> & {
    fields: {
        displayName?: string;
        worldName?: string;
        displayLocation?: string;
    };
};

export type RealtimeFeedProjectionPayload = Omit<
    RealtimeFeedProjection,
    'upserts' | 'patches'
> & {
    upserts: RealtimeFeedUpsert[];
    patches: FeedLivePatch[];
};

export type RealtimeUserRecord = UserProfileEntity & {
    endpoint?: string;
    updatedAt?: string;
    userId?: string;
};

export type RealtimeUserProjectionPayload = Omit<
    RealtimeUserProjection,
    'users'
> & {
    users: RealtimeUserRecord[];
};

type RealtimeGameStatePatch = Partial<{
    currentLocation: string;
    currentWorldId: string;
    currentWorldName: string;
    currentDestination: string;
    currentLocationStartedAt: string | null;
    currentLocationPlayerIds: [];
    currentLocationPlayers: [];
    lastGameLogAt: string;
    lastGameLogType: 'location';
}>;

export type RealtimeCurrentUserProjectionPayload = Omit<
    RealtimeCurrentUserProjection,
    'patch' | 'gameStatePatch'
> & {
    patch: UserProfileEntity;
    gameStatePatch?: RealtimeGameStatePatch | null;
};

type RealtimeNotificationUpsertPayload = Omit<
    RealtimeNotificationUpsert,
    'notification' | 'insertDefaults'
> & {
    notification: NotificationRow;
    insertDefaults?: NotificationRow | null;
};

export type RealtimeNotificationProjectionPayload = Omit<
    RealtimeNotificationProjection,
    'upserts' | 'expiredIds' | 'seenIds'
> & {
    upserts: RealtimeNotificationUpsertPayload[];
    expiredIds: string[];
    seenIds: string[];
    /** 投影归属账号（并行在线改造后新增）；缺省 = 活跃会话账号。 */
    ownerUserId?: string;
};

export type RealtimeInstanceClosedProjectionPayload = Omit<
    RealtimeInstanceClosedProjection,
    'notification'
> & {
    notification: NotificationRow;
};
