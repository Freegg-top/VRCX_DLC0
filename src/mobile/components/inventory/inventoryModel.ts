import {
    PROFILE_DECORATION_ITEM_TYPES,
    isArchivedInventoryItem,
    isEquippedProfileDecoration,
    resolveInventoryDescription,
    resolveInventoryImageUrl,
    resolveInventoryName,
    resolveInventoryType,
    resolveProfileDecorationMutation,
    resolveProfileDecorationPreviewUrl,
    resolveProfileDecorationTypeLabelKey
} from '@/domain/entities/inventory';
import type {
    InventoryItemRecord,
    MediaFileRecord,
    MediaPrintRecord
} from '@/repositories/vrchatMediaRepository';
import { convertFileUrlToImageUrl } from '@/shared/utils/entityMedia';

import type {
    InventoryListParams,
    InventoryQueryFlag,
    InventoryQueryItemType,
    MediaFileTag
} from '../../bindings';

/**
 * 物品栏页的纯模型：分类 / 子页签定义 + 行视图（无命令、无副作用）。
 *
 * 定义照桌面 `src/features/tools/inventoryHelpers.ts` 的 `CATEGORY_DEFINITIONS`
 * 逐条搬过来（类型 / notFlags / archived 一个字不改），只做两处手机端的收敛：
 *
 * - 拍立得在桌面上属于「相册」页的第三个标签页，手机端并进这一页当第 5 个分类，
 *   它的三个子页签就是桌面 `GalleryPrintsTab` 的收藏筛选（全部 / 已收藏 / 未收藏）；
 * - 上传相关的 `uploadTarget` 不带（上传在手机端不做）。
 *
 * 行视图里的图片 / 名称 / 描述 / 装备判定全部复用共享领域层
 * `@/domain/entities/inventory`，不在手机端重写一套。
 */

/** 行：与桌面 `InventoryRow` 同口径（文件行与库存行共用一个宽松形状）。 */
export type MobileInventoryRow = MediaFileRecord & Partial<InventoryItemRecord>;

/** 拍立得行（桌面 `MediaPrintRecord`）。 */
export type MobilePrintRow = MediaPrintRecord;

export const MOBILE_INVENTORY_CATEGORY_ORDER = [
    'emojis',
    'stickers',
    'items',
    'cosmetics',
    'prints'
] as const;

export type MobileInventoryCategory =
    (typeof MOBILE_INVENTORY_CATEGORY_ORDER)[number];

export type MobileInventorySource = 'file' | 'inventory' | 'prints' | 'empty';

export type MobileInventoryPrintFilter = 'all' | 'favorites' | 'others';

export const MOBILE_INVENTORY_PRINT_FILTERS: readonly MobileInventoryPrintFilter[] =
    ['all', 'favorites', 'others'];

/** 库存查询条件（桌面 `InventoryItemsCollectInput` 的字段子集）。 */
export type MobileInventoryQuery = {
    types?: readonly InventoryQueryItemType[];
    notFlags?: readonly InventoryQueryFlag[];
    archived?: boolean | null;
};

export type MobileInventoryTabDefinition = {
    key: string;
    labelKey: string;
    source: MobileInventorySource;
    fileTags?: readonly MediaFileTag[];
    params: MobileInventoryQuery;
};

export type MobileInventoryCategoryDefinition = {
    labelKey: string;
    tabs: readonly MobileInventoryTabDefinition[];
};

export type MobileInventoryVisibility = {
    showVrcEmojis: boolean;
    showVrcStickers: boolean;
};

/** 桌面 `INITIAL_INVENTORY_SUB_TABS` + 拍立得默认「全部」。 */
export const INITIAL_MOBILE_INVENTORY_SUB_TABS: Readonly<
    Record<MobileInventoryCategory, string>
> = Object.freeze({
    emojis: 'custom',
    stickers: 'custom',
    items: 'all',
    cosmetics: 'profile-decorations',
    prints: 'all'
});

const PROFILE_DECORATION_TYPES = [...PROFILE_DECORATION_ITEM_TYPES];

export const MOBILE_INVENTORY_CATEGORY_DEFINITIONS: Readonly<
    Record<MobileInventoryCategory, MobileInventoryCategoryDefinition>
