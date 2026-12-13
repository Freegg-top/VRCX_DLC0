import { create } from 'zustand';

/**
 * 好友资料补全的「启动失败」标记。
 *
 * 自动触发用尽重试后仍未启动成功（例如启动时还没有实时会话），这里记一笔，
 * 好友页据此给一行「重试」入口；任务一旦启动成功就清掉。
 * `lastError` 是后端原始错误串，只放进「查看详情」，不直接显示。
 */
type MobileFriendProfileLoadState = {
    startFailed: boolean;
    lastError: string | null;
    setStartFailed: (startFailed: boolean) => void;
    setLastError: (lastError: string | null) => void;
};

export const useMobileFriendProfileLoadStore =
    create<MobileFriendProfileLoadState>((set) => ({
        startFailed: false,
        lastError: null,
        setStartFailed(startFailed) {
            set({ startFailed });
        },
        setLastError(lastError) {
            set({ lastError });
        }
    }));
