import { PlusIcon, WifiIcon, WifiOffIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { useNowMs } from '@/lib/useNowMs';
import { cn } from '@/lib/utils';
import { loginAccount } from '@/services/accountLoginService';
import { removeAccountFromList } from '@/services/accountRegistryService';
import {
    enterDemoAccountWithFeedback,
    exitDemoAccountWithFeedback
} from '@/services/demoAccountService';
import {
    DEMO_ACCOUNT_BUILD_ENABLED,
    isDemoAccountUserId
} from '@/shared/accounts/demoAccount';
import type { AccountRecord } from '@/shared/accounts/identity';
import { getSettingDeepLinkPath } from '@/shared/constants/settingsManifest';
import { MINUTE_MS } from '@/shared/constants/time';
import { useAccountAddDialogStore } from '@/state/accountAddDialogStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';
import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuGroup,
    ContextMenuItem,
    ContextMenuLabel,
    ContextMenuSeparator,
    ContextMenuTrigger
} from '@/ui/shadcn/context-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

import { ACCOUNT_ADDED_FADE_CLASS_NAME } from './accountAddedFade';
import { AccountAvatar } from './AccountAvatar';
import {
    ACCOUNT_FOCUS_BREATHE_CLASS_NAME,
    ACCOUNT_FOCUS_RING_ATTRIBUTE,
    ACCOUNT_FOCUS_RING_CLASS_NAME,
    ACCOUNT_FOCUS_RING_PULSE_CLASS_NAME
} from './accountFocusEffect';
import { accountTooltipText } from './accountSyncStatus';
import { DemoAccountBadge } from './DemoAccountBadge';
import { useAccountRealtimeEnabled } from './useAccountRealtimeEnabled';
import { useAccounts } from './useAccounts';
import { useMultiAccountUi } from './useMultiAccountMode';

/** 「账号设置…」深链：设置页社交 tab 的账号卡（多账号模式总开关所在行）。 */
const ACCOUNT_SETTINGS_SETTING_ID = 'social.accounts.multi-account';

/** 侧栏账号区最多直出 4 个头像，其余折叠成 +N。 */
export const ACCOUNT_CLUSTER_MAX_VISIBLE = 4;

/** 侧栏竖排头像按钮：28px（title bar 的 20px 等比放大一档）。 */
const AVATAR_BUTTON_CLASS_NAME =
    'relative inline-flex size-7 shrink-0 items-center justify-center rounded-full p-0';

/** 侧栏账号区头像尺寸（AccountAvatar 的像素尺寸）。 */
const AVATAR_SIZE = 28;

/**
 * 头像之间的间距（gap-3 = 12px）。
 *
 * 几何预算：相邻头像的视觉外沿在呼吸峰值也必须留 ≥ 2px 净空 ——
 * 聚焦头像 36px × 1.08 = 38.88px（半径 19.44px）+ 邻居槽位色环 34px（半径 17px）
 * ⇒ 圆心距 ≥ 38.44px ⇒ 间距 ≥ 10.44px。8px 会让峰值互相压到（−0.44px），
 * 所以取 12px（峰值净空 ≈ 3.56px）。
 */
const AVATAR_GAP_CLASS_NAME = 'gap-3';

/**
 * 聚焦态的选中底（18% 聚焦色）+ 2px 聚焦色环（画在头像自带槽位色环之外）。
 * 颜色由 globals.css 的 `.account-focus-ring` 给（主题主色，缺省语义在线绿）；
 * `pulse` 时色环随呼吸做明暗脉冲（不外扩，不占额外净空）。
 */
function AccountFocusRing({ pulse }: { pulse: boolean }) {
    return (
        <span
            aria-hidden="true"
            {...{ [ACCOUNT_FOCUS_RING_ATTRIBUTE]: '' }}
            className={cn(
                ACCOUNT_FOCUS_RING_CLASS_NAME,
                'pointer-events-none absolute -inset-0.5 rounded-full',
                pulse && ACCOUNT_FOCUS_RING_PULSE_CLASS_NAME
            )}
        />
    );
}

