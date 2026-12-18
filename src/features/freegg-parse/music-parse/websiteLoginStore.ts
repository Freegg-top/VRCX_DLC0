/**
 * freegg 网站账号登录对话框的开关。
 *
 * 原来的入口在「歌单/单曲解析」页，那个页面已经删掉；媒体工具里「登录网站账号」
 * 的按钮改用 `openWebsiteLoginDialog()` 直接叫出登录对话框（宿主挂在
 * `src/app/GlobalHosts.tsx`）。
 */

import { create } from 'zustand';

type WebsiteLoginDialogState = {
    open: boolean;
    openDialog: () => void;
    closeDialog: () => void;
};

export const useWebsiteLoginDialogStore = create<WebsiteLoginDialogState>(
    (set) => ({
        open: false,
        openDialog: () => {
            set({ open: true });
        },
        closeDialog: () => {
            set({ open: false });
        }
    })
);

/** 不在组件里也能叫出登录对话框（toast 上的按钮、任务面板上的按钮）。 */
export function openWebsiteLoginDialog(): void {
    useWebsiteLoginDialogStore.getState().openDialog();
}
