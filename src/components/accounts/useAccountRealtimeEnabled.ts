import { useCallback, useEffect, useState } from 'react';

import { refreshAccountPresences } from '@/services/accountPresenceService';
import {
    readAccountRealtimeEnabled,
    writeAccountRealtimeEnabled
} from '@/services/accountRealtimeService';
import {
    loadFriendRosterIndex,
    refreshAccountSyncStates,
    reloadAccountRegistry
} from '@/services/accountRegistryService';
import { refreshRuntimeSessionState } from '@/services/runtimeSessionStateService';
import { useAccountRealtimeStore } from '@/state/accountRealtimeStore';

export type AccountRealtimeToggle = {
    /** undefined = 尚未读到 Rust 侧的值；实时通道是实验特性，默认关。 */
    enabled: boolean | undefined;
    /** 写入进行中（禁用控件，避免连点）。 */
    saving: boolean;
    setEnabled(next: boolean): void;
};

/**
 * 每个账号最近一次「写开关」的序号（模块级：两个入口各挂一份 hook）。
 *
 * 读配置（挂载 / `reloadToken`）与写开关可能交错：读取较慢时，它的旧值会在
 * 乐观更新甚至落库值之后才回来，把界面盖回切换前的样子（账号「设为离线」
 * 后又显示回在线）。写开关一开始就记一笔，早于它发起的读取结果一律作废。
 */
const writeEpochByUserId = new Map<string, number>();
let writeEpochCounter = 0;

function bumpWriteEpoch(userId: string): void {
    writeEpochCounter += 1;
    writeEpochByUserId.set(userId, writeEpochCounter);
}

/** 读取是否已被更晚的写开关作废。 */
function isStaleRead(userId: string, epochAtStart: number): boolean {
    return (writeEpochByUserId.get(userId) ?? 0) !== epochAtStart;
}

/** 一条「开关落库后要立刻对齐」的链路（`label` 只用于失败日志）。 */
type RealtimeRefreshTask = {
    label: string;
    run: () => Promise<unknown>;
};

/**
 * 开关落库后把各条链路立刻对齐一次，不等下一轮轮询。
 *
 * 「设为离线」是纯本地开关：命令只写配置并停掉该账号的实时通道，不调用任何
 * VRChat 接口、也不发任何事件 —— 界面只能靠这几条链路主动对齐：
 * - 同步态（realtime / idle）：`refreshAccountSyncStates`；
 * - 账号自身在场（聚合卡「在线 / 离线」）：`refreshAccountPresences`（轮询 30s）；
 * - 会话态（会话账号被下线后由后端轮换）：`refreshRuntimeSessionState`（轮询 30s）；
 * - 注册表（`activeSessionUserId` 只在重载时写）：`reloadAccountRegistry`。
 *
 * 落库名册 `loadFriendRosterIndex` **只在账号重新上线时拉**：它内部会
 * `pruneOwners()`，没有落库名册的账号切片会被裁掉 —— 下线方向拉它可能让该账号
 * 的好友从合流视图里整片消失（离线时行本来就该保持可见、只是显示离线）。
 *
 * 两条约定：
 * - 每一项单独兜错：一项失败不拖累其余，界面不会因为某条链路读失败而停在旧状态；
 * - 跑两轮：这些服务对并发调用共享同一个 Promise / 队列，第一轮可能搭上
 *   「落库之前就已经在飞」的那次请求（拿回来的还是旧快照）；第二轮保证最终落在
 *   开关生效之后的状态，顺带对第一轮失败的链路再试一次。
 *
 * @param online 落库后的开关值（以它为准，而不是点击时的 `next`）。
 */
async function refreshAfterRealtimeToggle(online: boolean): Promise<void> {
    const tasks: RealtimeRefreshTask[] = [
        {
            label: 'account sync states',
            run: () => refreshAccountSyncStates()
        },
        { label: 'account presences', run: () => refreshAccountPresences() },
        {
            label: 'runtime session state',
            run: () => refreshRuntimeSessionState()
        },
        { label: 'account registry', run: () => reloadAccountRegistry() }
    ];
    if (online) {
        tasks.push({
            label: 'friend roster index',
            run: () => loadFriendRosterIndex()
        });
    }
    for (let round = 0; round < 2; round += 1) {
        await Promise.all(
            tasks.map(async (task) => {
                try {
                    await task.run();
                } catch (error: unknown) {
                    console.warn(`Failed to refresh the ${task.label}:`, error);
                }
            })
        );
    }
}

