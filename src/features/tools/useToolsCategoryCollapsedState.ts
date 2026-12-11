import { useEffect, useRef } from 'react';

import configRepository from '@/repositories/configRepository';
import { useNavigationCacheStore } from '@/state/navigationCacheStore';

import {
    parseToolsCategoryCollapsed,
    toolsCategoryCollapsedConfigKey,
    toolsCategorySectionId,
    toolsPageCategories
} from './toolsPageHelpers';

/**
 * 工具页分类折叠状态（旧版 `VRCX_toolsCategoryCollapsed`）。
 *
 * 分类卡片本身的展开/折叠写在导航缓存里，这里把配置表作为跨启动的真源：
 * 启动时用配置覆盖缓存，用户折叠/展开时再写回配置。
 */
export function useToolsCategoryCollapsedState() {
    const settingsCards = useNavigationCacheStore(
        (state) => state.settingsCards
    );
    const setSettingsCardOpen = useNavigationCacheStore(
        (state) => state.setSettingsCardOpen
    );
    const configLoadedRef = useRef(false);

    useEffect(() => {
        let active = true;
        configRepository
            .getString(toolsCategoryCollapsedConfigKey, '{}')
            .then((value) => {
                if (!active) {
                    return;
                }
                const collapsed = parseToolsCategoryCollapsed(value);
                for (const [categoryKey, isCollapsed] of Object.entries(
                    collapsed
                )) {
                    setSettingsCardOpen(
                        toolsCategorySectionId(categoryKey),
                        !isCollapsed
                    );
                }
                configLoadedRef.current = true;
            })
            .catch(() => {
                if (active) {
                    configLoadedRef.current = true;
                }
            });
        return () => {
            active = false;
        };
    }, [setSettingsCardOpen]);

    useEffect(() => {
        if (!configLoadedRef.current) {
            return;
        }
        const collapsed: Record<string, boolean> = {};
        for (const category of toolsPageCategories) {
            const open = settingsCards[toolsCategorySectionId(category.key)];
            if (typeof open === 'boolean') {
                collapsed[category.key] = !open;
            }
        }
        configRepository
            .setString(
                toolsCategoryCollapsedConfigKey,
                JSON.stringify(collapsed)
            )
            .catch((error) => {
                console.debug(
                    '[tools] save collapsed tool categories failed:',
                    error
                );
            });
    }, [settingsCards]);
}
