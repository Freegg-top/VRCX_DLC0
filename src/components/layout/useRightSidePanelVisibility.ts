import { useCallback, useEffect } from 'react';

import {
    STORAGE_KEYS,
    readStoredText,
    removeStored
} from '@/lib/browserStorage';
import { setRightSidebarOpenPreference } from '@/services/preferencesService';
import { useNavigationCacheStore } from '@/state/navigationCacheStore';
import { useShellStore } from '@/state/shellStore';

import {
    isSidePanelForcedHiddenPath,
    resolveSidePanelPathname
} from './sidePanelRoutes';

const legacyRouteOpenStateStorageKey = STORAGE_KEYS.rightSidebarRouteOpenState;

/**
 * 右栏可见性 = 用户的全局开关为开 **且** 当前路由不在「强制收起」白名单里。
 *
 * 白名单（见 sidePanelRoutes.ts）目前是小B站、网易云、频道页与放映厅：这些页面里右栏始终收起，
 * 但**不改写**用户的开关与它的持久化值 —— 离开页面后按用户记住的开关恢复，
 * 在页面里退出应用也不会丢偏好。
 *
 * 三个切换入口（标题栏按钮 / 全局快捷键 / mac 原生菜单）都走 `toggleSidePanelOpen`：
 * 在强制收起的页面里它是空操作，所以三处都不生效，用户偏好保持原样。
 *
 * 启动恢复上次页面时入口是 `/`，重定向要到 effect 里才发生：这一帧按「将要恢复到
 * 的页面」判断（见 resolveSidePanelPathname），免得强制收起的页面先闪一帧右栏。
 */
export function useRightSidePanelVisibility(pathname: string) {
    const rightSidebarOpen = useShellStore((state) => state.rightSidebarOpen);
    const rememberedRoute = useNavigationCacheStore((state) => state.lastRoute);
    const sidePanelForcedHidden = isSidePanelForcedHiddenPath(
        resolveSidePanelPathname(pathname, rememberedRoute)
    );

    useEffect(() => {
        // 旧版本写下的「按路由的右栏开关」已经没有任何消费者：直接清掉，
        // 免得它们被当成「用户显式关过」而让右栏在这些路由上消失。
        if (readStoredText(legacyRouteOpenStateStorageKey) !== null) {
            removeStored(legacyRouteOpenStateStorageKey);
        }
    }, []);

    const toggleSidePanelOpen = useCallback(() => {
        if (sidePanelForcedHidden) {
            // 强制收起的页面里切换不生效：右栏保持收起，用户记住的开关原样保留。
            return;
        }
        void setRightSidebarOpenPreference(!rightSidebarOpen);
    }, [rightSidebarOpen, sidePanelForcedHidden]);

    return {
        /** 实际是否显示右栏（已扣除强制收起的路由）。 */
        sidePanelOpen: rightSidebarOpen && !sidePanelForcedHidden,
        /** 当前路由是否强制收起右栏（按钮禁用态 / 悬停提示用）。 */
        sidePanelForcedHidden,
        /** 用户记住的开关原值（强制收起的页面里也不会被改写）。 */
        rightSidebarOpenPreference: rightSidebarOpen,
        toggleSidePanelOpen
    };
}
