import { useCallback, useEffect } from 'react';

import {
    STORAGE_KEYS,
    readStoredText,
    removeStored
} from '@/lib/browserStorage';
import { setRightSidebarOpenPreference } from '@/services/preferencesService';
import { useShellStore } from '@/state/shellStore';

const legacyRouteOpenStateStorageKey = STORAGE_KEYS.rightSidebarRouteOpenState;

/**
 * 右栏可见性：任何路由都跟随全局开关。
 *
 * 定案「任何页面都保持右栏（方便切换聚焦账号）」——历史上按路由默认隐藏右栏的
 * 白名单已清空（见 sidePanelRoutes.ts），这里把按路由分支的死代码一并删掉：
 * `routeKey` / `setSidePanelOpen` / 按路由的 localStorage 开关都不再有消费者。
 *
 * `pathname` 形参保留是为了不改动调用方签名（AppShellLayout / 标题栏 / 全局快捷键
 * / mac 原生菜单都传了当前路径）。
 */
export function useRightSidePanelVisibility(_pathname: string) {
    const rightSidebarOpen = useShellStore((state) => state.rightSidebarOpen);

    useEffect(() => {
        // 旧版本写下的「按路由的右栏开关」已经没有任何消费者：直接清掉，
        // 免得它们被当成「用户显式关过」而让右栏在这些路由上消失。
        if (readStoredText(legacyRouteOpenStateStorageKey) !== null) {
            removeStored(legacyRouteOpenStateStorageKey);
        }
    }, []);

    const toggleSidePanelOpen = useCallback(() => {
        void setRightSidebarOpenPreference(!rightSidebarOpen);
    }, [rightSidebarOpen]);

    return {
        sidePanelOpen: rightSidebarOpen,
        toggleSidePanelOpen
    };
}
