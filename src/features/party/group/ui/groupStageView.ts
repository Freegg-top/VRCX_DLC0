// 群组频道「活动」（一起听 / 放映厅）的界面状态读取，以及活动操作的统一出口。
//
// 核心模块（`groupChannelStore.ts` / `groupChannelController.ts` /
// `groupStageSync.ts` / `groupCinemaPlayerRegistry.ts`）由另一位同事并行实现；约定文档
// §7 里的字段（`active.listen` / `active.watch`、`me.stage`）与控制器方法落地之前，
// 这里按约定先声明一份结构类型，运行时只读、不做校验：字段没到位就按「没有活动」
// 处理，界面不会崩。核心落地后名字若不一致，只需要改这一个文件。

import { useMemo } from 'react';

import type {
    ChannelStageKind,
    StageSnapshot
} from '@/features/party/channel/channelProtocol';

import type { GroupChannelControllerApi } from '../groupChannelControllerApi';
import type { GroupChannelRole } from '../groupChannelProtocol';
// 状态直接读核心的 store（不经过 `./core` 那座桥）：聊天框联动挂在全局宿主里，
// 宿主的单测只 mock 了桥的一小部分，这里不能依赖桥上有没有 `useGroupChannelStore`。
import { useGroupChannelStore } from '../groupChannelStore';
import { runGroupChannelActionDetailed } from './core';
import {
    groupChannelErrorCodeOf,
    groupChannelErrorKey
} from './groupChannelUiUtils';

/** 某个活动的同步情况（与频道 store 的 `stageSync` 一致）。 */
export type GroupStageSyncStatus = 'synced' | 'syncing' | 'reconnecting';

/** 在线名单里的一个人。 */
export type GroupStageMember = {
    userId: string;
    displayName: string;
    avatarUrl: string;
    /** 服务端算出的「是否已跟上」；服务器没给这个字段时为 null（未知）。 */
    synced: boolean | null;
};

export type GroupStageView = {
    groupId: string;
    /** 频道名。 */
    title: string;
    /** 群组名。 */
    groupName: string;
    myRole: GroupChannelRole | null;
    /** 我正在参加的活动；没参加为 null。 */
    myStage: ChannelStageKind | null;
    /** 我是否已跟上；服务器没给这个字段时为 null（未知）。 */
    mySynced: boolean | null;
    hostOnlyControls: boolean;
    listen: StageSnapshot | null;
    watch: StageSnapshot | null;
    /** 云端时间 − 本机时间（毫秒）；核心没给时为 null。 */
    clockOffsetMs: number | null;
    listenSyncStatus: GroupStageSyncStatus;
    watchSyncStatus: GroupStageSyncStatus;
    /** 当前在线的成员。 */
    members: GroupStageMember[];
};

type StageSyncLike = { status?: string } | null | undefined;

type PresentLike = {
    userId: string;
    displayName?: string;
    avatarUrl?: string | null;
    synced?: boolean;
};

/** 核心落地后 `active` 的形状（只声明这里要读的字段）。 */
type GroupActiveLike = {
    groupId?: string;
    snapshot?: {
        channel?: {
            title?: string;
            groupName?: string;
            hostOnlyControls?: boolean;
        } | null;
        me?: { role?: string; stage?: string | null; synced?: boolean } | null;
        listen?: StageSnapshot | null;
        watch?: StageSnapshot | null;
    } | null;
    /** store 自己整理的「我的活动状态」（`stage` / `synced`）。 */
    me?: { stage?: string | null; synced?: boolean } | null;
    present?: readonly PresentLike[] | null;
    listen?: StageSnapshot | null;
    watch?: StageSnapshot | null;
    clockOffsetMs?: number | null;
    stageSync?: { listen?: StageSyncLike; watch?: StageSyncLike } | null;
};

function stageKindOf(value: unknown): ChannelStageKind | null {
    return value === 'listen' || value === 'watch' ? value : null;
}

function syncStatusOf(value: StageSyncLike): GroupStageSyncStatus {
    const status = value?.status;
    return status === 'syncing' || status === 'reconnecting'
        ? status
        : 'synced';
}

function stageSnapshotOf(
    value: StageSnapshot | null | undefined
): StageSnapshot | null {
    return value && typeof value === 'object' ? value : null;
}

