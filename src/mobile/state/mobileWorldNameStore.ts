import { create } from 'zustand';

/**
 * 移动端世界名缓存（本地库摘要，不发网络请求）。
 *
 * 好友行 / 资料页要把 `wrld_xxx:12345~region(us)` 换成世界名；名字由
 * `app__world_summaries_get` 从本地 world 摘要表读出。命中与未命中都记下来：
 * 未命中的世界在 TTL 内不再重复请求，避免滚动列表时反复打后端。
 */
type MobileWorldNameState = {
    /** worldId → 世界名（只存解析成功的）。 */
    namesById: Record<string, string>;
    /** worldId → 最近一次尝试解析的时间戳（含未命中 / 失败）。 */
    attemptedAtById: Record<string, number>;
    mergeNames: (
        names: Record<string, string>,
        attemptedAtById: Record<string, number>
    ) => void;
    markAttempted: (worldIds: readonly string[], attemptedAt: number) => void;
    reset: () => void;
};

const initialState = {
    namesById: {} as Record<string, string>,
    attemptedAtById: {} as Record<string, number>
};

export const useMobileWorldNameStore = create<MobileWorldNameState>((set) => ({
    ...initialState,
    mergeNames(names, attemptedAtById) {
        set((state) => ({
            namesById: { ...state.namesById, ...names },
            attemptedAtById: { ...state.attemptedAtById, ...attemptedAtById }
        }));
    },
    markAttempted(worldIds, attemptedAt) {
        if (!worldIds.length) {
            return;
        }
        set((state) => {
            const next = { ...state.attemptedAtById };
            for (const worldId of worldIds) {
                next[worldId] = attemptedAt;
            }
            return { attemptedAtById: next };
        });
    },
    reset() {
        set(initialState);
    }
}));
