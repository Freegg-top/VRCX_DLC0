// 进入 B 站页面时把右侧好友栏收起来一次，离开页面时还原成进入前的状态。
//
// 右栏的开关是全局的（`useRightSidePanelVisibility`）。规则：
// - 路由变成 `/mini-bili` 时记下此刻的开关（原始状态），开着就关掉；
// - 离开 `/mini-bili`（切到别的路由，或页面卸载）时还原成原始状态：
//   原始是开、现在关着 → 重新打开；原始是关、现在开着 → 关掉；已经一致就不动；
// - 页面里用户自己怎么开关都行：同一趟访问里不会再自动关。
//
// 「这一趟访问」记在模块级：页面重挂载（StrictMode、key 变化）不会把已经被
// 自动关掉的右栏当成原始状态重记一遍。卸载时的还原延后一拍执行，
// 同一拍里又挂上来的实例会把这次还原取消掉。

import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';

import { useRightSidePanelVisibility } from '@/components/layout/useRightSidePanelVisibility';

export const MINI_BILI_PATHNAME = '/mini-bili';

/** 进入页面那一刻的右栏状态；null = 当前没有在访问页面。 */
let visitOriginal: boolean | null = null;
/** 挂载中的 hook 实例数。 */
let mounted = 0;
/** 已经排了一个延后的「离开」还原。 */
let leaveScheduled = false;

type SidePanelState = {
    sidePanelOpen: boolean;
    toggleSidePanelOpen: () => void;
};

/** 还原成进入页面时的状态；已经一致就什么都不做。 */
function restore(state: SidePanelState): void {
    const original = visitOriginal;
    if (original === null) {
        return;
    }
    visitOriginal = null;
    if (original !== state.sidePanelOpen) {
        state.toggleSidePanelOpen();
    }
}

/** 测试用：清掉模块级的访问记录与排队的还原。 */
export function resetAutoHideFriendsSidebar(): void {
    visitOriginal = null;
    mounted = 0;
    leaveScheduled = false;
}

export function useAutoHideFriendsSidebar(): void {
    const { pathname } = useLocation();
    const { sidePanelOpen, toggleSidePanelOpen } =
        useRightSidePanelVisibility(pathname);
    const stateRef = useRef<SidePanelState>({
        sidePanelOpen,
        toggleSidePanelOpen
    });

    // 最新的开关与动作留给「离开」时用（那时代码已经不在渲染里了）
    useEffect(() => {
        stateRef.current = { sidePanelOpen, toggleSidePanelOpen };
    });

    // 路由：进入页面记一次原始状态并收起右栏；切到别的路由就还原
    useEffect(() => {
        if (pathname !== MINI_BILI_PATHNAME) {
            restore(stateRef.current);
            return;
        }
        if (visitOriginal !== null) {
            // 同一趟访问里的重渲染 / 重挂载：不重记，也不再关
            return;
        }
        const state = stateRef.current;
        visitOriginal = state.sidePanelOpen;
        if (state.sidePanelOpen) {
            state.toggleSidePanelOpen();
        }
    }, [pathname]);

    // 卸载 = 离开页面。还原延后一拍：同一拍里又挂上来的实例会把它取消掉
    useEffect(() => {
        mounted += 1;
        leaveScheduled = false;
        return () => {
            mounted -= 1;
            leaveScheduled = true;
            queueMicrotask(() => {
                if (!leaveScheduled || mounted > 0) {
                    return;
                }
                leaveScheduled = false;
                restore(stateRef.current);
            });
        };
    }, []);
}
