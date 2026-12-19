// 活动（一起听 / 放映厅）的同步状态怎么显示：圆点颜色 + 文案键。
//
// 「已同步」有两种来源：
//   - 我正在参加这个活动：本机进度有没有跟上大家（`stageSync[stage]`）；
//   - 我没参加：看参加的人是不是都跟上了（服务端给的 `member.synced`）。

import type {
    ChannelSnapshot,
    ChannelStageKind
} from '@/features/party/channel/channelProtocol';
import { membersInStage } from '@/features/party/channel/channelSelectors';
import type { ChannelStageSyncView } from '@/features/party/channel/channelStore';

/** `idle` = 我没参加、也还没有人参加：不显示状态。 */
export type ChannelStageStatus = 'synced' | 'syncing' | 'reconnecting' | 'idle';

export function resolveStageStatus(
    channel: ChannelSnapshot | null,
    stage: ChannelStageKind,
    myStage: ChannelStageKind | null,
    stageSync: Record<ChannelStageKind, ChannelStageSyncView>
): ChannelStageStatus {
    if (!channel) {
        return 'idle';
    }
    if (myStage === stage) {
        return stageSync[stage].status;
    }
    const participants = membersInStage(channel, stage);
    if (participants.length === 0) {
        return 'idle';
    }
    return participants.every((member) => member.synced) ? 'synced' : 'syncing';
}

export function stageStatusTextKey(status: ChannelStageStatus): string | null {
    switch (status) {
        case 'synced':
            return 'view.channel.shell.synced';
        case 'syncing':
            return 'view.channel.common.syncing';
        case 'reconnecting':
            return 'view.channel.common.reconnecting';
        default:
            return null;
    }
}

/** 6px 圆点 + 一圈很淡的同色光晕（设计稿 `.led`）。 */
export function stageStatusDotClass(status: ChannelStageStatus): string {
    switch (status) {
        case 'synced':
            return 'bg-[#22c55e] shadow-[0_0_0_2px_rgba(34,197,94,0.16)]';
        case 'syncing':
            return 'bg-[#f59e0b] shadow-[0_0_0_2px_rgba(245,158,11,0.16)]';
        case 'reconnecting':
            return 'bg-[#ec4141] shadow-[0_0_0_2px_rgba(236,65,65,0.16)]';
        default:
            return '';
    }
}
