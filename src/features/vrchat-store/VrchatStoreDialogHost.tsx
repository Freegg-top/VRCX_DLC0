import { lazy, Suspense } from 'react';

import { useRuntimeStore } from '@/state/runtimeStore';

const LazyVrchatStoreDialog = lazy(() =>
    import('./VrchatStoreDialog').then((module) => ({
        default: module.VrchatStoreDialog
    }))
);

/**
 * 商城对话框的全局宿主（挂 `src/app/GlobalHosts.tsx`）。
 *
 * 工具入口（`toolActionService`）只负责把 `systemHosts.vrchatStoreOpen` 置 true，
 * 真正的对话框在 features 里 —— `src/components/**` 禁止 import `@/features/**`，
 * 所以它不挂在 `ToolsDialogsHost`。
 */
export function VrchatStoreDialogHost() {
    const open = useRuntimeStore((state) =>
        Boolean(state.systemHosts.vrchatStoreOpen)
    );
    const setSystemHostOpen = useRuntimeStore(
        (state) => state.setSystemHostOpen
    );

    if (!open) {
        return null;
    }

    return (
        <Suspense fallback={null}>
            <LazyVrchatStoreDialog
                open={open}
                onOpenChange={(next) =>
                    setSystemHostOpen('vrchatStoreOpen', next)
                }
            />
        </Suspense>
    );
}
