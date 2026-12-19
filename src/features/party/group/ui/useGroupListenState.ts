// 群组频道「一起听」的界面状态：我在不在群组频道的一起听里、群组名、参加者。
//
// 网易云页头的胶囊（`NeteaseListenStatus`）、播放条上的「一起听」小标签、聊天框状态行
// 都读它；普通频道的一起听仍然读 `useChannelStore.myStage`。

import { useMemo } from 'react';

import { useChannelStore } from '@/features/party/channel/channelStore';

import {
    groupStageParticipants,
    useGroupStageView,
    type GroupStageMember,
    type GroupStageSyncStatus
} from './groupStageView';

export type GroupListenState = {
    groupId: string;
    /** 群组名（没有就退到频道名 / 群 id）。 */
    name: string;
    /** 正在一起听的人（按加入顺序）。 */
    participants: GroupStageMember[];
    syncStatus: GroupStageSyncStatus;
};

/** 我正在群组频道里一起听时返回状态，否则 null。 */
export function useGroupListenState(): GroupListenState | null {
    const view = useGroupStageView();
    return useMemo(() => {
        if (!view || view.myStage !== 'listen') {
            return null;
        }
        return {
            groupId: view.groupId,
            name: view.groupName || view.title || view.groupId,
            participants: groupStageParticipants(view, 'listen'),
            syncStatus: view.listenSyncStatus
        };
    }, [view]);
}

/** 我是不是正在和某个人一起听（普通频道或群组频道）。 */
export function useListeningTogether(): boolean {
    const channelListening = useChannelStore(
        (state) => state.myStage === 'listen'
    );
    const group = useGroupListenState();
    return channelListening || group !== null;
}
