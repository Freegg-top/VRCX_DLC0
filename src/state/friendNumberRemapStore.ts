/**
 * 好友序号重编排开关（按账号隔离）。
 *
 * 持久化沿用 VRCX-0 的 configs 惯例：configRepository + `VRCX_friendNumberRemap_<userId>`
 * （与旧版 VRCX_DLC fork 的键名保持一致，迁移后开关状态可无缝继承）。
 * 前端状态放在一个专用 zustand store，好友列表页/用户对话框共用。
 */
import { create } from 'zustand';

import configRepository from '@/repositories/configRepository';

/** 旧版 fork 的配置键：VRCX_friendNumberRemap_<userId>。 */
function friendNumberRemapConfigKey(userId: string): string {
    return `VRCX_friendNumberRemap_${userId.trim()}`;
}

export function friendNumberRemapDefaultConfigKey(userId: string): string {
    return friendNumberRemapConfigKey(userId);
}

type FriendNumberRemapStore = {
    /** 是否已为当前账号加载过持久化开关值。 */
    hydratedUserId: string | null;
    /** 是否启用压缩序号显示（默认关闭）。 */
    friendNumberRemap: boolean;
    /**
     * 加载指定账号的开关值；账号切换后再次调用会自动复位为该账号的持久化值。
     */
    loadFriendNumberRemap(userId: string | null): Promise<void>;
    /** 写入并持久化开关值（仅当前账号生效）。 */
    setFriendNumberRemap(value: boolean): void;
    /** 登出/切换账号时复位内存态（由 authExecutionService 调用）。 */
    resetFriendNumberRemap(): void;
};

export const useFriendNumberRemapStore = create<FriendNumberRemapStore>(
    (set, get) => ({
        hydratedUserId: null,
        friendNumberRemap: false,
        async loadFriendNumberRemap(userId) {
            const normalizedUserId =
                typeof userId === 'string' ? userId.trim() : '';
            if (!normalizedUserId) {
                // 未登录或登出：复位默认，清空 hydration 标记。
                set({ hydratedUserId: null, friendNumberRemap: false });
                return;
            }
            if (get().hydratedUserId === normalizedUserId) {
                return;
            }
            try {
                const value = await configRepository.getBool(
                    friendNumberRemapConfigKey(normalizedUserId),
                    false
                );
                set({
                    hydratedUserId: normalizedUserId,
                    friendNumberRemap: value === true
                });
            } catch {
                // 读取失败时按默认关闭处理，但记录 hydration 防止反复重试。
                set({
                    hydratedUserId: normalizedUserId,
                    friendNumberRemap: false
                });
            }
        },
        setFriendNumberRemap(value) {
            const enabled = value === true;
            set({ friendNumberRemap: enabled });
            const hydratedUserId = get().hydratedUserId;
            if (!hydratedUserId) {
                return;
            }
            // 按账号写入 sqlite configs；写失败时保持乐观值，下次启动由 load 校正。
            configRepository
                .setBool(friendNumberRemapConfigKey(hydratedUserId), enabled)
                .catch(() => {});
        },
        resetFriendNumberRemap() {
            set({
                hydratedUserId: null,
                friendNumberRemap: false
            });
        }
    })
);