/**
 * 镜像里删掉该账号的记录（回到「未知」）。
 *
 * 切换前就没读到过配置（`undefined`）时，回滚必须回到「未知」而不是写 `false`：
 * 显式 false 等于「设为离线」，会把该账号全部行降级成离线的假状态。
 */
function clearRealtimeMirror(userId: string): void {
    useAccountRealtimeStore.setState((state) => {
        if (!(userId in state.enabledByUserId)) {
            return state;
        }
        const enabledByUserId = { ...state.enabledByUserId };
        delete enabledByUserId[userId];
        return { enabledByUserId };
    });
}

/**
 * 单账号「在线」开关（独立实时通道）的共享状态。
 *
 * 真值在 Rust 侧配置（configs `accountRealtime_<userId>`，默认关，跨启动记忆）；
 * 这里把读写收敛到一处，并把结果镜像进 accountRealtimeStore，
 * 让「设置页账号卡」与「标题栏头像右键菜单」两个入口共用同一份状态。
 *
 * - 挂载 / `reloadToken` 变化时各读一次配置；**读失败不写镜像**（保持未知），
 *   等下一次成功读取再定；
 * - 切换时乐观更新，命令失败回滚到切换前的值；
 * - 成功后立刻对齐各条链路（同步态 / 在场 / 会话态 / 注册表，上线时另加名册），
 *   不必等下一轮温备轮询。
 */
export function useAccountRealtimeEnabled(
    userId: string,
    reloadToken = 0
): AccountRealtimeToggle {
    const enabled = useAccountRealtimeStore(
        (state) => state.enabledByUserId[userId]
    );
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        let active = true;
        const epochAtStart = writeEpochByUserId.get(userId) ?? 0;
        readAccountRealtimeEnabled(userId)
            .then((value) => {
                if (active && !isStaleRead(userId, epochAtStart)) {
                    useAccountRealtimeStore
                        .getState()
                        .setEnabled(userId, value);
                }
            })
            .catch((error: unknown) => {
                // 读失败**不写镜像**：显式 false 等于「设为离线」，写进去会把该账号
                // 全部行降级成离线的假状态。保持未知（undefined），等下一次成功读取
                // （重新挂载 / reloadToken 变化）再定。
                console.warn(
                    'Failed to read the account realtime setting:',
                    error
                );
            });
        return () => {
            active = false;
        };
    }, [userId, reloadToken]);

    const setEnabled = useCallback(
        (next: boolean) => {
            const previous =
                useAccountRealtimeStore.getState().enabledByUserId[userId];
            // 从这一刻起，此前发起的配置读取一律作废（见 writeEpochByUserId）。
            bumpWriteEpoch(userId);
            useAccountRealtimeStore.getState().setEnabled(userId, next);
            setSaving(true);
            writeAccountRealtimeEnabled(userId, next)
                .then((saved) => {
                    useAccountRealtimeStore
                        .getState()
                        .setEnabled(userId, saved);
                    // 通道开关落库后立刻对齐各条链路（在场 / 会话态 / 注册表，
                    // 上线时另加落库名册），否则要等 30 秒 / 5 分钟轮询，
                    // 账号与好友状态都停在旧值。方向以落库值为准。
                    void refreshAfterRealtimeToggle(saved);
                })
                .catch((error: unknown) => {
                    console.warn(
                        'Failed to update the account realtime setting:',
                        error
                    );
                    // 回滚到切换前的值。切换前没读到过配置（undefined）时不能直接
                    // 写 false —— 那等于「显式离线」，会把该账号全部行降级成离线
                    // 的假状态；改成回读一次 Rust 侧的真值，回读也失败就退回
                    // 「未知」（删掉镜像里的键），等下一次成功读取再定。
                    if (previous === undefined) {
                        return readAccountRealtimeEnabled(userId)
                            .then((value) => {
                                useAccountRealtimeStore
                                    .getState()
                                    .setEnabled(userId, value);
                            })
                            .catch((readError: unknown) => {
                                console.warn(
                                    'Failed to re-read the account realtime setting:',
                                    readError
                                );
                                clearRealtimeMirror(userId);
                            });
                    }
                    useAccountRealtimeStore
                        .getState()
                        .setEnabled(userId, previous);
                    return undefined;
                })
                .finally(() => {
                    setSaving(false);
                });
        },
        [userId]
    );

    return { enabled, saving, setEnabled };
}