> = Object.freeze({
    emojis: {
        labelKey: 'inventory.category_emojis',
        tabs: [
            {
                key: 'custom',
                labelKey: 'inventory.tab_custom',
                source: 'file',
                fileTags: ['emoji', 'emojianimated'],
                params: {}
            },
            {
                key: 'exclusive',
                labelKey: 'inventory.tab_exclusive',
                source: 'inventory',
                params: {
                    types: ['emoji'],
                    notFlags: ['ugc'],
                    archived: false
                }
            },
            {
                key: 'archived',
                labelKey: 'inventory.tab_archived',
                source: 'inventory',
                params: {
                    types: ['emoji'],
                    archived: true
                }
            }
        ]
    },
    stickers: {
        labelKey: 'inventory.category_stickers',
        tabs: [
            {
                key: 'custom',
                labelKey: 'inventory.tab_custom',
                source: 'file',
                fileTags: ['sticker'],
                params: {}
            },
            {
                key: 'exclusive',
                labelKey: 'inventory.tab_exclusive',
                source: 'inventory',
                params: {
                    types: ['sticker'],
                    notFlags: ['ugc'],
                    archived: false
                }
            },
            {
                key: 'archived',
                labelKey: 'inventory.tab_archived',
                source: 'inventory',
                params: {
                    types: ['sticker'],
                    archived: true
                }
            }
        ]
    },
    items: {
        labelKey: 'inventory.category_items',
        tabs: [
            {
                key: 'all',
                labelKey: 'inventory.tab_all_items',
                source: 'inventory',
                params: {
                    types: ['bundle', 'prop'],
                    notFlags: ['ugc'],
                    archived: false
                }
            },
            {
                key: 'archived',
                labelKey: 'inventory.tab_archived',
                source: 'inventory',
                params: {
                    types: ['bundle', 'prop'],
                    archived: true
                }
            }
        ]
    },
    cosmetics: {
        labelKey: 'inventory.category_cosmetics',
        tabs: [
            {
                key: 'profile-decorations',
                labelKey: 'inventory.tab_profile_decorations',
                source: 'inventory',
                params: {
                    types: PROFILE_DECORATION_TYPES,
                    notFlags: ['ugc'],
                    archived: false
                }
            },
            {
                key: 'drones',
                labelKey: 'inventory.tab_drones',
                source: 'inventory',
                params: {
                    types: ['droneskin'],
                    notFlags: ['ugc'],
                    archived: false
                }
            },
            {
                key: 'portals',
                labelKey: 'inventory.tab_portals',
                source: 'inventory',
                params: {
                    types: ['portalskin'],
                    notFlags: ['ugc'],
                    archived: false
                }
            },
            {
                key: 'warp-effects',
                labelKey: 'inventory.tab_warp_effects',
                source: 'inventory',
                params: {
                    types: ['warpeffect'],
                    notFlags: ['ugc'],
                    archived: false
                }
            },
            {
                key: 'loading-screens',
                labelKey: 'inventory.tab_loading_screens',
                source: 'empty',
                params: {}
            },
            {
                key: 'archived',
                labelKey: 'inventory.tab_archived',
                source: 'inventory',
                params: {
                    types: [
                        'droneskin',
                        'portalskin',
                        'warpeffect',
                        ...PROFILE_DECORATION_TYPES
                    ],
                    archived: true
                }
            }
        ]
    },
    prints: {
        labelKey: 'inventory.category_prints',
        tabs: [
            {
                key: 'all',
                labelKey: 'inventory.tab_prints_all',
                source: 'prints',
                params: {}
            },
            {
                key: 'favorites',
                labelKey: 'inventory.tab_prints_favorites',
                source: 'prints',
                params: {}
            },
            {
                key: 'others',
                labelKey: 'inventory.tab_prints_others',
                source: 'prints',
                params: {}
            }
        ]
    }
});

/**
 * 作用域键：拍立得的三个筛选子页签共用同一份数据（桌面也是一次拉取、
 * 收藏筛选纯前端），所以它们落到同一个键上，不重复发命令。
 */
