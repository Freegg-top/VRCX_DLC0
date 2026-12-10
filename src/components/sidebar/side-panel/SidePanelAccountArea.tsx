import { LayersIcon, LockIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { AccountCluster } from '@/components/accounts/AccountCluster';
import { useAccounts } from '@/components/accounts/useAccounts';
import { useMultiAccountUi } from '@/components/accounts/useMultiAccountMode';
import { requestPrivacyLock } from '@/services/privacyLockService';
import { toast } from '@/services/toastService';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { HintTooltip } from '@/ui/hint-tooltip';
import { Button } from '@/ui/shadcn/button';

/**
 * 右侧栏最右边那条竖排图标栏（rail）顶部的账号区：
 * 工具按钮（回到聚合模式 / 隐私锁定）+ 竖排账号头像，与 tab 图标同一列。
 *
 * - 「回到聚合模式」只在多账号可见或正处于聚焦时渲染（单账号没有
 *   「聚合」概念，不给死图标）；聚合态置灰但保留悬停提示（不用原生
 *   disabled——那会连 tooltip 一起杀掉），聚焦态是唯一可点时刻。
 * - 隐私锁定是独立图标按钮，放在账号头像之下（原「⋯」菜单里只剩这一项，
 *   整个菜单已退役）。
 * - 账号头像 / 聚焦 / 右键管理菜单见 AccountCluster。
 *
 * rail 在窗口最右缘，所有 tooltip 一律往左弹。
 */
export function SidePanelAccountArea() {
    const { t } = useTranslation();
    // 账号区自己水合注册表（与自账号卡同一条路径），空账号时不渲染任何东西。
    const { accounts } = useAccounts();
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
    const restoreMergedView = useAccountScopeStore(
        (state) => state.restoreMergedView
    );
    const restoreLabel = t('accounts.restore_merged_button');
    const multiAccountUi = useMultiAccountUi();
    // 回到聚合只在多账号形态（或总开关关但视角还卡在聚焦）时有意义。
    const showRestoreMerged = multiAccountUi || Boolean(focusedUserId);

    function handleLock() {
        requestPrivacyLock().catch((error: unknown) => {
            toast.add({
                type: 'error',
                title:
                    error instanceof Error
                        ? error.message
                        : t('privacy_lock.error.failed')
            });
        });
    }

    if (accounts.length === 0) {
        return null;
    }

    return (
        <div
            data-side-panel-account-area=""
            // 纯竖排：与 rail 的 tab 图标列同宽同节奏（40px 行宽）。
            // gap 8px：聚焦头像呼吸峰值比 28px 按钮盒外扩 5.44px，
            // 上下相邻的图标按钮（28px）净空仍有 ≈ 2.56px（≥ 2px）。
            className="flex shrink-0 flex-col items-center gap-2"
        >
            {/* 回到聚合：常态显示，聚合态置灰（悬停提示保留，聚焦态可点） */}
            {showRestoreMerged ? (
                <HintTooltip label={restoreLabel} side="left">
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        data-side-panel-restore-merged=""
                        aria-disabled={!focusedUserId}
                        className="text-muted-foreground hover:text-foreground shrink-0 data-[aria-disabled=true]:pointer-events-auto data-[aria-disabled=true]:opacity-50"
                        onClick={() => {
                            if (!focusedUserId) {
                                return;
                            }
                            restoreMergedView();
                        }}
                    >
                        <LayersIcon />
                    </Button>
                </HintTooltip>
            ) : null}
            <AccountCluster />
            <HintTooltip
                label={t('privacy_lock.action.lock_tooltip')}
                side="left"
            >
                <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    data-side-panel-privacy-lock=""
                    className="text-muted-foreground shrink-0"
                    onClick={handleLock}
                >
                    <LockIcon />
                </Button>
            </HintTooltip>
            {/* 账号区与 tab 图标列之间的细分隔线 */}
            <span
                aria-hidden="true"
                className="bg-border my-1 h-px w-4 shrink-0"
            />
        </div>
    );
}
