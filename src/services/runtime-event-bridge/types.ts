import type { GroupInstanceRecord } from '@/domain/entities/group';
import type {
    BackendRuntimeEventPayloadMap,
    BackendRuntimeSnapshot
} from '@/platform/tauri/bindings';

import type {
    RealtimeCurrentUserProjectionPayload,
    RealtimeEntryCorrectionPayload,
    RealtimeFeedProjectionPayload,
    RealtimeFriendProjectionPayload,
    RealtimeInstanceClosedProjectionPayload,
    RealtimeNotificationProjectionPayload,
    RealtimeUserProjectionPayload
} from './realtimeProjectionTypes';

type RealtimePayloadOverrides = {
    realtimeCurrentUserProjection: RealtimeCurrentUserProjectionPayload;
    realtimeEntryCorrection: RealtimeEntryCorrectionPayload;
    realtimeFeedProjection: RealtimeFeedProjectionPayload;
    realtimeFriendProjection: RealtimeFriendProjectionPayload;
    realtimeInstanceClosedProjection: RealtimeInstanceClosedProjectionPayload;
    realtimeNotificationProjection: RealtimeNotificationProjectionPayload;
    realtimeUserProjection: RealtimeUserProjectionPayload;
};

type RuntimeGroupInstancesProjectionPayload = Omit<
    BackendRuntimeEventPayloadMap['runtimeGroupInstancesProjection'],
    'instances'
> & {
    instances?: GroupInstanceRecord[] | null;
};

type RuntimePayloadOverrides = RealtimePayloadOverrides & {
    runtimeGroupInstancesProjection: RuntimeGroupInstancesProjectionPayload;
};

/**
 * DLCX 云端观测流的两条全局事件 (契约名全小写带连字符)。
 *
 * 后端事件名不经过 camelCase 归一, 进不了生成的 `BackendRuntimeEventPayloadMap`,
 * 因此在前端自己的 map 上补键; 消费方是 `src/services/dlcxWatch.ts`
 * (自订阅, 保证先订阅再调 start 命令)。
 */
export type DlcxWatchStateEventPayload = {
    state: 'connecting' | 'live' | 'error' | 'expired' | 'invalid' | 'closed';
    message: string | null;
    httpStatus: number | null;
};

export type DlcxWatchChunkEventPayload = {
    chunk: string;
};

export type RuntimeEventPayloadMap = Omit<
    BackendRuntimeEventPayloadMap,
    keyof RuntimePayloadOverrides
> &
    RuntimePayloadOverrides & {
        browserFocus: null;
        'dlcx-watch-state': DlcxWatchStateEventPayload;
        'dlcx-watch-chunk': DlcxWatchChunkEventPayload;
    };

export type RuntimeEventName = keyof RuntimeEventPayloadMap;

export type RuntimeEvent<Name extends RuntimeEventName = RuntimeEventName> = {
    [EventName in Name]: {
        name: EventName;
        payload: RuntimeEventPayloadMap[EventName];
    };
}[Name];

export type FavoritesChangedEventPayload =
    RuntimeEventPayloadMap['favoritesChanged'];

export type RuntimeGroupInstancesProjection =
    RuntimeEventPayloadMap['runtimeGroupInstancesProjection'];

export type RuntimeSnapshotPayload = BackendRuntimeSnapshot | null;
