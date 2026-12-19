import { useEffect, useMemo, useState } from 'react';

import type { FavoriteKind } from '@/domain/favorites/types';
import { useTileSelectionState } from '@/lib/useTileSelectionState';

import type { FavoriteItem } from './favoritesTypes';

export function useFavoritesSelectionState({
    contentItems,
    kind,
    resetToken
}: {
    contentItems: FavoriteItem[];
    kind: FavoriteKind;
    /**
     * 切换分组 / 账号 / 收藏类型时变化：清空选择并退出多选模式。
     * （离开页面时组件卸载，状态自然丢弃。）
     */
    resetToken: string;
}) {
    const contentKeys = useMemo(
        () => contentItems.map((item) => item.key),
        [contentItems]
    );
    const selection = useTileSelectionState({
        keys: contentKeys,
        resetToken
    });
    const [bulkModeActive, setBulkModeActive] = useState(false);

    // 选中项由 useTileSelectionState 按 resetToken 同步清空，这里只负责退出多选模式。
    useEffect(() => {
        setBulkModeActive(false);
    }, [resetToken]);

    const selectedContentItems = useMemo(
        () =>
            contentItems.filter((item) =>
                selection.selectedKeysSet.has(item.key)
            ),
        [contentItems, selection.selectedKeysSet]
    );
    const avatarSelectionActionsDisabled =
        kind === 'avatar' &&
        selectedContentItems.some((item) => item.source !== 'remote');

    function enterBulkMode() {
        setBulkModeActive(true);
    }

    function exitBulkMode() {
        setBulkModeActive(false);
        selection.clearSelection();
    }

    return {
        ...selection,
        avatarSelectionActionsDisabled,
        bulkModeActive,
        enterBulkMode,
        exitBulkMode,
        selectedContentItems
    };
}