export function mobileInventoryScopeKey(
    category: MobileInventoryCategory,
    tab: string
): string {
    return category === 'prints' ? 'prints' : `${category}:${tab}`;
}

/** 该子页签是否只列 VRChat 官方（非 UGC）条目（桌面 `isVrcExclusiveInventoryTab`）。 */
export function isVrcExclusiveMobileInventoryTab(
    tab: MobileInventoryTabDefinition
): boolean {
    return (
        tab.source === 'inventory' &&
        (tab.params.notFlags?.includes('ugc') ?? false)
    );
}

/**
 * 「显示 VRC 表情/贴纸」关闭时，表情 / 贴纸分类不展示 VRChat 官方（exclusive）子页签
 * （桌面 `visibleInventoryTabs`，口径一字不改）。
 */
export function visibleMobileInventoryTabs(
    category: MobileInventoryCategory,
    tabs: readonly MobileInventoryTabDefinition[],
    { showVrcEmojis, showVrcStickers }: MobileInventoryVisibility
): MobileInventoryTabDefinition[] {
    if (category !== 'emojis' && category !== 'stickers') {
        return [...tabs];
    }
    const showVrc = category === 'emojis' ? showVrcEmojis : showVrcStickers;
    return showVrc
        ? [...tabs]
        : tabs.filter((tab) => !isVrcExclusiveMobileInventoryTab(tab));
}

/** 当前分类下可见的子页签。 */
export function visibleMobileInventoryTabsForCategory(
    category: MobileInventoryCategory,
    visibility: MobileInventoryVisibility
): MobileInventoryTabDefinition[] {
    return visibleMobileInventoryTabs(
        category,
        MOBILE_INVENTORY_CATEGORY_DEFINITIONS[category].tabs,
        visibility
    );
}

/**
 * 生效的子页签：记住的子页签被偏好隐藏时回落到第一个可见子页签
 * （桌面 `InventoryPage` 里 `categorySubTab` 的同款收敛）。
 */
export function resolveMobileInventorySubTab(
    category: MobileInventoryCategory,
    requestedTab: string,
    visibility: MobileInventoryVisibility
): string {
    const visibleTabs = visibleMobileInventoryTabsForCategory(
        category,
        visibility
    );
    return visibleTabs.some((tab) => tab.key === requestedTab)
        ? requestedTab
        : (visibleTabs[0]?.key ?? '');
}

export function resolveMobileInventoryTab(
    category: MobileInventoryCategory,
    tab: string
): MobileInventoryTabDefinition | null {
    return (
        MOBILE_INVENTORY_CATEGORY_DEFINITIONS[category].tabs.find(
            (entry) => entry.key === tab
        ) ?? null
    );
}

/** 拍立得筛选子页签 → 收藏筛选值。 */
export function mobilePrintFilterOfTab(
    tab: string
): MobileInventoryPrintFilter {
    return tab === 'favorites' || tab === 'others' ? tab : 'all';
}

/**
 * 库存查询条件 → `app__vrchat_media_inventory_items_get` 的 `params`
 * （与桌面 `collectInventoryItems` 落到后端时的拼法一致：逗号连接、`order=newest`）。
 */
export function buildMobileInventoryListParams(
    query: MobileInventoryQuery,
    { n, offset }: { n: number; offset: number }
): InventoryListParams {
    const types = (query.types ?? []).join(',');
    const notFlags = (query.notFlags ?? []).join(',');
    const params: InventoryListParams = {
        n,
        offset,
        order: 'newest'
    };
    if (types) {
        params.types = types;
    }
    if (notFlags) {
        params.notFlags = notFlags;
    }
    if (typeof query.archived === 'boolean') {
        params.archived = query.archived;
    }
    return params;
}

/** 桌面 `getLatestFileUrl`。 */
export function getLatestFileUrl(
    file: Pick<MediaFileRecord, 'versions'>
): string {
    const versions = Array.isArray(file?.versions) ? file.versions : [];
    return versions.at(-1)?.file?.url ?? '';
}