/**
 * 头像 + 提示 + 右键管理菜单的组合体。
 * Tooltip 与 ContextMenu 都用 Base UI 的 render 链式合成到同一个按钮上。
 */
function AccountClusterEntry({
    account,
    canFocus,
    isFocused,
    tooltip,
    children
}: {
    account: AccountRecord;
    /** 多账号 UI 不可见（单账号 / 总开关关）时不提供聚焦动作。 */
    canFocus: boolean;
    isFocused: boolean;
    tooltip: string;
    children: React.ReactElement;
}) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const toggleFocus = useAccountScopeStore((state) => state.toggleFocus);
    const restoreMergedView = useAccountScopeStore(
        (state) => state.restoreMergedView
    );
    // 「重新登录」的条件判断需要知道当前会话账号（会话账号不重登自己）。
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    // 与设置页账号卡的开关共用同一份状态（accountRealtimeStore）。
    const {
        enabled: realtimeEnabled,
        saving,
        setEnabled
    } = useAccountRealtimeEnabled(account.userId);
    const name = account.displayName || account.username || account.userId;
    const online = realtimeEnabled === true;
    const isDemo = isDemoAccountUserId(account.userId);
    const isCurrent = account.userId === currentUserId;

    return (
        <ContextMenu>
            <Tooltip>
                <TooltipTrigger
                    render={<ContextMenuTrigger render={children} />}
                />
                <TooltipContent side="left">{tooltip}</TooltipContent>
            </Tooltip>
            <ContextMenuContent className="w-56">
                <ContextMenuGroup>
                    {isDemo ? (
                        <ContextMenuLabel className="flex items-center gap-1.5">
                            <DemoAccountBadge />
                        </ContextMenuLabel>
                    ) : null}
                    {/* 聚焦 / 恢复合流只在多账号 UI 可见时提供（否则是死动作） */}
                    {canFocus ? (
                        isFocused ? (
                            <ContextMenuItem
                                onClick={() => restoreMergedView()}
                            >
                                {t('accounts.restore_merged')}
                            </ContextMenuItem>
                        ) : (
                            <ContextMenuItem
                                onClick={() => toggleFocus(account.userId)}
                            >
                                {t('accounts.focus_account', { name })}
                            </ContextMenuItem>
                        )
                    ) : null}
                    {/* 在线 / 离线：所有账号平级都有（会话账号关掉后由
                        Rust 轮换自动把内部会话切给下一个在线账号）；
                        示例账号不连接真实实时通道，不提供该开关 */}
                    {isDemo ? null : (
                        <ContextMenuItem
                            data-account-realtime-toggle={account.userId}
                            disabled={saving}
                            onClick={() => setEnabled(!online)}
                        >
                            {online ? <WifiOffIcon /> : <WifiIcon />}
                            {online
                                ? t('accounts.realtime.set_offline')
                                : t('accounts.realtime.set_online')}
                        </ContextMenuItem>
                    )}
                    <ContextMenuItem
                        onClick={() => {
                            void navigate(
                                getSettingDeepLinkPath(
                                    ACCOUNT_SETTINGS_SETTING_ID
                                )
                            );
                        }}
                    >
                        {t('accounts.account_settings')}
                    </ContextMenuItem>
                </ContextMenuGroup>
                {isDemo && (isCurrent || DEMO_ACCOUNT_BUILD_ENABLED) ? (
                    <>
                        <ContextMenuSeparator />
                        <ContextMenuGroup>
                            {/* 示例账号切换不走真实登录流程：进入 / 退出分别调
                                app__demo_account_enter / app__demo_account_exit */}
                            {isCurrent ? (
                                <ContextMenuItem
                                    data-account-demo-exit=""
                                    onClick={() =>
                                        void exitDemoAccountWithFeedback()
                                    }
                                >
                                    {t('accounts.demo.exit')}
                                </ContextMenuItem>
                            ) : (
                                <ContextMenuItem
                                    data-account-demo-switch=""
                                    onClick={() =>
                                        void enterDemoAccountWithFeedback()
                                    }
                                >
                                    {t('accounts.demo.switch')}
                                </ContextMenuItem>
                            )}
                        </ContextMenuGroup>
                    </>
                ) : null}
                <ContextMenuSeparator />
                <ContextMenuGroup>
                    {(account.syncStatus === 'stale_credentials' ||
                        account.session === 'offline') &&
                        account.userId !== currentUserId &&
                        !isDemo && (
                            <ContextMenuItem
                                onClick={() =>
                                    void loginAccount(account.userId)
                                }
                            >
                                {t('accounts.relogin')}
                            </ContextMenuItem>
                        )}
                    {/* 移除 = 隐藏 + 删凭据（历史数据保留，重新添加即恢复） */}
                    <ContextMenuItem
                        data-account-remove={account.userId}
                        onClick={() =>
                            void removeAccountFromList(account.userId, name)
                        }
                    >
                        {t('accounts.remove_from_list')}
                    </ContextMenuItem>
                </ContextMenuGroup>
            </ContextMenuContent>
        </ContextMenu>
    );
}

