import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

import configRepository from '@/repositories/configRepository';
import { publishPreferenceChanged } from '@/shared/events/preferenceEvents';
import type { FavoriteGroupItem } from '@/shared/utils/sidebarTabLayout';

import type {
    SidePanelArrayPreferenceKey,
    SidePanelBooleanPreferenceKey,
    SidePanelPreferences,
    SidePanelSortMethod,
    SidePanelSortPreferenceKey
} from './side-panel/sidePanelTypes';

type SidePanelSetPrefs = Dispatch<SetStateAction<SidePanelPreferences>>;

type SidePanelSettingsStateInput = {
    allFavoriteGroupKeys: string[];
    orderedFavoriteGroupItems: FavoriteGroupItem[];
    prefs: SidePanelPreferences;
    resolvedSidebarFavoriteGroups: string[];
    setPrefs: SidePanelSetPrefs;
};

function normalizeFavoriteGroupsChange(
    value: string[],
    allKeys: string[]
): string[] {
    if (!Array.isArray(value) || !value.length) {
        return [];
    }
    if (
        value.length >= allKeys.length &&
        allKeys.every((key) => value.includes(key))
    ) {
        return [];
    }
    return value;
}

function moveArrayItem<T>(values: T[], index: number, delta: number): T[] {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= values.length) {
        return values;
    }
    const next = [...values];
    const [item] = next.splice(index, 1);
    next.splice(targetIndex, 0, item);
    return next;
}

const SORT_PREFERENCE_KEYS: SidePanelSortPreferenceKey[] = [
    'sidebarSortMethod1',
    'sidebarSortMethod2',
    'sidebarSortMethod3'
];

/**
 * 旧版 `handleSaveSidebarSortOrder`：次要 / 第三排序方式与前面的重复就清空，
 * 主排序为空时级联清空后面的 —— 否则清掉主排序后，残留的次要排序会悄悄顶上来
 * 当主排序用（菜单上看着是「无」，列表却还按次要排序）。
 */
function normalizeSortMethods(
    prefs: SidePanelPreferences
): SidePanelPreferences {
    const primary: SidePanelSortMethod = prefs.sidebarSortMethod1 || '';
    let secondary: SidePanelSortMethod = prefs.sidebarSortMethod2 || '';
    let tertiary: SidePanelSortMethod = prefs.sidebarSortMethod3 || '';
    if (secondary === primary) {
        secondary = '';
    }
    if (tertiary === primary) {
        tertiary = '';
    }
    if (tertiary === secondary) {
        tertiary = '';
    }
    if (!primary) {
        secondary = '';
    }
    if (!secondary) {
        tertiary = '';
    }
    return {
        ...prefs,
        sidebarSortMethod1: primary,
        sidebarSortMethod2: secondary,
        sidebarSortMethod3: tertiary
    };
}

export function useSidePanelSettingsState({
    allFavoriteGroupKeys,
    orderedFavoriteGroupItems,
    prefs,
    resolvedSidebarFavoriteGroups,
    setPrefs
}: SidePanelSettingsStateInput) {
    const [settingsPopoverOpen, setSettingsPopoverOpen] = useState(false);
    const [favoriteGroupOrderDialogOpen, setFavoriteGroupOrderDialogOpen] =
        useState(false);
    const [favoriteGroupOrderDraft, setFavoriteGroupOrderDraft] = useState<
        FavoriteGroupItem[]
    >([]);
    const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);

    useEffect(() => {
        if (favoriteGroupOrderDialogOpen) {
            setFavoriteGroupOrderDraft(orderedFavoriteGroupItems);
        }
    }, [favoriteGroupOrderDialogOpen, orderedFavoriteGroupItems]);

    function updateBoolPreference(
        key: SidePanelBooleanPreferenceKey,
        value: boolean
    ) {
        setPrefs((current) => ({
            ...current,
            [key]: value
        }));
        void configRepository
            .setBool(key, value)
            .then(() => publishPreferenceChanged(key, value));
    }

    function updateStringPreference(
        key: SidePanelSortPreferenceKey,
        value: SidePanelSortMethod
    ) {
        const nextPrefs = normalizeSortMethods({
            ...prefs,
            [key]: value || ''
        });
        setPrefs(nextPrefs);
        // 级联 / 去重可能连带改了别的键：变化的键都要落盘，并广播给同样读这几个
        // 配置键的消费方（好友页 useFriendsLocationsPreferences、另一个侧栏窗口）。
        for (const sortKey of SORT_PREFERENCE_KEYS) {
            const nextValue = nextPrefs[sortKey] || '';
            if (nextValue === (prefs[sortKey] || '')) {
                continue;
            }
            void configRepository
                .setString(sortKey, nextValue)
                .then(() => publishPreferenceChanged(sortKey, nextValue))
                .catch(() => {});
        }
    }

    function updateArrayPreference(
        key: SidePanelArrayPreferenceKey,
        value: string[]
    ) {
        const nextValue = Array.isArray(value) ? value : [];
        setPrefs((current) => ({
            ...current,
            [key]: nextValue
        }));
        configRepository.setString(key, JSON.stringify(nextValue));
    }

    function updateFavoriteGroupSelection(nextKeys: string[]) {
        updateArrayPreference(
            'sidebarFavoriteGroups',
            normalizeFavoriteGroupsChange(nextKeys, allFavoriteGroupKeys)
        );
    }

    function toggleFavoriteGroup(key: string, checked: boolean) {
        const selected = new Set(resolvedSidebarFavoriteGroups);
        if (checked) {
            selected.add(key);
        } else {
            selected.delete(key);
        }
        updateFavoriteGroupSelection(
            [...selected].filter((value) =>
                allFavoriteGroupKeys.includes(value)
            )
        );
    }

    function confirmFavoriteGroupOrder() {
        const nextOrder = favoriteGroupOrderDraft.map((group) => group.key);
        for (const key of prefs.sidebarFavoriteGroupOrder || []) {
            if (!nextOrder.includes(key)) {
                nextOrder.push(key);
            }
        }
        updateArrayPreference('sidebarFavoriteGroupOrder', nextOrder);
        setFavoriteGroupOrderDialogOpen(false);
    }

    function resetFavoriteGroupOrder() {
        updateArrayPreference('sidebarFavoriteGroupOrder', []);
        setFavoriteGroupOrderDraft(orderedFavoriteGroupItems);
    }

    function moveFavoriteGroupOrder(index: number, delta: number) {
        setFavoriteGroupOrderDraft((current) =>
            moveArrayItem(current, index, delta)
        );
    }

    return {
        favoriteGroupOrderDialogOpen,
        favoriteGroupOrderDraft,
        isAdvancedOpen,
        moveFavoriteGroupOrder,
        resetFavoriteGroupOrder,
        confirmFavoriteGroupOrder,
        settingsPopoverOpen,
        setFavoriteGroupOrderDialogOpen,
        setIsAdvancedOpen,
        setSettingsPopoverOpen,
        toggleFavoriteGroup,
        updateBoolPreference,
        updateStringPreference
    };
}