/** 把 store 里的 `active` 读成界面要用的形状；没打开频道时返回 null。 */
export function readGroupStageView(active: unknown): GroupStageView | null {
    if (!active || typeof active !== 'object') {
        return null;
    }
    const state = active as GroupActiveLike;
    const groupId = String(state.groupId ?? '').trim();
    if (!groupId) {
        return null;
    }
    const snapshot = state.snapshot ?? null;
    const channel = snapshot?.channel ?? null;
    const snapshotMe = snapshot?.me ?? null;
    // 活动状态以 store 自己整理的 `active.me` 为准，快照里的 `me` 作为后备。
    const me = state.me ?? snapshotMe;
    const present = Array.isArray(state.present) ? state.present : [];
    return {
        groupId,
        title: String(channel?.title ?? '').trim(),
        groupName: String(channel?.groupName ?? '').trim(),
        myRole: (snapshotMe?.role as GroupChannelRole | undefined) ?? null,
        myStage: stageKindOf(me?.stage),
        mySynced: typeof me?.synced === 'boolean' ? me.synced : null,
        hostOnlyControls: channel?.hostOnlyControls === true,
        // 活动快照在 `active` 上（约定），旧一点的实现可能还挂在快照里：两处都认。
        listen: stageSnapshotOf(state.listen ?? snapshot?.listen),
        watch: stageSnapshotOf(state.watch ?? snapshot?.watch),
        clockOffsetMs:
            typeof state.clockOffsetMs === 'number'
                ? state.clockOffsetMs
                : null,
        listenSyncStatus: syncStatusOf(state.stageSync?.listen),
        watchSyncStatus: syncStatusOf(state.stageSync?.watch),
        members: present.map((member) => ({
            userId: String(member.userId ?? ''),
            displayName: member.displayName || String(member.userId ?? ''),
            avatarUrl: member.avatarUrl ?? '',
            synced: typeof member.synced === 'boolean' ? member.synced : null
        }))
    };
}

/** 订阅群组频道的活动状态（没打开频道时为 null）。 */
export function useGroupStageView(): GroupStageView | null {
    const active = useGroupChannelStore((state) => state.active);
    return useMemo(() => readGroupStageView(active), [active]);
}

/** 不在组件里读一次（卸载回调、事件回调用）。 */
export function readGroupStageViewNow(): GroupStageView | null {
    return readGroupStageView(useGroupChannelStore.getState().active);
}

/** 某个人在群组频道里的显示名；不在在线名单里回退到 user_id。 */
export function groupMemberName(view: GroupStageView, userId: string): string {
    return (
        view.members.find((member) => member.userId === userId)?.displayName ||
        userId
    );
}

/** 参加某个活动的人（按加入顺序），带上在线名单里的名字与头像。 */
export function groupStageParticipants(
    view: GroupStageView,
    stage: ChannelStageKind
): GroupStageMember[] {
    const snapshot = stage === 'listen' ? view.listen : view.watch;
    const ids = Array.isArray(snapshot?.participants)
        ? snapshot.participants
        : [];
    return ids.map((userId) => {
        const member = view.members.find((entry) => entry.userId === userId);
        return (
            member ?? {
                userId,
                displayName: userId,
                avatarUrl: '',
                synced: null
            }
        );
    });
}

/** 我能不能控制（群主 / 管理员；约定：仅房主可控制时只有这两种人能发控制事件）。 */
export function isGroupStageHost(view: GroupStageView): boolean {
    return view.myRole === 'owner' || view.myRole === 'manager';
}

export type GroupStageActionResult =
    | { ok: true }
    | { ok: false; errorKey: string };

/** 控制器抛异常时返回的结果；`value` 是 `{ ok: false, code }` 时也按失败处理。 */
function toStageActionResult(value: unknown): GroupStageActionResult {
    if (value && typeof value === 'object') {
        const record = value as { ok?: unknown; code?: unknown };
        if (record.ok === false) {
            return {
                ok: false,
                errorKey: groupChannelErrorKey(
                    typeof record.code === 'string' ? record.code : null
                )
            };
        }
    }
    return { ok: true };
}

/**
 * 发起一次群组频道的活动操作。控制器按需加载（不静态依赖会话层）；
 * 失败（没加载起来 / 抛异常 / 返回失败）一律翻译成 `view.channel_group.errors.*`。
 */
export async function runGroupStageAction(
    action: (controller: GroupChannelControllerApi) => Promise<unknown>
): Promise<GroupStageActionResult> {
    const outcome = await runGroupChannelActionDetailed(action);
    if (!outcome.ok) {
        return {
            ok: false,
            errorKey: groupChannelErrorKey(
                groupChannelErrorCodeOf(outcome.error)
            )
        };
    }
    return toStageActionResult(outcome.value);
}