/** 桌面 `getUsefulDisplayName`：没有可用名字（只有 id / `file_xxx_blob`）时返回空串。 */
export function getUsefulDisplayName(
    file: Partial<Pick<MediaFileRecord, 'displayName' | 'name' | 'id'>>
): string {
    const displayName = String(file?.displayName || '').trim();
    const name = String(file?.name || '').trim();
    const id = String(file?.id || '').trim();
    const visibleName = displayName || name;

    if (
        !visibleName ||
        visibleName === id ||
        /^file_[\w-]+_blob$/i.test(visibleName)
    ) {
        return '';
    }

    return visibleName;
}

/** 桌面 `MediaAssetTile.shortAssetId`。 */
export function shortMobileAssetId(value: string): string {
    const text = value.trim();
    if (!text) {
        return '';
    }
    if (text.length <= 18) {
        return text;
    }
    return `${text.slice(0, 10)}...${text.slice(-6)}`;
}

/** 文件行去重 + 倒序（桌面 `loadInventoryFileRows` 的口径：新的在前）。 */
export function normalizeMobileFileRows(
    rows: readonly MobileInventoryRow[]
): MobileInventoryRow[] {
    const seen = new Set<string>();
    const deduped: MobileInventoryRow[] = [];
    for (const row of rows) {
        const id = String(row?.id ?? '').trim();
        if (!id || seen.has(id)) {
            continue;
        }
        seen.add(id);
        deduped.push(row);
    }
    return deduped.reverse();
}

/** 拍立得按拍摄时间倒序（桌面 `refreshPrints` 的排序）。 */
export function sortMobilePrintRows(
    rows: readonly MobilePrintRow[]
): MobilePrintRow[] {
    return [...rows].sort(
        (left, right) =>
            new Date(right?.timestamp || right?.createdAt || 0).getTime() -
            new Date(left?.timestamp || left?.createdAt || 0).getTime()
    );
}

const PROFILE_DECORATION_MOBILE_LABEL_KEYS: Record<string, string> = {
    'dialog.inventory.icon_frame': 'inventory.type_icon_frame',
    'dialog.inventory.profile_effect': 'inventory.type_profile_effect',
    'dialog.inventory.nameplate_effect': 'inventory.type_nameplate_effect'
};

/** 领域层给的桌面文案键 → 手机端文案键。 */
export function mobileProfileDecorationTypeLabelKey(
    itemType: unknown
): string | null {
    const desktopKey = resolveProfileDecorationTypeLabelKey(itemType);
    if (!desktopKey) {
        return null;
    }
    return PROFILE_DECORATION_MOBILE_LABEL_KEYS[desktopKey] ?? null;
}

export type MobileInventoryItemView = {
    id: string;
    title: string;
    description: string;
    imageUrl: string;
    /** 大图预览地址：资料装饰优先用动画 / 底图资源（桌面同口径）。 */
    previewUrl: string;
    /** 原始时间串（界面自己格式化）。 */
    createdAt: string;
    /** 资料装饰的类型文案键；其他类型没有。 */
    typeLabelKey: string | null;
    /** 原始类型串（没有类型文案时兜底显示）。 */
    typeLabel: string;
    archived: boolean;
    equipped: boolean;
    /** 主动作：礼包 = 拆开；可装备的资料装饰 = 装备 / 卸下；其余没有主动作。 */
    primaryAction: 'consume-bundle' | 'equip' | 'unequip' | null;
};

/**
 * 库存行视图（桌面 `InventoryItemCard` 的同款计算）。
 *
 * `ownerUserId` 是这一行所属的取数账号：装备判定里的 holder 校验必须跟着它走
 * （桌面动作里用的是 `actingUserId || currentUserId`）。
 */
export function buildMobileInventoryItemView(
    row: MobileInventoryRow,
    ownerUserId: string
): MobileInventoryItemView {
    const id = String(row?.id ?? '').trim();
    const itemType = resolveInventoryType(row);
    const typeLabelKey = mobileProfileDecorationTypeLabelKey(itemType);
    const imageUrl = resolveInventoryImageUrl(row);
    const mutation = resolveProfileDecorationMutation(row, ownerUserId);
    const name = resolveInventoryName(row);

    return {
        id,
        title: name || shortMobileAssetId(id),
        description: resolveInventoryDescription(row),
        imageUrl,
        previewUrl: typeLabelKey
            ? resolveProfileDecorationPreviewUrl(row)
            : imageUrl,
        createdAt: String(row?.created_at || row?.createdAt || ''),
        typeLabelKey,
        typeLabel: itemType,
        archived: isArchivedInventoryItem(row),
        equipped: isEquippedProfileDecoration(row),
        primaryAction:
            itemType === 'bundle'
                ? 'consume-bundle'
                : mutation
                  ? mutation.action === 'unequip'
                      ? 'unequip'
                      : 'equip'
                  : null
    };
}

