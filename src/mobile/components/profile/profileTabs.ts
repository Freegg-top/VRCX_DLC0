/**
 * 资料页页签模型（纯逻辑，无 React / 无 IPC）。
 *
 * 桌面的资料卡是「一张卡片 + 一排页签」，页签内容各自按需加载；手机端沿用同一
 * 信息架构，只把页签条改成可横向滚动的触屏条。
 *
 * 这里只回答两个问题：
 * 1. 有哪些页签、每个页签的文案键是什么；
 * 2. 当前该显示哪些页签（非好友只留「有数据」的页签）。
 */

/** 页签 id：第一个永远是资料（进入页面时的默认页签）。 */
export type ProfileTabId =
    | 'info'
    | 'mutual'
    | 'groups'
    | 'worlds'
    | 'avatars'
    | 'memo';

export const PROFILE_TAB_IDS: readonly ProfileTabId[] = [
    'info',
    'mutual',
    'groups',
    'worlds',
    'avatars',
    'memo'
];

export const PROFILE_TAB_LABEL_KEYS: Record<ProfileTabId, string> = {
    info: 'friends.tab_info',
    mutual: 'friends.tab_mutual',
    groups: 'friends.tab_groups',
    worlds: 'friends.tab_worlds',
    avatars: 'friends.tab_avatars',
    memo: 'friends.tab_memo'
};

/** `app__user_dialog_tab_counts_get` 的计数（按页签，缺失记 null）。 */
export type ProfileTabCounts = {
    mutual: number | null;
    groups: number | null;
    worlds: number | null;
    favoriteWorlds: number | null;
    avatars: number | null;
};

export type ProfileTabCountsState =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'unavailable';

function countValue(value: unknown): number | null {
    // 后端「没算这个页签」给的是 null / undefined：必须记成 null，
    // 不能让 `Number(null) === 0` 把「没计数」误当成「计数为 0」。
    if (value === null || value === undefined || value === '') {
        return null;
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/** 计数命令的原始输出 → 页签计数（字段缺失 / null 都记成 null）。 */
export function normalizeProfileTabCounts(value: unknown): ProfileTabCounts {
    const record =
        value !== null && typeof value === 'object'
            ? (value as Record<string, unknown>)
            : {};
    return {
        mutual: countValue(record.mutualFriends),
        groups: countValue(record.groups),
        worlds: countValue(record.worlds),
        favoriteWorlds: countValue(record.favoriteWorlds),
        avatars: countValue(record.avatars)
    };
}

/**
 * 页签「有没有数据」的证据。
 *
 * - `yes` / `no`：计数命令给了数字；
 * - `unknown`：计数命令没给这个页签的数字 ——
 *   `worlds` 用「收藏的世界」计数（「去过的世界」是本机观察，计数命令不覆盖），
 *   `avatars` 的计数只对当前账号自己计算（后端 `include_avatars`），看别人的
 *   资料时恒为 null。
 */
export type ProfileTabEvidence = 'yes' | 'no' | 'unknown';

export function profileTabEvidence(
    tab: ProfileTabId,
    counts: ProfileTabCounts | null
): ProfileTabEvidence {
    if (!counts) {
        return 'unknown';
    }
    const value =
        tab === 'worlds'
            ? counts.favoriteWorlds
            : tab === 'mutual' || tab === 'groups' || tab === 'avatars'
              ? counts[tab]
              : null;
    if (value === null) {
        return 'unknown';
    }
    return value > 0 ? 'yes' : 'no';
}

/** 页签条上显示的计数（没有就返回空串，不显示徽标）。 */
export function formatProfileTabCount(
    tab: ProfileTabId,
    counts: ProfileTabCounts | null
): string {
    if (!counts || tab === 'info' || tab === 'memo' || tab === 'worlds') {
        return '';
    }
    const value = counts[tab];
    return value === null ? '' : String(value);
}

export type ResolveProfileTabsInput = {
    /** 名册里有没有这个人（决定默认显示多少页签）。 */
    isFriend: boolean;
    countsState: ProfileTabCountsState;
    counts: ProfileTabCounts | null;
    /** 非好友的备注页签：本地备注读到了内容才显示。 */
    memoAvailable: boolean;
    /** 已经确认「加载完是空的」页签（非好友隐藏）。 */
    hiddenTabs: readonly ProfileTabId[];
};

/**
 * 当前该显示的页签（资料永远在第一位）。
 *
 * - 好友：所有页签都显示（空页签显示空态，不隐藏）；
 * - 非好友：只显示**有数据**的页签 ——
 *   1. 计数命令失败 / 没有宿主 → 一个数据页签都不画（没有证据就不画空页签）；
 *   2. 计数 > 0 → 显示；计数 = 0 → 隐藏；
 *   3. 计数命令不覆盖的页签（别人的模型）先显示，加载完是空的再隐藏
 *      （见 `hiddenTabs`）；
 *   4. 备注是本地数据，不在计数里，由 `memoAvailable` 单独决定。
 */
export function resolveVisibleProfileTabs({
    isFriend,
    countsState,
    counts,
    memoAvailable,
    hiddenTabs
}: ResolveProfileTabsInput): ProfileTabId[] {
    const hidden = new Set(hiddenTabs);
    const tabs: ProfileTabId[] = ['info'];
    for (const tab of PROFILE_TAB_IDS) {
        if (tab === 'info' || hidden.has(tab)) {
            continue;
        }
        if (isFriend) {
            tabs.push(tab);
            continue;
        }
        if (tab === 'memo') {
            if (memoAvailable) {
                tabs.push(tab);
            }
            continue;
        }
        if (countsState !== 'ready') {
            continue;
        }
        if (profileTabEvidence(tab, counts) !== 'no') {
            tabs.push(tab);
        }
    }
    return tabs;
}

/** 页签不可用时落回资料页签（不是错误页）。 */
export function resolveActiveProfileTab(
    activeTab: ProfileTabId,
    visibleTabs: readonly ProfileTabId[]
): ProfileTabId {
    return visibleTabs.includes(activeTab) ? activeTab : 'info';
}

/** 页签集合比较（避免 effect 里每次渲染都写一次 state）。 */
export function sameProfileTabSet(
    left: readonly ProfileTabId[],
    right: readonly ProfileTabId[]
): boolean {
    if (left.length !== right.length) {
        return false;
    }
    const rightSet = new Set(right);
    return left.every((tab) => rightSet.has(tab));
}
