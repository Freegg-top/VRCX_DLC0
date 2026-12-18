// freegg 网站账号登录对话框的全局宿主（挂 `src/app/GlobalHosts.tsx`）。
//
// 媒体工具的「登录网站账号」入口叫出它；网易云页有自己的登录对话框，不走这里。

import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useStore } from 'zustand';

import { toast } from '@/services/toastService';

import { useFreeggLogin } from './useFreeggLogin';
import { WebsiteLoginDialog } from './WebsiteLogin';
import { useWebsiteLoginDialogStore } from './websiteLoginStore';

export function WebsiteLoginDialogHost() {
    const { t } = useTranslation();
    const open = useStore(useWebsiteLoginDialogStore, (state) => state.open);
    const closeDialog = useStore(
        useWebsiteLoginDialogStore,
        (state) => state.closeDialog
    );

    // 登录成功：收起对话框并给一句提示，用户回去重试刚才那个任务即可。
    const handleLoggedIn = useCallback(
        (username: string) => {
            closeDialog();
            toast.add({
                type: 'success',
                title: t('view.freegg_parse.logged_in_as', { name: username })
            });
        },
        [closeDialog, t]
    );
    const login = useFreeggLogin(handleLoggedIn);

    return (
        <WebsiteLoginDialog
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    closeDialog();
                }
            }}
            login={login}
        />
    );
}
