import { MinusIcon, PlusIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    ConfigSaveFailure,
    ConfigStatusBlock
} from './notifications/ConfigStatusBlocks';
import {
    readMobileConfigBool,
    readMobileConfigInt,
    readMobileConfigString,
    useMobileConfigSettings
} from './notifications/settingsConfigModel';
import {
    SettingsChipGroup,
    SettingsRow,
    SettingsSection,
    SettingsSwitchRow
} from './SettingsPrimitives';
import {
    GROUP_INVITE_AUTO_DECLINE_OPTIONS,
    groupInviteAutoDeclineLabelKey,
    MUTUAL_SYNC_INTERVAL,
    normalizeGroupInviteAutoDeclineValue,
    normalizeMutualSyncInterval,
    parseMutualSyncIntervalDraft,
    stepMutualSyncInterval
} from './social/socialSettingsModel';

const INTERACTION_CONFIG_KEYS = [
    'autoDeclineFriendRequests',
    'autoDeclineGroupInvites'
] as const;

const BIOS_CONFIG_KEYS = [
    'profileBioScanEnabled',
    'mutualSyncIntervalMinutes'
] as const;

const HIDDEN_FEED_CONFIG_KEYS = [
    'feedHiddenUsersHideNotifications',
    'hidePrivateFromFeed'
] as const;

/**
 * 设置页「社交」区块（桌面 `SettingsSocialTab` 的手机端落点）。
 *
 * 只搬手机端有配置键支撑、且后端真的读的那些项：
 * - 互动：自动拒绝好友请求 / 群组邀请（后端实时自动化现读配置）；
 * - 好友简介：后台简介扫描开关 + 共同好友同步间隔（0 = 关闭检测）；
 * - 隐藏动态：被隐藏的用户不发通知 / 不推送私密位置变动通知。
 *
 * 手机端已有的不重做：账号卡片（`AccountsSettingsSection`）、隐藏名单与「隐藏全部动态」
 * （动态页的「排除用户」面板，写的是同一份 `feedHiddenUsers` / `feedHiddenUsersHideAll`）。
 * 桌面专属不搬：最近操作冷却（桌面前端服务，手机端动作不走它）、好友记录里隐藏「移除好友」
 * （桌面表格筛选）、本地好友收藏分组（桌面仪表盘用）。
 */
