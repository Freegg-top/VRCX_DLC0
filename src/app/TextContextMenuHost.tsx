import { useCallback, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { TextContextMenu } from '@/components/context-menu/TextContextMenu';
import { requestQuickSearch } from '@/features/search/searchPageStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { setTextInputContextMenuQuickSearchHandler } from '@/ui/text-input-context-menu';

/**
 * 全局「文字右键菜单」的挂载点。
 *
 * 菜单本体在 components 里（不能依赖 features），快捷搜索要写搜索页 store、
 * 并跳到搜索页，这两件事在这里接上；标准 Input / Textarea 自带的菜单（src/ui，
 * 不能依赖 features / 路由）通过注册口拿同一个处理函数。macOS 上 router 已经把
 * 右键全部拦掉，这里不再接管。
 */
export function TextContextMenuHost() {
    const hostPlatform = useRuntimeStore(
        (state) => state.hostCapabilities.platform
    );
    const navigate = useNavigate();
    const { pathname, search } = useLocation();
    const enabled = hostPlatform !== 'macos';

    const handleQuickSearch = useCallback(
        (text: string) => {
            requestQuickSearch(text);
            const nextSearch = new URLSearchParams(search);
            nextSearch.set('tab', 'user');
            navigate(
                { pathname: '/search', search: `?${nextSearch.toString()}` },
                // 已经在搜索页：只改查询参数，不往历史里再压一条。
                { replace: pathname === '/search' }
            );
        },
        [navigate, pathname, search]
    );

    useEffect(() => {
        if (!enabled) {
            return undefined;
        }
        setTextInputContextMenuQuickSearchHandler(handleQuickSearch);
        return () => {
            setTextInputContextMenuQuickSearchHandler(null);
        };
    }, [enabled, handleQuickSearch]);

    if (!enabled) {
        return null;
    }

    return <TextContextMenu onQuickSearch={handleQuickSearch} />;
}
