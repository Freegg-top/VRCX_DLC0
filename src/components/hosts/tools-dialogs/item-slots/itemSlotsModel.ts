/**
 * 物品栏位（表情 / 贴纸快捷栏）的纯逻辑模型。
 *
 * 逐条照旧版 `src/views/Tools/dialogs/ItemSlotsDialog/ItemSlotsDialog.vue` 移植：
 * 分组键、注册表值解析 / 序列化、落点规则（`canPlace` / `place` / `applyDrop`）、
 * 移出 / 重命名、超限判定、候选区分组。不含任何 UI 与命令调用。
 */

/** 每组最多 9 个栏位（超限不能保存）。 */
export const MAX_SLOTS_PER_GROUP = 9;

/** 固定 3 个自定义分组。 */
export const GROUP_COUNT = 3;

export type ItemSlotsKind = 'emoji' | 'sticker';

/** 注册表键里的分组段（旧版 `KIND_CONFIG[kind].registryGroup`）。 */
const registryGroupByKind: Record<ItemSlotsKind, string> = {
    emoji: 'Emojis',
    sticker: 'Stickers'
};

export type ItemSlotsGroup = {
    name: string;
    ids: string[];
};

export type ItemSlotsEntry = {
    id: string;
    name: string;
    imageUrl: string;
    frames?: number;
    framesOverTime?: number;
    loopStyle?: string;
    /** UGC（自己上传）条目，旧版据此分成「我的」与「VRChat 官方」两段。 */
    isUgc: boolean;
};

/** 拖拽来源：候选区条目 / 已在栏位里的条目。 */
export type ItemSlotsDropSource =
    | { type: 'palette'; itemId: string }
    | { type: 'slot'; group: number; index: number };

/** 落点：某个栏位（index 省略 = 组中心区，追加到末尾）。 */
export type ItemSlotsDropTarget = {
    group: number;
    index?: number;
};

export function defaultGroupName(index: number): string {
    return `Custom ${index + 1}`;
}

export function createDefaultGroups(): ItemSlotsGroup[] {
    return Array.from({ length: GROUP_COUNT }, (_, index) => ({
        name: defaultGroupName(index),
        ids: []
    }));
}

/** 注册表键：`{账号 id}_UI.{Emojis|Stickers}.CustomGroup{index}`。 */
export function itemSlotsGroupKey(
    userId: string,
    kind: ItemSlotsKind,
    index: number
): string {
    return `${userId}_UI.${registryGroupByKind[kind]}.CustomGroup${index}`;
}

/**
 * 解析注册表值：`{"name":"…","ids":[…]}`，尾部 NUL 会被剥掉。
 * 解析失败 / 空值 → 该组回退成 `Custom N` + 空列表（旧版行为）。
 */
export function parseItemSlotsGroup(
    value: unknown,
    index: number
): ItemSlotsGroup {
    const fallback: ItemSlotsGroup = {
        name: defaultGroupName(index),
        ids: []
    };
    if (!value) {
        return fallback;
    }
    try {
        const parsed = JSON.parse(String(value).replace(/\0+$/, ''));
        const ids = Array.isArray(parsed?.ids) ? parsed.ids : [];
        return {
            name: parsed?.name || fallback.name,
            ids: [...new Set(ids)] as string[]
        };
    } catch (error) {
        console.error('Failed to parse item slots group', index, error);
        return fallback;
    }
}

/** 保存用的注册表值（名称去空白，空则回退 `Custom N`）。 */
export function serializeItemSlotsGroup(
    group: ItemSlotsGroup,
    index: number
): string {
    const name = group.name.trim() || defaultGroupName(index);
    return JSON.stringify({ name, ids: group.ids });
}

export function cloneGroups(groups: ItemSlotsGroup[]): ItemSlotsGroup[] {
    return groups.map((group) => ({ ...group, ids: [...group.ids] }));
}

/**
 * 能否放进某组：同组内不能重复；落在具体栏位上（index 给定）时允许顶替，
 * 落在组中心（index 省略）时受 9 个上限约束。
 */