/**
 * 右侧栏最右竖排图标栏（rail）里的账号区：28px 头像竖排（gap 12px）+ [+] + 溢出 +N。
 *
 * 点击聚焦、再点恢复合流；右键打开管理菜单。
 * 单账号（或「多账号模式」总开关关）时不上色环，只留 1px 中性描边，
 * 且不提供聚焦动作 —— 与今天的单账号形态逐字节一致。
 * tooltip 带温备态（同步中… / 凭据过期 / 同步于 N 分钟前），分钟粒度刷新；
 * rail 贴着窗口右缘，所以 tooltip 一律往左弹。
 * 聚焦头像带选中底 + 2px 聚焦色环 + 呼吸（见 accountFocusEffect）。
 */
export function AccountCluster() {
    const { t } = useTranslation();
    const { accounts, identitiesById, focusedUserId } = useAccounts();
    const toggleFocus = useAccountScopeStore((state) => state.toggleFocus);
    const multiAccountUi = useMultiAccountUi();
    const reducedMotionAndBlur = usePreferencesStore(
        (state) => state.reducedMotionAndBlur
    );
    // 刚添加成功的账号播放一次 120ms 淡入（设计稿 §7）。
    const recentlyAddedUserId = useAccountAddDialogStore(
        (state) => state.recentlyAddedUserId
    );
    const nowMs = useNowMs({ intervalMs: MINUTE_MS });

    if (accounts.length === 0) {
        return null;
    }

    const visibleAccounts = accounts.slice(0, ACCOUNT_CLUSTER_MAX_VISIBLE);
    const overflowAccounts = accounts.slice(ACCOUNT_CLUSTER_MAX_VISIBLE);
    // 单账号 / 总开关关：单账号样式（无色环）。
    const ringless = !multiAccountUi;
    // 聚焦态下把未聚焦的账号压暗，聚焦项保持全彩（不新增任何视觉 token）。
    const hasFocus = multiAccountUi && Boolean(focusedUserId);
    // 呼吸动画：reducedMotionAndBlur 时静止，只保留色环 + 选中底。
    const focusBreatheClassName =
        !reducedMotionAndBlur && ACCOUNT_FOCUS_BREATHE_CLASS_NAME;
    // 色环明暗脉冲与呼吸同开同关（系统 prefers-reduced-motion 由
    // motion-reduce:animate-none 兜底）。
    const focusRingPulse = !reducedMotionAndBlur;

    return (
        <div
            data-account-cluster=""
            // rail 内：整列居中（头像 / +N / [+] 都在 40px 行宽的中线上）。
            className={cn(
                'flex shrink-0 flex-col items-center',
                AVATAR_GAP_CLASS_NAME
            )}
        >
            {visibleAccounts.map((account) => {
                const identity = identitiesById[account.userId] ?? null;
                const name =
                    account.displayName || account.username || account.userId;
                const isFocused =
                    multiAccountUi && focusedUserId === account.userId;
                return (
                    <AccountClusterEntry
                        key={account.userId}
                        account={account}
                        canFocus={multiAccountUi}
                        isFocused={isFocused}
                        tooltip={accountTooltipText(t, account, name, nowMs)}
                    >
                        <button
                            type="button"
                            aria-label={t('accounts.focus_account', { name })}
                            aria-pressed={isFocused}
                            data-account-cluster-item={account.userId}
                            className={cn(
                                AVATAR_BUTTON_CLASS_NAME,
                                hasFocus && !isFocused && 'opacity-60',
                                isFocused && focusBreatheClassName,
                                recentlyAddedUserId === account.userId &&
                                    ACCOUNT_ADDED_FADE_CLASS_NAME
                            )}
                            onClick={() => {
                                if (multiAccountUi) {
                                    toggleFocus(account.userId);
                                }
                            }}
                        >
                            {isFocused ? (
                                <AccountFocusRing pulse={focusRingPulse} />
                            ) : null}
                            <AccountAvatar
                                account={account}
                                identity={identity}
                                size={AVATAR_SIZE}
                                ringless={ringless}
                                // 多账号形态才挂角标：单账号 / 总开关关时头像
                                // 保持逐字节原样（只有 1px 中性描边）。
                                showMark={!ringless}
                            />
                        </button>
                    </AccountClusterEntry>
                );
            })}
            {overflowAccounts.length > 0 ? (
                <AccountClusterEntry
                    account={overflowAccounts[0]}
                    canFocus={multiAccountUi}
                    isFocused={
                        multiAccountUi &&
                        focusedUserId === overflowAccounts[0].userId
                    }
                    tooltip={t('accounts.overflow_tooltip', {
                        count: overflowAccounts.length
                    })}
                >
                    <button
                        type="button"
                        data-account-cluster-overflow=""
                        aria-label={t('accounts.overflow_tooltip', {
                            count: overflowAccounts.length
                        })}
                        className={cn(
                            'text-muted-foreground hover:text-foreground relative inline-flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] leading-none font-medium tabular-nums',
                            hasFocus &&
                                focusedUserId !== overflowAccounts[0].userId &&
                                'opacity-60',
                            multiAccountUi &&
                                focusedUserId === overflowAccounts[0].userId &&
                                focusBreatheClassName
                        )}
                        style={{
                            boxShadow: '0 0 0 1px var(--stroke-default)'
                        }}
                        onClick={() => {
                            if (multiAccountUi) {
                                toggleFocus(overflowAccounts[0].userId);
                            }
                        }}
                    >
                        {multiAccountUi &&
                        focusedUserId === overflowAccounts[0].userId ? (
                            <AccountFocusRing pulse={focusRingPulse} />
                        ) : null}
                        +{overflowAccounts.length}
                    </button>
                </AccountClusterEntry>
            ) : null}
            <Tooltip>
                <TooltipTrigger
                    render={
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t('accounts.add_account')}
                            data-account-cluster-add=""
                            className="text-muted-foreground hover:text-foreground size-7 min-w-7 rounded-md px-0 hover:bg-(--state-hover-surface)"
                            onClick={() => {
                                // shell 级模态：不跳路由，当前账号保持登录。
                                useAccountAddDialogStore
                                    .getState()
                                    .setOpen(true);
                            }}
                        >
                            <PlusIcon className="size-4" />
                        </Button>
                    }
                />
                <TooltipContent side="left">
                    {t('accounts.add_account')}
                </TooltipContent>
            </Tooltip>
        </div>
    );
}
