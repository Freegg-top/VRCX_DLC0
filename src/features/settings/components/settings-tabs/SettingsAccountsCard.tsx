import { PlusIcon, RefreshCwIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ACCOUNT_ADDED_FADE_CLASS_NAME } from '@/components/accounts/accountAddedFade';
import { AccountAvatar } from '@/components/accounts/AccountAvatar';
import { useAccountRealtimeEnabled } from '@/components/accounts/useAccountRealtimeEnabled';
import { useAccounts } from '@/components/accounts/useAccounts';
import {
    useMultiAccountEnabled,
    useMultiAccountUi
} from '@/components/accounts/useMultiAccountMode';
import { SettingsCard } from '@/components/layout/SettingsCard';
import { cn } from '@/lib/utils';
import { reloadAccountRegistry } from '@/services/accountRegistryService';
import { writeMultiAccountEnabled } from '@/services/multiAccountSettingsService';
import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountAddDialogStore } from '@/state/accountAddDialogStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { Button } from '@/ui/shadcn/button';
import { Switch } from '@/ui/shadcn/switch';

import { Field } from '../SettingsField';

function accountLabel(account: AccountRecord) {
    return account.displayName || account.username || account.userId;
}

function formatCount(value: number | null) {
    return value === null ? '—' : String(value);
}

/**
 * 单账号「在线」开关（新规格一等公民功能；复用 appAccountRealtimeSettingsGet/Set）。
 *
 * 状态由 useAccountRealtimeEnabled 统一持有：标题栏头像右键菜单的
 * 「设为在线 / 设为离线」与这里共用同一份 store，任一处切换另一处立即跟随。
 * `reloadToken` 变化（手动刷新账号列表）时重新读一次 Rust 侧配置。
 */
function AccountRealtimeToggle({
    userId,
    reloadToken
}: {
    userId: string;
    reloadToken: number;
}) {
    const { t } = useTranslation();
    const { enabled, saving, setEnabled } = useAccountRealtimeEnabled(
        userId,
        reloadToken
    );
    const controlId = `settings-account-realtime-${userId}`;
    const label = t('accounts.realtime.toggle_label');

    return (
        <div className="flex shrink-0 flex-col items-end gap-0.5">
            <div className="flex items-center gap-2">
                <label
                    htmlFor={controlId}
                    className="text-xs leading-none font-medium"
                >
                    {label}
                </label>
                <Switch
                    id={controlId}
                    data-settings-account-realtime={userId}
                    aria-label={label}
                    checked={enabled === true}
                    disabled={saving}
                    onCheckedChange={setEnabled}
                />
            </div>
        </div>
    );
}

/**
 * 设置页「账号」卡：列出已保存账号与各自的本地数据量摘要，
 * 每行提供「聚焦 / 恢复合流」动作与「实时连接」开关（活跃账号行不显示），
 * 底部是温备同步总开关。
 *
 * 数据源：`app__account_overview_list`（经 accountRegistryService 映射）。
 * 「添加账号」与标题栏 [+] 共用同一个 shell 级对话框。
 * 顶部「多账号模式」总开关关闭时，账号列表降级为单账号样式：
 * 不显示聚焦动作与「在线」开关，头像退回无色环。
 * TODO(阶段③)：完整账号管理页（拖拽排序）替代本卡。
 */