export function SocialSettingsSection() {
    const { t } = useTranslation('mobile');
    const {
        status,
        values,
        loadError,
        savingKey,
        saveFailure,
        reload,
        commit
    } = useMobileConfigSettings();
    const ready = status === 'ready';
    const busy = !ready || savingKey !== null;

    const autoDeclineFriendRequests = readMobileConfigBool(
        values,
        'autoDeclineFriendRequests',
        false
    );
    const autoDeclineGroupInvites = normalizeGroupInviteAutoDeclineValue(
        readMobileConfigString(values, 'autoDeclineGroupInvites', 'Off')
    );
    const profileBioScanEnabled = readMobileConfigBool(
        values,
        'profileBioScanEnabled',
        false
    );
    const mutualIntervalMinutes = normalizeMutualSyncInterval(
        readMobileConfigInt(
            values,
            'mutualSyncIntervalMinutes',
            MUTUAL_SYNC_INTERVAL.fallback
        )
    );
    const hiddenUsersHideNotifications = readMobileConfigBool(
        values,
        'feedHiddenUsersHideNotifications',
        true
    );
    const hidePrivateFromFeed = readMobileConfigBool(
        values,
        'hidePrivateFromFeed',
        false
    );

    // null = 没有草稿，跟随已落盘的值。
    const [intervalDraft, setIntervalDraft] = useState<string | null>(null);
    const intervalValue = intervalDraft ?? String(mutualIntervalMinutes);
    const intervalDisplay =
        intervalDraft === null
            ? mutualIntervalMinutes
            : parseMutualSyncIntervalDraft(intervalDraft);

    const commitInterval = (draft: string) => {
        const next = parseMutualSyncIntervalDraft(draft);
        setIntervalDraft(String(next));
        void commit('mutualSyncIntervalMinutes', String(next)).then(
            (result) => {
                // 成功 / 失败都交回已落盘的值（失败时界面已经回滚）；
                // 被跳过（另一次写入还没结束）时保留草稿。
                if (result !== 'skipped') {
                    setIntervalDraft(null);
                }
            }
        );
    };

    return (
        <>
            <SettingsSection title={t('settings.social_interaction_title')}>
                <ConfigStatusBlock
                    status={status}
                    loadError={loadError}
                    onRetry={() => void reload()}
                />
                {ready ? (
                    <>
                        <SettingsSwitchRow
                            label={t(
                                'settings.social_auto_decline_friends_title'
                            )}
                            description={t(
                                'settings.social_auto_decline_friends_desc'
                            )}
                            checked={autoDeclineFriendRequests}
                            disabled={busy}
                            onCheckedChange={(checked) => {
                                void commit(
                                    'autoDeclineFriendRequests',
                                    checked ? 'true' : 'false'
                                );
                            }}
                        />
                        <SettingsRow
                            label={t(
                                'settings.social_auto_decline_groups_title'
                            )}
                            description={t(
                                'settings.social_auto_decline_groups_desc'
                            )}
                        >
                            <SettingsChipGroup
                                options={GROUP_INVITE_AUTO_DECLINE_OPTIONS.map(
                                    (value) => ({
                                        value,
                                        label: t(
                                            groupInviteAutoDeclineLabelKey(
                                                value
                                            )
                                        )
                                    })
                                )}
                                value={autoDeclineGroupInvites}
                                disabled={busy}
                                onChange={(value) => {
                                    void commit(
                                        'autoDeclineGroupInvites',
                                        normalizeGroupInviteAutoDeclineValue(
                                            value
                                        )
                                    );
                                }}
                            />
                        </SettingsRow>
                    </>
                ) : null}
                <ConfigSaveFailure
                    failure={saveFailure}
                    keys={INTERACTION_CONFIG_KEYS}
                />
            </SettingsSection>

            {ready ? (
                <>
                    <SettingsSection title={t('settings.social_bios_title')}>
                        <SettingsSwitchRow
                            label={t('settings.social_bio_scan_title')}
                            description={t('settings.social_bio_scan_desc')}
                            checked={profileBioScanEnabled}
                            disabled={busy}
                            onCheckedChange={(checked) => {
                                void commit(
                                    'profileBioScanEnabled',
                                    checked ? 'true' : 'false'
                                );
                            }}
                        />
                        <SettingsRow
                            label={t('settings.social_mutual_interval_title')}
                            description={t(
                                'settings.social_mutual_interval_desc'
                            )}
                        >
                            <div className="flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    aria-label={t(
                                        'settings.social_mutual_interval_decrease'
                                    )}
                                    disabled={
                                        busy ||
                                        intervalDisplay <=
                                            MUTUAL_SYNC_INTERVAL.min
                                    }
                                    onClick={() =>
                                        commitInterval(
                                            String(
                                                stepMutualSyncInterval(
                                                    intervalDisplay,
                                                    -1
                                                )
                                            )
                                        )
                                    }
                                    className="border-border flex size-11 items-center justify-center rounded-full border disabled:opacity-50"
                                >
                                    <MinusIcon className="size-4" />
                                </button>
                                <input
                                    type="number"
                                    inputMode="numeric"
                                    min={MUTUAL_SYNC_INTERVAL.min}
                                    max={MUTUAL_SYNC_INTERVAL.max}
                                    value={intervalValue}
                                    disabled={busy}
                                    aria-label={t(
                                        'settings.social_mutual_interval_title'
                                    )}
                                    onChange={(event) =>
                                        setIntervalDraft(event.target.value)
                                    }
                                    onBlur={() => {
                                        if (intervalDraft !== null) {
                                            commitInterval(intervalDraft);
                                        }
                                    }}
                                    onKeyDown={(event) => {
                                        if (
                                            event.key === 'Enter' &&
                                            intervalDraft !== null
                                        ) {
                                            commitInterval(intervalDraft);
                                        }
                                    }}
                                    className="border-input bg-background focus-visible:border-ring focus-visible:ring-ring/40 h-12 w-24 rounded-xl border px-3 text-center text-base outline-none focus-visible:ring-3 disabled:opacity-50"
                                />
                                <button
                                    type="button"
                                    aria-label={t(
                                        'settings.social_mutual_interval_increase'
                                    )}
                                    disabled={
                                        busy ||
                                        intervalDisplay >=
                                            MUTUAL_SYNC_INTERVAL.max
                                    }
                                    onClick={() =>
                                        commitInterval(
                                            String(
                                                stepMutualSyncInterval(
                                                    intervalDisplay,
                                                    1
                                                )
                                            )
                                        )
                                    }
                                    className="border-border flex size-11 items-center justify-center rounded-full border disabled:opacity-50"
                                >
                                    <PlusIcon className="size-4" />
                                </button>
                                <span className="text-muted-foreground text-sm">
                                    {t('settings.social_mutual_interval_unit')}
                                </span>
                                {intervalDisplay === 0 ? (
                                    <span className="border-border text-muted-foreground rounded-full border px-2 py-0.5 text-xs">
                                        {t(
                                            'settings.social_mutual_interval_disabled'
                                        )}
                                    </span>
                                ) : null}
                            </div>
                        </SettingsRow>
                        <ConfigSaveFailure
                            failure={saveFailure}
                            keys={BIOS_CONFIG_KEYS}
                        />
                    </SettingsSection>

                    <SettingsSection
                        title={t('settings.social_hidden_feed_title')}
                        footer={t('settings.social_hidden_feed_note')}
                    >
                        <SettingsSwitchRow
                            label={t(
                                'settings.social_hidden_feed_notifications_title'
                            )}
                            description={t(
                                'settings.social_hidden_feed_notifications_desc'
                            )}
                            checked={hiddenUsersHideNotifications}
                            disabled={busy}
                            onCheckedChange={(checked) => {
                                void commit(
                                    'feedHiddenUsersHideNotifications',
                                    checked ? 'true' : 'false'
                                );
                            }}
                        />
                        <SettingsSwitchRow
                            label={t(
                                'settings.social_hidden_feed_private_title'
                            )}
                            description={t(
                                'settings.social_hidden_feed_private_desc'
                            )}
                            checked={hidePrivateFromFeed}
                            disabled={busy}
                            onCheckedChange={(checked) => {
                                void commit(
                                    'hidePrivateFromFeed',
                                    checked ? 'true' : 'false'
                                );
                            }}
                        />
                        <ConfigSaveFailure
                            failure={saveFailure}
                            keys={HIDDEN_FEED_CONFIG_KEYS}
                        />
                    </SettingsSection>
                </>
            ) : null}
        </>
    );
}
