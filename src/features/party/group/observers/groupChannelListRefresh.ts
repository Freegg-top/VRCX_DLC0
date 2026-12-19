// 群组频道列表的定时刷新：标题栏按钮上的未读数要跟得上。
//
// 「允许好友找到我」打开时：宿主初始化、切换账号、加入 / 创建完成、打开或关闭某个
// 群组频道之后各刷新一次，之后每 60 秒一次；开关关掉就停（没有频道凭证，刷新必然失败）。
//
// 刷新失败只记日志：列表没拉到时标题栏按「没有群组频道」显示，不弹提示。

import { groupChannelApiErrorKind } from '../groupChannelApi';

/** 列表的定时刷新间隔。 */
export const GROUP_CHANNEL_LIST_REFRESH_MS = 60_000;

export type GroupChannelListRefreshDeps = {
    refreshList(): Promise<void>;
    /** 「允许好友找到我」是否打开。 */
    isEnabled(): boolean;
    setInterval(handler: () => void, ms: number): unknown;
    clearInterval(handle: unknown): void;
    log(...args: unknown[]): void;
};

export type GroupChannelListRefresh = {
    /** 开关打开：立刻刷新一次并开始定时刷新。 */
    setEnabled(enabled: boolean): void;
    handleIdentityChange(): void;
    /** 正在加入 / 创建哪个群（`null` = 没有），以及当前打开着哪个群的频道。 */
    handleMembershipState(
        joiningGroupId: string | null,
        activeGroupId: string | null
    ): void;
    dispose(): void;
};

export function createGroupChannelListRefresh(
    deps: GroupChannelListRefreshDeps
): GroupChannelListRefresh {
    let disposed = false;
    let enabled = false;
    let timer: unknown = null;
    let joiningGroupId: string | null = null;
    let activeGroupId: string | null = null;

    async function refresh(reason: string): Promise<void> {
        if (disposed || !enabled || !deps.isEnabled()) {
            return;
        }
        try {
            await deps.refreshList();
        } catch (error) {
            if (groupChannelApiErrorKind(error) !== 'presence_disabled') {
                deps.log(`list refresh (${reason}) failed:`, error);
            }
        }
    }

    function unschedule(): void {
        if (timer !== null) {
            deps.clearInterval(timer);
            timer = null;
        }
    }

    function schedule(): void {
        unschedule();
        timer = deps.setInterval(() => {
            void refresh('interval');
        }, GROUP_CHANNEL_LIST_REFRESH_MS);
    }

    return {
        setEnabled(next) {
            if (disposed || next === enabled) {
                return;
            }
            if (!next || !deps.isEnabled()) {
                enabled = false;
                unschedule();
                return;
            }
            enabled = true;
            void refresh('init');
            schedule();
        },

        handleIdentityChange() {
            void refresh('identity');
        },

        handleMembershipState(nextJoining, nextActive) {
            const joiningSettled =
                joiningGroupId !== null && nextJoining === null;
            const activeChanged = nextActive !== activeGroupId;
            joiningGroupId = nextJoining;
            activeGroupId = nextActive;
            if (joiningSettled || activeChanged) {
                void refresh('membership');
            }
        },

        dispose() {
            disposed = true;
            enabled = false;
            unschedule();
        }
    };
}