export function SettingsAccountsCard() {
    const { t } = useTranslation();
    const { accounts, identitiesById, focusedUserId } = useAccounts();
    const toggleFocus = useAccountScopeStore((state) => state.toggleFocus);
    const restoreMergedView = useAccountScopeStore(
        (state) => state.restoreMergedView
    );
    // 「多账号模式」总开关（store 镜像；挂载时幂等水合一次）。
    const multiAccountEnabled = useMultiAccountEnabled();
    // 多账号 UI 可见 = 总开关开 + 账号数 ≥ 2；否则账号列表降级为单账号样式。
    const multiAccountUi = useMultiAccountUi();
    const [multiAccountSaving, setMultiAccountSaving] = useState(false);
    // 刚添加成功的账号播放一次 120ms 淡入（设计稿 §7）。
    const recentlyAddedUserId = useAccountAddDialogStore(
        (state) => state.recentlyAddedUserId
    );
    const [refreshing, setRefreshing] = useState(false);
    // 每账号在线开关的重读令牌：手动刷新账号列表时各行重新读一次 Rust 侧配置。
    const [realtimeReloadToken, setRealtimeReloadToken] = useState(0);

    const refresh = () => {
        setRefreshing(true);
        // 账号列表刷新时，各行的在线开关也重新读一次配置。
        setRealtimeReloadToken((token) => token + 1);
        void reloadAccountRegistry().finally(() => {
            setRefreshing(false);
        });
    };

    const changeMultiAccount = (enabled: boolean) => {
        const previous = multiAccountEnabled;
        // 乐观更新 store（全应用立即跟随），失败时回滚。
        useMultiAccountStore.getState().setEnabled(enabled);
        // 关掉总开关立刻退出聚焦：聚焦态属于多账号 UI。
        if (!enabled) {
            restoreMergedView();
        }
        setMultiAccountSaving(true);
        writeMultiAccountEnabled(enabled)
            .then((saved) => {
                useMultiAccountStore.getState().setEnabled(saved);
                if (!saved) {
                    restoreMergedView();
                }
            })
            .catch((error: unknown) => {
                console.warn(
                    'Failed to update the multi-account setting:',
                    error
                );
                useMultiAccountStore.getState().setEnabled(previous);
            })
            .finally(() => {
                setMultiAccountSaving(false);
            });
    };

    return (
        <SettingsCard
            cardId="social.accounts"
            title={t('accounts.settings.header')}
            description={t('accounts.settings.description')}
            action={
                <div className="flex items-center gap-1">
                    <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        data-settings-account-add=""
                        onClick={() => {
                            useAccountAddDialogStore.getState().setOpen(true);
                        }}
                    >
                        <PlusIcon data-icon="inline-start" />
                        {t('accounts.add_account')}
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('accounts.settings.refresh')}
                        disabled={refreshing}
                        onClick={refresh}
                    >
                        <RefreshCwIcon
                            data-icon="icon"
                            className={cn(refreshing && 'animate-spin')}
                        />
                    </Button>
                </div>
            }
        >
            {/* 顶部：「多账号模式」总开关（关闭后全应用退回单账号样式） */}
            <Field
                settingId="social.accounts.multi-account"
                label={t('accounts.settings.master_toggle_label')}
                description={
                    multiAccountEnabled
                        ? t('accounts.settings.master_toggle_description')
                        : t('accounts.settings.master_toggle_disabled_hint')
                }
                controlId="settings-multi-account"
            >
                <Switch
                    id="settings-multi-account"
                    data-settings-multi-account=""
                    checked={multiAccountEnabled}
                    disabled={multiAccountSaving}
                    onCheckedChange={changeMultiAccount}
                />
            </Field>
            {accounts.length === 0 ? (
                <div className="text-muted-foreground rounded-md border border-dashed px-3 py-2 text-sm">
                    {t('accounts.settings.empty')}
                </div>
            ) : (
                <div className="flex flex-col">
                    {accounts.map((account) => {
                        const identity = identitiesById[account.userId] ?? null;
                        const name = accountLabel(account);
                        const isFocused =
                            multiAccountUi && focusedUserId === account.userId;
                        return (
                            <div
                                key={account.userId}
                                data-settings-account-row={account.userId}
                                className={cn(
                                    'flex items-center gap-3 py-1.5',
                                    recentlyAddedUserId === account.userId &&
                                        ACCOUNT_ADDED_FADE_CLASS_NAME
                                )}
                            >
                                <AccountAvatar
                                    account={account}
                                    identity={identity}
                                    size={20}
                                    ringless={!multiAccountUi}
                                />
                                <div className="flex min-w-0 flex-1 flex-col">
                                    <span className="truncate text-sm font-medium">
                                        {name}
                                    </span>
                                    <span className="text-muted-foreground truncate text-xs tabular-nums">
                                        {t('accounts.summary.friends', {
                                            count: formatCount(
                                                account.friendCount
                                            )
                                        })}
                                        {' · '}
                                        {t('accounts.summary.feed', {
                                            count: formatCount(
                                                account.feedCount
                                            )
                                        })}
                                        {' · '}
                                        {t('accounts.summary.unread', {
                                            count: formatCount(
                                                account.unreadNotificationCount
                                            )
                                        })}
                                    </span>
                                </div>
                                {/* 多账号 UI 可见时所有账号平级给「在线」开关
                                    （会话账号关掉后由 Rust 轮换自动接管） */}
                                {multiAccountUi ? (
                                    <AccountRealtimeToggle
                                        userId={account.userId}
                                        reloadToken={realtimeReloadToken}
                                    />
                                ) : null}
                                {/* 聚焦 / 恢复合流只在多账号 UI 可见时提供 */}
                                {multiAccountUi ? (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="xs"
                                        className="h-6 shrink-0 px-2 text-xs"
                                        aria-pressed={isFocused}
                                        onClick={() =>
                                            isFocused
                                                ? restoreMergedView()
                                                : toggleFocus(account.userId)
                                        }
                                    >
                                        {isFocused
                                            ? t('accounts.restore_merged')
                                            : t('accounts.focus_account', {
                                                  name
                                              })}
                                    </Button>
                                ) : null}
                            </div>
                        );
                    })}
                </div>
            )}
        </SettingsCard>
    );
}