export function canPlaceItem(
    groups: ItemSlotsGroup[],
    groupIndex: number,
    id: string,
    index?: number
): boolean {
    const { ids } = groups[groupIndex];
    return (
        !ids.includes(id) &&
        (index !== undefined || ids.length < MAX_SLOTS_PER_GROUP)
    );
}

function place(ids: string[], id: string, index?: number): void {
    if (index === undefined) {
        ids.push(id);
        return;
    }
    ids.splice(index, 1, id);
}

export function removeItemAt(
    groups: ItemSlotsGroup[],
    groupIndex: number,
    index: number
): ItemSlotsGroup[] {
    const next = cloneGroups(groups);
    next[groupIndex].ids.splice(index, 1);
    return next;
}

export function renameGroupAt(
    groups: ItemSlotsGroup[],
    groupIndex: number,
    name: string
): ItemSlotsGroup[] {
    const next = cloneGroups(groups);
    next[groupIndex].name = name;
    return next;
}

/** 任一分组超过 9 个 → 不能保存（界面给超限提示）。 */
export function hasOverLimitGroup(groups: ItemSlotsGroup[]): boolean {
    return groups.some((group) => group.ids.length > MAX_SLOTS_PER_GROUP);
}

/**
 * 结算一次拖拽，返回新的分组；被拒绝（重复 / 超限 / 原地不动 / 候选拖到空白处）返回 null。
 *
 * 规则（旧版 `applyDrop`）：
 * - 无来源 → 拒绝；
 * - 无落点 → 候选区条目拒绝；栏位条目 = 拖到组外 = 移出该栏位；
 * - 候选条目落到栏位 / 组中心 → 按 `canPlace` 判定后放入（落到具体栏位会顶替原条目）；
 * - 栏位条目在同组内移动 → 落到具体栏位按目标位置插入，落到组中心移到末尾，原地不动则拒绝；
 * - 栏位条目跨组移动 → 先按 `canPlace` 判定目标组，再从来源移出并放入目标。
 */
export function applyItemSlotsDrop(
    groups: ItemSlotsGroup[],
    source: ItemSlotsDropSource | null,
    target: ItemSlotsDropTarget | null
): ItemSlotsGroup[] | null {
    if (!source) {
        return null;
    }
    if (!target) {
        if (source.type === 'palette') {
            return null;
        }
        return removeItemAt(groups, source.group, source.index);
    }

    const { group: to, index: targetIndex } = target;

    if (source.type === 'palette') {
        if (!canPlaceItem(groups, to, source.itemId, targetIndex)) {
            return null;
        }
        const next = cloneGroups(groups);
        place(next[to].ids, source.itemId, targetIndex);
        return next;
    }

    const { group: from, index: fromIndex } = source;
    const id = groups[from].ids[fromIndex];
    if (to === from) {
        const toIndex = targetIndex ?? groups[to].ids.length - 1;
        if (toIndex === fromIndex) {
            return null;
        }
        const next = cloneGroups(groups);
        next[from].ids.splice(fromIndex, 1);
        next[to].ids.splice(toIndex, 0, id);
        return next;
    }

    if (!canPlaceItem(groups, to, id, targetIndex)) {
        return null;
    }
    const next = cloneGroups(groups);
    next[from].ids.splice(fromIndex, 1);
    place(next[to].ids, id, targetIndex);
    return next;
}

export type ItemSlotsPaletteSection = {
    key: 'ugc' | 'vrc';
    items: ItemSlotsEntry[];
};

/** 候选区两段：我的（UGC）/ VRChat 官方；空段不渲染。 */
export function splitPaletteSections(
    entries: ItemSlotsEntry[]
): ItemSlotsPaletteSection[] {
    return [
        { key: 'ugc' as const, items: entries.filter((entry) => entry.isUgc) },
        {
            key: 'vrc' as const,
            items: entries.filter((entry) => !entry.isUgc)
        }
    ].filter((section) => section.items.length > 0);
}
