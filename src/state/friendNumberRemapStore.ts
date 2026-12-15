/**
 * 好友序号「重编序号」开关（按账号隔离）。
 *
 * 持久化沿用 VRCX-0 的 configs 惯例：configRepository + `VRCX_friendNumberRemap_<userId>`
 * （与旧版 VRCX_DLC fork 的键名保持一致，迁移后开关状态可无缝继承）。
 *
 * 开关值按账号各存一份，而不是一个全局值：好友列表页展示的可能是「聚焦账号」的
 * 名册，而资料页徽标用的是「当前会话账号」的名册，两边必须各读各账号的开关 ——
 * 共用一个全局值的话，聚焦副号时列表会把开关写到另一个账号的配置键上。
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

function normalizeUserId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

type FriendNumberRemapStore = {
    /** 已读库的账号 → 开关值；没读过的账号不在表里，读取一律按默认关。 */
    friendNumberRemapByUserId: Record<string, boolean>;
    /** 已读库过的账号（避免同一账号反复读）。 */
    hydratedUserIds: Record<string, true>;
    /** 读取指定账号的持久化开关值（默认关）；同一账号只读一次。 */
    loadFriendNumberRemap(userId: string | null): Promise<void>;
    /** 写入并持久化指定账号的开关值；没有账号时什么都不做。 */
    setFriendNumberRemap(userId: string | null, value: boolean): void;
    /** 登出/切换账号时复位内存态（由 authExecutionService 调用）。 */
    resetFriendNumberRemap(): void;
};

export const useFriendNumberRemapStore = create<FriendNumberRemapStore>(
    (set, get) => ({
        friendNumberRemapByUserId: {},
        hydratedUserIds: {},
        async loadFriendNumberRemap(userId) {
            const normalizedUserId = normalizeUserId(userId);
            // 未登录 / 登出：没有账号可读，各账号的已读值原样留着（复位走 reset）。
            if (!normalizedUserId || get().hydratedUserIds[normalizedUserId]) {
                return;
            }
            let enabled = false;
            try {
                enabled =
                    (await configRepository.getBool(
                        friendNumberRemapConfigKey(normalizedUserId),
                        false
                    )) === true;
            } catch {
                // 读取失败时按默认关闭处理，但记录水合标记防止反复重试。
                enabled = false;
            }
            set((state) => ({
                friendNumberRemapByUserId: {
                    ...state.friendNumberRemapByUserId,
                    [normalizedUserId]: enabled
                },
                hydratedUserIds: {
                    ...state.hydratedUserIds,
                    [normalizedUserId]: true
                }
            }));
        },
        setFriendNumberRemap(userId, value) {
            const normalizedUserId = normalizeUserId(userId);
            if (!normalizedUserId) {
                return;
            }
            const enabled = value === true;
            set((state) => ({
                friendNumberRemapByUserId: {
                    ...state.friendNumberRemapByUserId,
                    [normalizedUserId]: enabled
                }
            }));
            // 按账号写入 sqlite configs；写失败时保持乐观值，下次启动由 load 校正。
            configRepository
                .setBool(friendNumberRemapConfigKey(normalizedUserId), enabled)
                .catch(() => {});
        },
        resetFriendNumberRemap() {
            set({
                friendNumberRemapByUserId: {},
                hydratedUserIds: {}
            });
        }
    })
);

/**
 * 某账号的开关值选择器：没账号 / 没读过一律默认关。
 * 返回的是布尔值（原始值），可以直接喂给 `useFriendNumberRemapStore(...)`。
 */
export function selectFriendNumberRemap(userId: string | null | undefined) {
    const normalizedUserId = normalizeUserId(userId);
    return (state: FriendNumberRemapStore): boolean =>
        normalizedUserId
            ? state.friendNumberRemapByUserId[normalizedUserId] === true
            : false;
}
