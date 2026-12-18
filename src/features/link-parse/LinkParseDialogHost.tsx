// 「解析链接」弹窗的全局宿主（挂 `src/app/GlobalHosts.tsx`）。
//
// 弹窗本体在 `LinkParseDialog`；任何页面用
// `useLinkParseStore.getState().openDialog(预填链接)` 都能把它叫出来。

import { useStore } from 'zustand';

import { LinkParseDialog } from './LinkParseDialog';
import { useLinkParseStore } from './linkParseStore';

export function LinkParseDialogHost() {
    const open = useStore(useLinkParseStore, (state) => state.open);
    const prefill = useStore(useLinkParseStore, (state) => state.prefill);
    const closeDialog = useStore(
        useLinkParseStore,
        (state) => state.closeDialog
    );

    return (
        <LinkParseDialog
            open={open}
            prefill={prefill}
            onOpenChange={(next) => {
                if (!next) {
                    closeDialog();
                }
            }}
        />
    );
}