export type MobileInventoryFileBadge = {
    key: string;
    label: string;
    /** 单位文案键（例如 fps / 帧）；没有就不拼。 */
    unitKey?: string;
};

export type MobileInventoryFileView = {
    id: string;
    title: string;
    imageUrl: string;
    badges: MobileInventoryFileBadge[];
    /** 表情 / 贴纸不显示文件名（桌面 `hideFileName`）。 */
    hideTitle: boolean;
};

/** 文件行视图（桌面 `InventoryFileCard`：表情才带动画参数徽标）。 */
export function buildMobileInventoryFileView(
    row: MobileInventoryRow,
    category: MobileInventoryCategory
): MobileInventoryFileView {
    const id = String(row?.id ?? '').trim();
    const displayName = getUsefulDisplayName(row);
    const badges: MobileInventoryFileBadge[] = [];

    if (category === 'emojis') {
        if (row?.loopStyle) {
            badges.push({ key: 'loopStyle', label: String(row.loopStyle) });
        }
        if (row?.animationStyle) {
            badges.push({
                key: 'animationStyle',
                label: String(row.animationStyle)
            });
        }
        if (row?.framesOverTime) {
            badges.push({
                key: 'fps',
                label: String(row.framesOverTime),
                unitKey: 'inventory.unit_fps'
            });
        }
        if (row?.frames) {
            badges.push({
                key: 'frames',
                label: String(row.frames),
                unitKey: 'inventory.unit_frames'
            });
        }
    }

    return {
        id,
        title: displayName || shortMobileAssetId(id),
        imageUrl: getLatestFileUrl(row),
        badges,
        hideTitle: category === 'emojis' || category === 'stickers'
    };
}

export type MobilePrintView = {
    id: string;
    imageUrl: string;
    note: string;
    /** 预览 / 替代文本用标题（桌面：备注优先，其次拍立得 id）。 */
    title: string;
    timestamp: string;
    worldName: string;
    authorName: string;
};

/** 拍立得行视图（桌面 `GalleryPrintsTab` 的图片换算口径：512 分辨率）。 */
export function buildMobilePrintView(
    print: MobilePrintRow,
    endpointDomain: string | null
): MobilePrintView {
    const id = String(print?.id ?? '').trim();
    const note = String(print?.note ?? '').trim();
    return {
        id,
        imageUrl: convertFileUrlToImageUrl(
            print?.files?.image || '',
            512,
            endpointDomain
        ),
        note,
        title: note || id,
        timestamp: String(print?.timestamp || print?.createdAt || ''),
        worldName: String(print?.worldName ?? '').trim(),
        authorName: String(print?.authorName ?? '').trim()
    };
}

/** 本地筛选（只过滤已加载的行，不发任何命令）：库存 / 文件行。 */
export function matchesMobileInventorySearch(
    row: MobileInventoryRow,
    query: string
): boolean {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
        return true;
    }
    const haystack = [
        resolveInventoryName(row),
        resolveInventoryDescription(row),
        resolveInventoryType(row),
        String(row?.displayName ?? ''),
        String(row?.name ?? ''),
        String(row?.id ?? '')
    ]
        .join('\n')
        .toLowerCase();
    return haystack.includes(normalized);
}

/** 本地筛选：拍立得（备注 / 世界 / 作者 / id）。 */
export function matchesMobilePrintSearch(
    print: MobilePrintRow,
    query: string
): boolean {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
        return true;
    }
    const haystack = [
        String(print?.note ?? ''),
        String(print?.worldName ?? ''),
        String(print?.authorName ?? ''),
        String(print?.id ?? '')
    ]
        .join('\n')
        .toLowerCase();
    return haystack.includes(normalized);
}
