import { RefreshCwIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { formatRelativeTime } from '@/lib/dateTime';
import { Button } from '@/ui/shadcn/button';

import type { AccountSyncStatus } from '../../bindings';
import { enterMobileAccountAddMode } from '../../runtime/mobileAccountAddController';
import {
    loadMobileAccounts,
    removeMobileAccount,
    setMobileAccountSyncMode,
    setMobileMultiAccountEnabled
} from '../../runtime/mobileAccountsController';
import {
    useMobileAccountsStore,
    type MobileAccountRow
} from '../../state/mobileAccountsStore';
import type { MobileAccountSyncMode } from '../../state/mobileAccountSyncMode';
import { MobileAvatar } from '../MobileAvatar';
import {
    SettingsChipGroup,
    SettingsFailure,
    SettingsRow,
    SettingsSection,
    SettingsStatus,
    SettingsSwitchRow
} from './SettingsPrimitives';

const SYNC_LABEL_KEYS: Record<AccountSyncStatus, string> = {
    idle: 'settings.accounts_sync_idle',
    syncing: 'settings.accounts_sync_syncing',
    stale_credentials: 'settings.accounts_sync_stale',
    realtime: 'settings.accounts_sync_realtime',
    logged_out: 'settings.accounts_sync_logged_out'
};

const SYNC_MODES: readonly MobileAccountSyncMode[] = [
    'realtime',
    'polling',
    'off'
];

const SYNC_MODE_LABEL_KEYS: Record<MobileAccountSyncMode, string> = {
    realtime: 'settings.accounts_sync_mode_realtime',
    polling: 'settings.accounts_sync_mode_polling',
    off: 'settings.accounts_sync_mode_off'
};

function AccountRow({
    row,
    showSyncMode
}: {
    row: MobileAccountRow;
    showSyncMode: boolean;
}) {
    const { t } = useTranslation('mobile');
    const [busy, setBusy] = useState(false);
    const [confirmingRemove, setConfirmingRemove] = useState(false);
    const [removeFailed, setRemoveFailed] = useState(false);

    // 「未同步」只用于从没同步过的账号；同步过的账号显示「同步于 3 分钟前」，
    // 否则省电档（仅定时轮询）的账号在两次轮询之间会一直挂着「未同步」。
    // 当前账号走主会话：温备 / 第二通道的状态对它没有意义，不显示。
    const statusDetail = (() => {
        if (row.isCurrent) {
            return '';
        }
        if (row.syncStatus === 'idle' && row.lastSyncedAt) {
            const parsed = Date.parse(row.lastSyncedAt);
            const relative = Number.isFinite(parsed)
                ? formatRelativeTime(parsed, {
                      style: 'short',
                      minUnit: 'minute'
                  })
                : '';
            if (relative) {
                return t('settings.accounts_sync_last', { time: relative });
            }
        }
        return row.syncStatus ? t(SYNC_LABEL_KEYS[row.syncStatus]) : '';
    })();

    const details = [
        statusDetail,
        row.friendCount === null
            ? ''
            : t('settings.accounts_friends', { count: row.friendCount }),
        row.unreadNotificationCount
            ? t('settings.accounts_unread', {
                  count: row.unreadNotificationCount
              })
            : ''
    ].filter(Boolean);

    const handleModeChange = (mode: MobileAccountSyncMode) => {
        if (busy || mode === row.syncMode) {
            return;
        }
        const previous = row.syncMode;
        setBusy(true);
        void setMobileAccountSyncMode(row.userId, mode)
            .catch(() => {
                // 失败时按后端落库值回滚（store 里仍是旧值）。
                useMobileAccountsStore
                    .getState()
                    .setSyncMode(row.userId, previous);
            })
            .finally(() => setBusy(false));
    };

    const handleRemove = () => {
        if (busy) {
            return;
        }
        setBusy(true);
        setRemoveFailed(false);
        void removeMobileAccount(row.userId)
            .catch(() => {
                // 后端没删成：这一行还在，给一行错误提示，不动列表。
                setRemoveFailed(true);
            })
            .finally(() => {
                setBusy(false);
                setConfirmingRemove(false);
            });
    };

    return (
        <div className="border-border flex flex-col gap-3 border-b px-4 py-3 last:border-b-0">
            <div className="flex min-h-13 items-center gap-3">
                <MobileAvatar imageUrl={row.iconUrl} name={row.displayName} />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-base">
                            {row.displayName}
                        </span>
                        {row.isCurrent ? (
                            <span className="border-border text-muted-foreground shrink-0 rounded-full border px-2 py-0.5 text-xs">
                                {t('settings.accounts_current')}
                            </span>
                        ) : null}
                    </div>
                    {details.length ? (
                        <span className="text-muted-foreground truncate text-xs">
                            {details.join(' · ')}
                        </span>
                    ) : null}
                </div>
                {/* 移除只对非当前账号开放（当前账号退出登录走「退出登录」）。 */}
                {!row.isCurrent ? (
                    confirmingRemove ? (
                        <span className="flex shrink-0 items-center gap-1">
                            <button
                                type="button"
                                disabled={busy}
                                onClick={handleRemove}
                                className="text-destructive min-h-11 px-2 text-sm disabled:opacity-50"
                            >
                                {t('settings.accounts_remove_confirm')}
                            </button>
                            <button
                                type="button"
                                disabled={busy}
                                onClick={() => setConfirmingRemove(false)}
                                className="text-muted-foreground min-h-11 px-2 text-sm disabled:opacity-50"
                            >
                                {t('settings.cancel')}
                            </button>
                        </span>
                    ) : (
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmingRemove(true)}
                            className="text-muted-foreground min-h-11 shrink-0 px-2 text-sm disabled:opacity-50"
                        >
                            {t('settings.accounts_remove')}
                        </button>
                    )
                ) : null}
            </div>
            {confirmingRemove ? (
                <p className="text-muted-foreground text-xs leading-relaxed">
                    {t('settings.accounts_remove_hint')}
                </p>
            ) : null}
            {/* 当前账号走主通道（会话账号），没有档位可选；其余账号给三档。 */}
            {showSyncMode && !row.isCurrent ? (
                <div
                    role="group"
                    aria-label={t('settings.accounts_sync_mode_label')}
                >
                    <SettingsChipGroup
                        options={SYNC_MODES.map((mode) => ({
                            value: mode,
                            label: t(SYNC_MODE_LABEL_KEYS[mode])
                        }))}
                        value={row.syncMode}
                        disabled={busy}
                        onChange={(value) =>
                            handleModeChange(value as MobileAccountSyncMode)
                        }
                    />
                </div>
            ) : null}
            {removeFailed ? (
                <SettingsFailure
                    message={t('settings.accounts_remove_failed')}
                />
            ) : null}
        </div>
    );
}

