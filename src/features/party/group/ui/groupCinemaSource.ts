// 群组频道放映厅的「频道来源」：把约定文档 §7 的控制器方法与 store 字段
// 适配成普通频道放映厅那套界面（`CinemaView`）要的形状。
//
// 界面本体在 `src/features/party/cinema/CinemaPage.tsx`，这里只提供：
//   - `useGroupCinemaView(groupId)`：读群组频道的放映厅状态；
//   - `createGroupCinemaActions(groupId)`：把操作转给群组频道控制器，播放器登记进
//     群组频道自己的登记表（`groupCinemaPlayerRegistry`）。

import { useMemo } from 'react';

import type { WatchItem } from '@/features/party/channel/channelProtocol';
import type {
    CinemaActionResult,
    CinemaActions,
    CinemaChannelView,
    CinemaParticipant
} from '@/features/party/cinema/cinemaSource';
import { useRuntimeStore } from '@/state/runtimeStore';

import { buildGroupChannelRoute } from '../groupChannelProtocol';
import { registerGroupCinemaPlayer } from '../groupCinemaPlayerRegistry';
import {
    groupMemberName,
    groupStageParticipants,
    isGroupStageHost,
    readGroupStageViewNow,
    runGroupStageAction,
    useGroupStageView,
    type GroupStageMember,
    type GroupStageView
} from './groupStageView';

/** 服务器只给「我」的同步结果；别人（或整个字段）未知时按已跟上显示。 */
function participantSynced(
    member: GroupStageMember,
    view: GroupStageView,
    myUserId: string | null
): boolean {
    const known =
        member.userId === myUserId
            ? (view.mySynced ?? member.synced)
            : member.synced;
    return known ?? true;
}

/** 群组频道的放映厅状态。 */
export function useGroupCinemaView(groupId: string): CinemaChannelView {
    const stageView = useGroupStageView();
    const myUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const view = stageView?.groupId === groupId ? stageView : null;
    const participants = useMemo<CinemaParticipant[]>(
        () =>
            view
                ? groupStageParticipants(view, 'watch').map((member) => ({
                      userId: member.userId,
                      displayName: member.displayName,
                      avatarUrl: member.avatarUrl,
                      synced: participantSynced(member, view, myUserId)
                  }))
                : [],
        [myUserId, view]
    );

    return {
        open: view !== null,
        id: view ? groupId : null,
        title: view ? view.title || view.groupName || groupId : '',
        // 群组频道没有邀请码（成员身份由 VRChat 群组决定）。
        code: null,
        watch: view?.watch ?? null,
        clockOffsetMs: view?.clockOffsetMs ?? null,
        participants,
        syncedCount: participants.filter((member) => member.synced).length,
        hostOnlyControls: view?.hostOnlyControls ?? false,
        isHost: view ? isGroupStageHost(view) : false,
        syncStatus: view?.watchSyncStatus ?? 'synced',
        nameOf: (userId: string) =>
            view ? groupMemberName(view, userId) : userId
    };
}

/** 群组频道的放映厅操作。 */
export function createGroupCinemaActions(groupId: string): CinemaActions {
    return {
        setStage: async (stage): Promise<CinemaActionResult> => {
            // 已经在放映厅里（比如入口刚把我加进来）就不再发一次请求。
            if (
                stage === 'watch' &&
                readGroupStageViewNow()?.myStage === 'watch'
            ) {
                return { ok: true };
            }
            return runGroupStageAction((controller) =>
                controller.setStage(groupId, stage)
            );
        },
        enqueue: (items: WatchItem[], playNow: boolean) =>
            runGroupStageAction((controller) =>
                controller.enqueueWatchItems(items, playNow)
            ),
        remove: (uid: string) =>
            runGroupStageAction((controller) =>
                controller.removeWatchItem(uid)
            ),
        move: (uid: string, overUid: string) =>
            runGroupStageAction((controller) =>
                controller.moveWatchItem(uid, overUid)
            ),
        play: (uid: string) =>
            runGroupStageAction((controller) => controller.playWatchItem(uid)),
        registerPlayer: (handle) => {
            registerGroupCinemaPlayer(groupId, handle);
        },
        myStage: () => readGroupStageViewNow()?.myStage ?? null,
        backTo: buildGroupChannelRoute(groupId)
    };
}
