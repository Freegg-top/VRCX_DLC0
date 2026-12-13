import type {
    ActivityCategory,
    ActivityFilterProfile,
    ActivityRule,
    ActivityScope,
    ActivityTypeDefinition,
    NotificationActivityFilterSurface
} from '../../bindings';

/**
 * 「通知活动」区块的纯逻辑（无 React / 无 IPC）。
 *
 * 桌面是「类型 × 范围」的矩阵对话框；手机端按触屏改成「类型列表 + 每项一个分段
 * 选择」，后端口径完全一致：
 *
 * - 过滤配置按**通知出口**（surface）分开存；安卓系统通知走的是桌面分发器
 *   （`MobileDesktopNotifier` 接到 `notification_desktop_notifier` 上），
 *   所以这里读写的是 `desktop` 那一套；
 * - 每个活动类型能选的范围由后端 `allowedScopes` 决定，前端不自己发明范围；
 * - `selectedFavorites`（仅选中的收藏分组）需要分组键，而分组键由桌面侧的好友收藏
 *   快照生成，手机端拿不到同一份键空间 —— 所以手机端**不提供**这个选项：
 *   已经保存成这个范围时显示为锁定项（保留桌面端的分组选择），不给假开关。
 */

/** 手机端系统通知对应的过滤配置出口。 */
export const MOBILE_ACTIVITY_SURFACE: NotificationActivityFilterSurface =
    'desktop';

/** 分类顺序（与桌面资料一致）。 */
export const ACTIVITY_CATEGORY_ORDER: readonly ActivityCategory[] = [
    'actionRequired',
    'currentInstance',
    'favoriteMovement',
    'profileChange',
    'groupSocial',
    'systemSafety',
    'media'
];

/** i18next 用 `.` 做路径分隔：类型键里的点统一换成下划线。 */
export function activityTypeLabelKey(type: string): string {
    return `settings.notifications_activity_types.${type.replace(/[.\s]/g, '_')}`;
}

export function activityScopeLabelKey(scope: ActivityScope): string {
    return `settings.notifications_activity_scopes.${scope}`;
}

export function activityCategoryLabelKey(category: ActivityCategory): string {
    return `settings.notifications_activity_categories.${category}.label`;
}

export function activityCategoryDescriptionKey(
    category: ActivityCategory
): string {
    return `settings.notifications_activity_categories.${category}.description`;
}

/** 该类型当前保存的规则（后端别名兼容：先规范键，再别名）。 */
export function resolveActivityRule(
    profile: ActivityFilterProfile | null,
    definition: ActivityTypeDefinition
): ActivityRule {
    const types = profile?.types ?? {};
    const rule =
        types[definition.key] ??
        definition.aliases
            .map((alias) => types[alias])
            .find((candidate): candidate is ActivityRule => Boolean(candidate));
    return rule ?? { scope: 'off', favoriteGroupKeys: 'all' };
}

/** 手机端可选的范围：后端允许的范围去掉 `selectedFavorites`。 */
export function selectableActivityScopes(
    definition: ActivityTypeDefinition
): ActivityScope[] {
    return definition.allowedScopes.filter(
        (scope) => scope !== 'selectedFavorites'
    );
}

/** 当前保存的是不是手机端改不了的范围（仅选中的收藏分组）。 */
export function isActivityScopeLocked(
    profile: ActivityFilterProfile | null,
    definition: ActivityTypeDefinition
): boolean {
    return (
        resolveActivityRule(profile, definition).scope === 'selectedFavorites'
    );
}

/** 改一个类型的范围（其余类型、其余字段原样保留）。 */
export function patchActivityScope(
    profile: ActivityFilterProfile,
    definition: ActivityTypeDefinition,
    scope: ActivityScope
): ActivityFilterProfile {
    const current = resolveActivityRule(profile, definition);
    return {
        version: profile.version || 1,
        types: {
            ...profile.types,
            [definition.key]: { ...current, scope }
        }
    };
}

/** 按分类分组（只保留后端给出的分类，顺序固定）。 */
export function groupActivityDefinitions(
    definitions: readonly ActivityTypeDefinition[]
): Array<{
    category: ActivityCategory;
    definitions: ActivityTypeDefinition[];
}> {
    const byCategory = new Map<ActivityCategory, ActivityTypeDefinition[]>();
    for (const definition of definitions) {
        const list = byCategory.get(definition.category) ?? [];
        list.push(definition);
        byCategory.set(definition.category, list);
    }
    const categories = [
        ...ACTIVITY_CATEGORY_ORDER.filter((category) =>
            byCategory.has(category)
        ),
        ...[...byCategory.keys()].filter(
            (category) => !ACTIVITY_CATEGORY_ORDER.includes(category)
        )
    ];
    return categories.map((category) => ({
        category,
        definitions: byCategory.get(category) ?? []
    }));
}

/** 「好友上线 / 下线」默认只通知收藏的好友：这两项旁边要有一句说明。 */
export function needsFavoritesScopeNote(type: string): boolean {
    return type === 'Online' || type === 'Offline';
}