/**
 * 多账号区块：总开关 + 已保存账号列表 + 每账号同步档位（实时 / 省电 / 停用）。
 *
 * 档位是三态而不是开关：`accountRealtime_<userId>` 一个键同时管温备轮询与第二
 * 实时通道，写 false = 整体停用，所以「只轮询不建连」只能用「键缺失」表达
 * （见 `state/mobileAccountSyncMode`）。
 */
export function AccountsSettingsSection() {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    const { status, error, multiAccountEnabled, rows } =
        useMobileAccountsStore();
    const [saving, setSaving] = useState(false);
    const [refreshing, setRefreshing] = useState(false);

    useEffect(() => {
        void loadMobileAccounts();
    }, []);

    const refresh = () => {
        setRefreshing(true);
        void loadMobileAccounts().finally(() => setRefreshing(false));
    };

    const handleAddAccount = () => {
        // 走独立会话的添加通道：当前账号保持登录，不受影响。
        enterMobileAccountAddMode();
        navigate('/login');
    };

    const handleMasterToggle = (enabled: boolean) => {
        const previous = multiAccountEnabled;
        setSaving(true);
        void setMobileMultiAccountEnabled(enabled)
            .catch(() => {
                useMobileAccountsStore
                    .getState()
                    .setMultiAccountEnabled(previous);
            })
            .finally(() => setSaving(false));
    };

    const showSyncMode = multiAccountEnabled && rows.length > 1;

    return (
        <SettingsSection
            title={t('settings.section_accounts')}
            footer={t('settings.accounts_aggregate_note')}
        >
            <SettingsSwitchRow
                label={t('settings.accounts_master_title')}
                description={t('settings.accounts_master_desc')}
                checked={multiAccountEnabled}
                disabled={status === 'loading' || saving}
                onCheckedChange={handleMasterToggle}
            />

            <SettingsRow
                label={t('settings.accounts_list_title')}
                description={
                    showSyncMode
                        ? t('settings.accounts_sync_mode_desc')
                        : undefined
                }
            >
                {status === 'loading' ? (
                    <SettingsStatus busy>
                        {t('settings.loading')}
                    </SettingsStatus>
                ) : null}
                {status === 'error' ? (
                    <SettingsFailure
                        message={t('settings.accounts_load_failed')}
                        detail={error}
                    />
                ) : null}
                {status === 'ready' && rows.length === 0 ? (
                    <SettingsStatus>
                        {t('settings.accounts_empty')}
                    </SettingsStatus>
                ) : null}
                <Button
                    type="button"
                    variant="outline"
                    className="h-11 self-start rounded-xl"
                    disabled={refreshing || status === 'loading'}
                    onClick={refresh}
                >
                    <RefreshCwIcon />
                    {t('settings.retry')}
                </Button>
                {/* 单账号时标题栏不显示账号切换器（与桌面「多账号 UI 可见」口径一致），
                    所以「添加账号」必须在这里也有入口，否则第一个账号之外加不进来。 */}
                <Button
                    type="button"
                    variant="outline"
                    className="h-11 self-start rounded-xl"
                    onClick={handleAddAccount}
                >
                    {t('accounts.add.entry')}
                </Button>
            </SettingsRow>

            {rows.map((row) => (
                <AccountRow
                    key={row.userId}
                    row={row}
                    showSyncMode={showSyncMode}
                />
            ))}
        </SettingsSection>
    );
}
