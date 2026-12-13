import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useRoutes } from 'react-router';

import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import { MobileAccountBoundLockedState } from '../components/accounts/MobileAccountBoundLockedState';
import { resolveMobileAccountBoundLock } from '../components/accounts/mobileAccountBoundRoutes';
import { MobileAccountScopeButton } from '../components/accounts/MobileAccountScopeButton';
import { MobileAccountScopeSheet } from '../components/accounts/MobileAccountScopeSheet';
import { useMobileAccountScopeMode } from '../components/accounts/useMobileAccountScope';
import { MobileOnboardingHost } from '../components/onboarding/MobileOnboardingHost';
import { FreeStoreItemNotice } from '../components/store/FreeStoreItemNotice';
import { findMobileRoute, mobileRoutes } from '../routes';
import {
    hydrateMobileAccountScope,
    startMobileAccountScopeWatch
} from '../runtime/mobileAccountScopeController';
import { MobilePageHeader } from './MobilePageHeader';
import { MobileTabBar } from './MobileTabBar';

/**
 * 移动端外壳：系统风格标题栏 + 页面栈 + 底部标签栏。
 *
 * 桌面是「三栏 + 底栏 + 自绘标题栏」，手机端只保留单列：
 * - 标签页常驻底部标签栏；
 * - 推入页（设置 / 好友资料 / 功能占位）隐藏标签栏、标题栏带返回按钮；
 * - 登录页全屏，无标题栏。
 * 左右安全区（横屏刘海）在这里统一留白。
 *
 * 本波次新增（多账号聚合 / 聚焦）：
 * - 标题栏右侧的账号入口 + 底部切换抽屉（单账号 / 总开关关时不渲染）；
 * - 账号范围水合与在场轮询（多账号 UI 可见时）；
 * - 账号绑定页面（动态 / 通知 / 搜索 / 好友资料）在聚合态与「聚焦非活跃账号」时
 *   **整页锁定**：不渲染页面，改渲染锁定态 —— 聚合只读、聚焦才是该账号完整的 VRCX。
 */
export function MobileShell() {
    const { t } = useTranslation('mobile');
    const location = useLocation();
    const navigate = useNavigate();
    const element = useRoutes(mobileRoutes);
    const match = findMobileRoute(location.pathname);
    const route = match?.route ?? null;
    const [scopeSheetOpen, setScopeSheetOpen] = useState(false);

    const isLoggedIn = useSessionStore((state) => state.isLoggedIn);
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const { mode, multiAccountUi, focusedUserId, activeUserId } =
        useMobileAccountScopeMode();

    // 账号范围首帧水合；换会话账号后重来（聚焦是会话内的临时筛选，不跨会话）。
    useEffect(() => {
        if (!isLoggedIn) {
            return;
        }
        void hydrateMobileAccountScope();
    }, [isLoggedIn, currentUserId]);

    // 多账号 UI 可见时才轮询各账号在场（单账号用户零开销）。
    useEffect(() => {
        if (!isLoggedIn || !multiAccountUi) {
            return undefined;
        }
        return startMobileAccountScopeWatch();
    }, [isLoggedIn, multiAccountUi]);

    const title = route
        ? (route.resolveTitle?.(match?.params ?? {}) ?? t(route.titleKey))
        : '';

    const handleBack = () => {
        // 首次进入就落在推入页时没有可回退的历史，落到该页的父级。
        if (location.key !== 'default') {
            navigate(-1);
            return;
        }
        navigate(route?.backTo ?? '/friends', { replace: true });
    };

    const lockReason = resolveMobileAccountBoundLock({
        routePath: route?.path,
        mode,
        focusedUserId,
        activeUserId
    });

    return (
        <div
            className="bg-background text-foreground flex h-full min-h-0 flex-col"
            style={{
                paddingLeft: 'var(--mobile-safe-left)',
                paddingRight: 'var(--mobile-safe-right)'
            }}
        >
            {route?.header ? (
                <MobilePageHeader
                    title={title}
                    showBack={Boolean(route.back)}
                    onBack={handleBack}
                    actions={
                        <MobileAccountScopeButton
                            onOpen={() => setScopeSheetOpen(true)}
                        />
                    }
                />
            ) : null}
            <main className="relative flex min-h-0 flex-1 flex-col">
                {lockReason ? (
                    <MobileAccountBoundLockedState reason={lockReason} />
                ) : (
                    element
                )}
            </main>
            {route?.tab ? <MobileTabBar /> : null}
            {/* 免费商店物品提示：与路由无关的常驻组件（登录后自己计时检查、
                聚合态 / 未登录 / 开关关闭时不发命令）。 */}
            <FreeStoreItemNotice />
            {/* 新手向导：登录就绪后自动弹一次（已读标记落 configs，带 mobile_ 前缀）；
                手动重播入口在设置页「关于」里。 */}
            <MobileOnboardingHost />
            <MobileAccountScopeSheet
                open={scopeSheetOpen}
                onClose={() => setScopeSheetOpen(false)}
            />
        </div>
    );
}
