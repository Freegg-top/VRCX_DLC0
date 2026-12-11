import {
    getEquivalentToolNavKeys,
    getToolsByCategory,
    knownToolKeys,
    normalizePinnedToolKey,
    normalizeQuickAccessToolKeys,
    parseQuickAccessToolKeys,
    quickAccessConfigKey,
    toolCategories
} from '@/shared/constants/tools';
import { safeJsonParse } from '@/shared/utils/json';
import { isRecord } from '@/shared/utils/record';

export const quickAccessDropId = 'tools-quick-access-drop-zone';
export const toolCatalogDropId = 'tools-catalog-drop-zone';

/** 工具页分类折叠状态的配置键（旧版 `VRCX_toolsCategoryCollapsed`）。 */
export const toolsCategoryCollapsedConfigKey = 'VRCX_toolsCategoryCollapsed';

export function toolsCategorySectionId(categoryKey: string): string {
    return `tools-section-${categoryKey}`;
}

/** 解析配置里的折叠表：`{ [分类 key]: true 表示已折叠 }`，脏值一律丢弃。 */
export function parseToolsCategoryCollapsed(
    value: unknown
): Record<string, boolean> {
    const parsed = typeof value === 'string' ? safeJsonParse(value) : value;
    if (!isRecord(parsed)) {
        return {};
    }
    return Object.fromEntries(
        Object.entries(parsed).filter(
            (entry): entry is [string, boolean] => typeof entry[1] === 'boolean'
        )
    );
}

const quickAccessDragPrefix = 'tools-quick-access-tool:';
const catalogDragPrefix = 'tools-catalog-tool:';
export const toolsPageCategories = toolCategories.map((category) => ({
    ...category,
    tools: getToolsByCategory(category.key)
}));

export function getQuickAccessDragId(toolKey: string): string {
    return `${quickAccessDragPrefix}${toolKey}`;
}

export function getCatalogDragId(toolKey: string): string {
    return `${catalogDragPrefix}${toolKey}`;
}

export function collectLayoutKeys(layout: unknown): Set<string> {
    const keys = new Set<string>();
    if (!Array.isArray(layout)) {
        return keys;
    }
    for (const entry of layout) {
        if (!isRecord(entry)) {
            continue;
        }
        if (entry.type === 'item' && typeof entry.key === 'string') {
            keys.add(entry.key);
        } else if (entry.type === 'folder' && Array.isArray(entry.items)) {
            for (const item of entry.items) {
                const key =
                    typeof item === 'string'
                        ? item
                        : isRecord(item) && typeof item.key === 'string'
                          ? item.key
                          : '';
                if (key) {
                    keys.add(key);
                }
            }
        }
    }
    return keys;
}

export function insertToolNavItem(layout: unknown, navKey: string) {
    const nextLayout = Array.isArray(layout) ? [...layout] : [];
    if (collectLayoutKeys(nextLayout).has(navKey)) {
        return nextLayout;
    }
    const insertIndex = nextLayout.findIndex(
        (entry) =>
            isRecord(entry) &&
            entry.type === 'item' &&
            (entry.key === 'tools' || entry.key === 'direct-access')
    );
    if (insertIndex >= 0) {
        nextLayout.splice(insertIndex, 0, { type: 'item', key: navKey });
        return nextLayout;
    }
    return [...nextLayout, { type: 'item', key: navKey }];
}

export function removeToolNavItem(layout: unknown, navKey: string | string[]) {
    const navKeys = new Set(Array.isArray(navKey) ? navKey : [navKey]);

    return (Array.isArray(layout) ? layout : [])
        .map((entry) => {
            if (!isRecord(entry)) {
                return entry;
            }
            if (entry.type === 'item' && typeof entry.key === 'string') {
                return navKeys.has(entry.key) ? null : entry;
            }
            if (entry.type === 'folder' && Array.isArray(entry.items)) {
                const nextItems = entry.items.filter(
                    (item) =>
                        !navKeys.has(
                            typeof item === 'string'
                                ? item
                                : isRecord(item) && typeof item.key === 'string'
                                  ? item.key
                                  : ''
                        )
                );
                return nextItems.length ? { ...entry, items: nextItems } : null;
            }
            return entry;
        })
        .filter(Boolean);
}

export {
    getEquivalentToolNavKeys,
    knownToolKeys,
    normalizePinnedToolKey,
    normalizeQuickAccessToolKeys,
    parseQuickAccessToolKeys,
    quickAccessConfigKey
};
