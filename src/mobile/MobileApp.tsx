import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HashRouter, Navigate, useLocation } from 'react-router';

import { queryClient } from '@/lib/queryClient';
import i18n from '@/services/i18nService';
import { useSessionStore } from '@/state/sessionStore';
import { Spinner } from '@/ui/shadcn/spinner';

import { MOBILE_NAMESPACE } from './i18n/mobileStrings';
import { accountsEn, accountsZhCN } from './i18n/strings/accounts';
import { bootstrapMobileSessionWithAutoLogin } from './runtime/mobileSessionBootstrapController';
import { MobileShell } from './shell/MobileShell';
import { useMobileAccountAddStore } from './state/mobileAccountAddStore';
import { useMobileAuthStore } from './state/mobileAuthStore';

/**
 * 本波次（多账号聚合 / 聚焦）自带的文案注册。
 *
 * `mobileStrings.ts` 是聚合器、属于另一个代理的文件；这里在模块加载期把
 * `strings/accounts.ts` 挂到同一命名空间（深合并），不抢那个文件。
 * 两个语言包结构一致（`accountsEn: typeof accountsZhCN`），漏键会在类型检查时暴露。
 */
i18n.addResourceBundle('zh-CN', MOBILE_NAMESPACE, accountsZhCN, true, true);
i18n.addResourceBundle('en', MOBILE_NAMESPACE, accountsEn, true, true);

function MobileSplash() {
    const { t } = useTranslation('mobile');
    return (
        <div className="bg-background text-foreground flex h-full min-h-0 flex-col items-center justify-center gap-3">
            <Spinner className="size-7" />
            <p className="text-muted-foreground text-sm">
                {t('boot.connecting')}
            </p>
        </div>
    );
}

/**
 * 会话门卫：冷启动先向后端要一次运行时快照（后端已有会话时直接恢复），
 * 没有会话时用已存凭据自动登录一次；都走不通才落到登录页。
 * 引导期间一直停在启动屏，不闪登录页。
 *
 * 例外：**添加账号模式**下已登录用户会停在登录页（走独立会话的命令，
 * 当前账号保持登录），退出添加模式后自动送回好友页。
 */
function MobileSessionGate() {
    const location = useLocation();
    const booting = useMobileAuthStore((state) => state.booting);
    const isLoggedIn = useSessionStore((state) => state.isLoggedIn);
    const addModeActive = useMobileAccountAddStore((state) => state.active);
    const [bootstrapping, setBootstrapping] = useState(true);

    useEffect(() => {
        let cancelled = false;
        void bootstrapMobileSessionWithAutoLogin().finally(() => {
            if (!cancelled) {
                setBootstrapping(false);
            }
        });
        return () => {
            cancelled = true;
        };
    }, []);

    if (booting || bootstrapping) {
        return <MobileSplash />;
    }

    const onLoginRoute = location.pathname === '/login';
    // 例外：登出状态下允许停在设置页。「导入桌面数据」要求先登出（应用从启动起
    // 就持有数据库），导入完成后才能重启；设置页各区块在无会话时都按「未登录」
    // 降级，不会崩。其它路由登出后照旧回登录页（从设置页按返回也会回到登录页）。
    const onSettingsRoute = location.pathname === '/settings';
    // 会话丢了（登出 / 凭据失效）时添加模式自动失效，回到普通登录页。
    const addMode = addModeActive && isLoggedIn;
    if (isLoggedIn && onLoginRoute && !addMode) {
        return <Navigate to="/friends" replace />;
    }
    if (!isLoggedIn && !onLoginRoute && !onSettingsRoute) {
        return <Navigate to="/login" replace />;
    }

    return <MobileShell />;
}

export function MobileApp() {
    return (
        <QueryClientProvider client={queryClient}>
            <HashRouter>
                <MobileSessionGate />
            </HashRouter>
        </QueryClientProvider>
    );
}
