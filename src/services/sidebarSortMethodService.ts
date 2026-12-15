import configRepository from '@/repositories/configRepository';
import {
    toFriendSortMethod,
    type FriendSortMethod
} from '@/shared/utils/friend';

/**
 * 侧栏好友排序方式链（主 / 次 / 第三）的读取与老版迁移。
 *
 * 老版只把整条链写进 `VRCX_sidebarSortMethods`（JSON 数组，见
 * `VRCX-src/src/stores/settings/appearance.js:83,653-655`），从不写三个独立键；
 * 我们读的是三个独立键。于是「老库升上来的用户」如果没在新版里动过排序，
 * 读到的就是我们的默认值，老版的链整条丢掉。
 *
 * 这里在读配置时补一次性迁移：新键没落库的那几档，如果老 JSON 键存在就按老版
 * 方法名映射过来并落库（落库后下次直接读新键，老键原样保留）。已经落库的新键
 * 一律不动 —— 用户在新版里选过的排序不会被覆盖。
 *
 * 迁移只落库、不广播偏好变更事件：落库后所有消费方各自读到的就是新键，再广播
 * 只会让正在监听这几个键的页面多读一轮。
 */

export type SidebarSortMethod = FriendSortMethod | '';
export type SidebarSortMethods = [
    SidebarSortMethod,
    SidebarSortMethod,
    SidebarSortMethod
];

export const SIDEBAR_SORT_METHOD_KEYS = [
    'sidebarSortMethod1',
    'sidebarSortMethod2',
    'sidebarSortMethod3'
] as const;

/** 老版的整条链配置键（落库键 `config:vrcx_sidebarsortmethods`）。 */
export const LEGACY_SIDEBAR_SORT_METHODS_KEY = 'VRCX_sidebarSortMethods';

/** 老版默认链（appearance.js:80-83），新装用户与「没有任何排序配置」时用它。 */
export const DEFAULT_SIDEBAR_SORT_METHODS: SidebarSortMethods = [
    'Sort Private to Bottom',
    'Sort by Time in Instance',
    'Sort by Last Active'
];

/**
 * 解析老版 JSON 链。
 *
 * 方法名与我们的键值一一同名（老版 `friendSortMethods` 清单 friend.js:11-20），
 * 认不出的项（含空串）跳过并保留其余顺序 —— 老版 `.filter(Boolean)` 也是同样的
 * 效果。返回 `null` = 没有老配置（键不存在 / 不是合法 JSON 数组），调用方按
 * 默认链处理；返回数组（可以为空）= 老版明确存过这条链。
 */
export function parseLegacySidebarSortMethods(
    raw: string | null | undefined
): SidebarSortMethod[] | null {
    if (typeof raw !== 'string' || !raw.trim()) {
        return null;
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!Array.isArray(parsed)) {
        return null;
    }
    const methods: SidebarSortMethod[] = [];
    for (const entry of parsed) {
        const method = toFriendSortMethod(entry);
        if (method) {
            methods.push(method);
        }
    }
    return methods;
}

export type ResolvedSidebarSortMethods = {
    methods: SidebarSortMethods;
    /** 这一档的新键没落库、值来自老 JSON 链：需要落库。 */
    legacySlotIndexes: number[];
};

/**
 * 逐档定值：落库的新键优先；没落库的档位有老链就用老链（迁移），否则用默认链。
 */
export function resolveSidebarSortMethods(
    stored: readonly (string | null)[],
    legacyRaw: string | null
): ResolvedSidebarSortMethods {
    const legacy = parseLegacySidebarSortMethods(legacyRaw);
    const legacySlotIndexes: number[] = [];
    const methods = SIDEBAR_SORT_METHOD_KEYS.map((_key, index) => {
        const value = stored[index] ?? null;
        if (value !== null) {
            return toFriendSortMethod(value);
        }
        if (legacy) {
            legacySlotIndexes.push(index);
            return legacy[index] ?? '';
        }
        return DEFAULT_SIDEBAR_SORT_METHODS[index];
    }) as SidebarSortMethods;
    return { methods, legacySlotIndexes };
}

/**
 * 读出排序链；发现新键缺失而老链存在时把映射结果落库（一次性、幂等）。
 *
 * 落库失败只记日志：界面仍然用这次解析出的链，不因为写不进去就不显示排序。
 */
export async function loadSidebarSortMethods(): Promise<SidebarSortMethods> {
    const [stored1, stored2, stored3, legacyRaw] = await Promise.all([
        configRepository.getRawValue(SIDEBAR_SORT_METHOD_KEYS[0]),
        configRepository.getRawValue(SIDEBAR_SORT_METHOD_KEYS[1]),
        configRepository.getRawValue(SIDEBAR_SORT_METHOD_KEYS[2]),
        configRepository.getRawValue(LEGACY_SIDEBAR_SORT_METHODS_KEY)
    ]);
    const { methods, legacySlotIndexes } = resolveSidebarSortMethods(
        [stored1, stored2, stored3],
        legacyRaw
    );
    if (!legacySlotIndexes.length) {
        return methods;
    }
    try {
        await configRepository.setMany(
            legacySlotIndexes.map((index) => [
                SIDEBAR_SORT_METHOD_KEYS[index],
                methods[index]
            ])
        );
    } catch (error) {
        console.warn(
            '[sidebarSortMethods] Failed to persist the legacy sort chain:',
            error
        );
    }
    return methods;
}
