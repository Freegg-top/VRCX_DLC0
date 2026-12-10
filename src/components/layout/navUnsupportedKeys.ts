/**
 * 「待支持」导航条目的可读名称（静态映射表）。
 *
 * 旧版导航布局里残留、当前版本没有对应功能的 key 会被侧栏渲染成一条提示。
 * 这里给出「key → i18n 键 + 兜底名」的静态映射，不改 localization：
 * 语言包里补上对应键之后走翻译，没补时用兜底名，映射里没有的 key 原样显示。
 *
 * 已移植、因此**不在**这张表里的 key（走 navMenuModel 的别名 / 动作定义）：
 * - `charts-instance` → `charts-friend-activity`（旧版「实例活动」图表页，新版已移植）；
 * - `direct-access` → 动作型导航定义（标题栏 / 快捷键同一个入口）。
 */

export type UnsupportedNavKeyLabel = {
    /** 语言包键（主会话统一补；缺键时用 fallback）。 */
    i18nKey: string;
    /** 语言包缺键时的兜底可读名。 */
    fallback: string;
};

const UNSUPPORTED_NAV_KEY_LABELS: Readonly<
    Record<string, UnsupportedNavKeyLabel>
> = Object.freeze({
    // 旧版 `src/views/ExploreInstances/ExploreInstances.vue`：真实未移植功能。
    'explore-instances': {
        i18nKey: 'nav.unsupported_item.explore_instances',
        fallback: '探索实例'
    }
});

/** 某个待支持 key 的可读名映射；表里没有时返回 null（调用方原样显示 key）。 */
export function getUnsupportedNavKeyLabel(
    key: string
): UnsupportedNavKeyLabel | null {
    return UNSUPPORTED_NAV_KEY_LABELS[key] ?? null;
}
