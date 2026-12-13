import { RefreshCwIcon } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';

import {
    commands,
    type NotificationWebhookFormat,
    type WebhookDeliveryChannelSnapshot,
    type WebhookDeliveryRecord,
    type WebhookDeliverySnapshot
} from '../../../bindings';
import { describeMobileCommandError } from '../../../runtime/mobileHost';
import { MobileTextField } from '../../MobileTextField';
import {
    SettingsChipGroup,
    SettingsFailure,
    SettingsRow,
    SettingsSection,
    SettingsStatus,
    SettingsSwitchRow
} from '../SettingsPrimitives';
import { ConfigSaveFailure } from './ConfigStatusBlocks';
import {
    formatWebhookFields,
    normalizeWebhookFormat,
    parseWebhookFields,
    updateWebhookFields,
    WEBHOOK_FIELDS,
    webhookFieldLabelKey
} from './notificationsExtraModel';
import type {
    MobileConfigCommitResult,
    MobileConfigSaveFailure,
    MobileConfigValues
} from './settingsConfigModel';
import {
    readMobileConfigBool,
    readMobileConfigString
} from './settingsConfigModel';
import { WebhookActivityFilters } from './WebhookActivityFilters';

/** 这张卡片写的配置键（写失败时只在卡片里提示）。 */
const WEBHOOK_CONFIG_KEYS = [
    'webhookEnabled',
    'webhookAuthEventsEnabled',
    'webhookPauseWithDoNotDisturb',
    'webhookUrl',
    'webhookFormat',
    'webhookFields'
] as const;

type WebhookSettingsCardProps = {
    values: MobileConfigValues;
    /** 配置还没读好 / 正在写：所有控件禁用。 */
    disabled: boolean;
    saveFailure: MobileConfigSaveFailure | null;
    onCommit: (key: string, value: string) => Promise<MobileConfigCommitResult>;
};

type WebhookNotice = {
    tone: 'success' | 'error';
    text: string;
    detail?: string;
};

/**
 * 设置页「Webhook」卡片（桌面 `NotificationWebhookSettings` + `WebhookSettingsGroup` 的手机端落点）。
 *
 * 配置键与桌面一一对应（`webhookEnabled` / `webhookAuthEventsEnabled` /
 * `webhookPauseWithDoNotDisturb` / `webhookUrl` / `webhookFormat` / `webhookFields`），
 * 后端投递时现读这些键，所以写进去立即生效。
 *
 * 桌面专属的部分不带：字段说明 / 载荷示例 / 投递契约那一大段文档（桌面是弹窗，
 * 手机上放不下，也不影响使用）。
 */
export function WebhookSettingsCard({
    values,
    disabled,
    saveFailure,
    onCommit
}: WebhookSettingsCardProps) {
    const { t } = useTranslation('mobile');
    const enabled = readMobileConfigBool(values, 'webhookEnabled', false);
    const authEventsEnabled = readMobileConfigBool(
        values,
        'webhookAuthEventsEnabled',
        true
    );
    const pauseWithDoNotDisturb = readMobileConfigBool(
        values,
        'webhookPauseWithDoNotDisturb',
        false
    );
    const url = readMobileConfigString(values, 'webhookUrl', '');
    const format = normalizeWebhookFormat(
        readMobileConfigString(values, 'webhookFormat', 'generic')
    );
    const fieldsRaw = readMobileConfigString(values, 'webhookFields', '');
    const selectedFields = parseWebhookFields(fieldsRaw);
    const controlsEnabled = enabled || authEventsEnabled;
    const fieldsEditable = enabled && format === 'generic';

    const [urlDraft, setUrlDraft] = useState<string | null>(null);
    const [fieldsOpen, setFieldsOpen] = useState(false);
    const [testing, setTesting] = useState(false);
    const [testNotice, setTestNotice] = useState<WebhookNotice | null>(null);
    const [delivery, setDelivery] = useState<WebhookDeliverySnapshot | null>(
        null
    );
    const [deliveryLoading, setDeliveryLoading] = useState(true);
    const [deliveryError, setDeliveryError] = useState<string | null>(null);

    const refreshDelivery = useCallback(async () => {
        setDeliveryLoading(true);
        try {
            setDelivery(await commands.appWebhookDeliverySnapshotGet());
            setDeliveryError(null);
        } catch (error) {
            setDeliveryError(describeMobileCommandError(error));
        } finally {
            setDeliveryLoading(false);
        }
    }, []);

    useEffect(() => {
        void refreshDelivery();
    }, [refreshDelivery]);

    const commitUrl = () => {
        if (urlDraft === null) {
            return;
        }
        const next = urlDraft;
        void onCommit('webhookUrl', next).then((result) => {
            // 落库成功 / 失败都交回已落盘的值（失败时界面已经回滚）；
            // 被跳过（另一次写入还没结束）时保留草稿，别把用户刚输入的地址丢掉。
            if (result !== 'skipped') {
                setUrlDraft(null);
            }
        });
    };

    const sendTest = () => {
        setTesting(true);
        setTestNotice(null);
        commands
            .appWebhookSendTest(url, format, fieldsRaw)
            .then((outcome) => {
                setTestNotice({
                    tone: 'success',
                    text: t('settings.notifications_extra_webhook_test_sent', {
                        status: outcome.status,
                        attempts: outcome.attempts
                    })
                });
            })
            .catch((error: unknown) => {
                setTestNotice({
                    tone: 'error',
                    text: t('settings.notifications_extra_webhook_test_failed'),
                    detail: describeMobileCommandError(error)
                });
            })
            .finally(() => {
                setTesting(false);
            });
    };

    const formatOptions: ReadonlyArray<{
        value: NotificationWebhookFormat;
        label: string;
    }> = [
        {
            value: 'generic',
            label: t('settings.notifications_extra_webhook_format_generic')
        },
        {
            value: 'discord',
            label: t('settings.notifications_extra_webhook_format_discord')
        }
    ];

    return (
        <SettingsSection
            title={t('settings.notifications_extra_webhook_title')}
        >
            <SettingsSwitchRow
                label={t('settings.notifications_extra_webhook_enabled_title')}
                description={t(
                    'settings.notifications_extra_webhook_enabled_desc'
                )}
                checked={enabled}
                disabled={disabled}
                onCheckedChange={(checked) => {
                    void onCommit('webhookEnabled', checked ? 'true' : 'false');
                }}
            />
            <SettingsSwitchRow
                label={t(
                    'settings.notifications_extra_webhook_pause_dnd_title'
                )}
                description={t(
                    'settings.notifications_extra_webhook_pause_dnd_desc'
                )}
                checked={pauseWithDoNotDisturb}
                disabled={disabled || !enabled}
                onCheckedChange={(checked) => {
                    void onCommit(
                        'webhookPauseWithDoNotDisturb',
                        checked ? 'true' : 'false'
                    );
                }}
            />
            <SettingsSwitchRow
                label={t('settings.notifications_extra_webhook_auth_title')}
                description={t(
                    'settings.notifications_extra_webhook_auth_desc'
                )}
                checked={authEventsEnabled}
                disabled={disabled}
                onCheckedChange={(checked) => {
                    void onCommit(
                        'webhookAuthEventsEnabled',
                        checked ? 'true' : 'false'
                    );
                }}
            />

            <div className="border-border flex flex-col gap-2 border-b px-4 py-3">
                <MobileTextField
                    label={t('settings.notifications_extra_webhook_url_title')}
                    value={urlDraft ?? url}
                    onChange={setUrlDraft}
                    onBlur={commitUrl}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                            commitUrl();
                        }
                    }}
                    disabled={disabled || !controlsEnabled}
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    inputMode="url"
                    placeholder={t(
                        'settings.notifications_extra_webhook_url_placeholder'
                    )}
                    hint={t('settings.notifications_extra_webhook_url_hint')}
                />
            </div>

            <SettingsRow
                label={t('settings.notifications_extra_webhook_format_title')}
            >
                <SettingsChipGroup
                    options={formatOptions.map((option) => ({
                        value: option.value,
                        label: option.label
                    }))}
                    value={format}
                    disabled={disabled || !controlsEnabled}
                    onChange={(value) => {
                        if (value === 'generic' || value === 'discord') {
                            void onCommit('webhookFormat', value);
                        }
                    }}
                />
            </SettingsRow>

            <SettingsRow
                label={t('settings.notifications_extra_webhook_fields_title')}
                description={t(
                    'settings.notifications_extra_webhook_fields_desc'
                )}
            >
                {!fieldsEditable ? (
                    <SettingsStatus>
                        {t(
                            'settings.notifications_extra_webhook_fields_disabled'
                        )}
                    </SettingsStatus>
                ) : null}
                <button
                    type="button"
                    aria-expanded={fieldsOpen}
                    onClick={() => setFieldsOpen((open) => !open)}
                    className="border-border flex min-h-11 w-full items-center justify-between gap-3 rounded-full border px-4 text-sm"
                >
                    <span>
                        {t(
                            fieldsOpen
                                ? 'settings.notifications_extra_webhook_fields_collapse'
                                : 'settings.notifications_extra_webhook_fields_expand'
                        )}
                    </span>
                    <span className="text-muted-foreground">
                        {t(
                            'settings.notifications_extra_webhook_fields_selected',
                            {
                                count: selectedFields.length,
                                total: WEBHOOK_FIELDS.length
                            }
                        )}
                    </span>
                </button>
                {fieldsOpen ? (
                    <div className="flex flex-wrap gap-2">
                        {WEBHOOK_FIELDS.map((field) => {
                            const checked = selectedFields.includes(field);
                            return (
                                <button
                                    key={field}
                                    type="button"
                                    aria-pressed={checked}
                                    disabled={disabled || !fieldsEditable}
                                    onClick={() => {
                                        const next = updateWebhookFields(
                                            selectedFields,
                                            field,
                                            !checked
                                        );
                                        void onCommit(
                                            'webhookFields',
                                            formatWebhookFields(next)
                                        );
                                    }}
                                    className={
                                        checked
                                            ? 'border-primary bg-primary text-primary-foreground min-h-11 rounded-full border px-4 text-sm disabled:opacity-50'
                                            : 'border-border text-foreground min-h-11 rounded-full border px-4 text-sm disabled:opacity-50'
                                    }
                                >
                                    {t(webhookFieldLabelKey(field))}
                                </button>
                            );
                        })}
                    </div>
                ) : null}
            </SettingsRow>

            <WebhookActivityFilters />

            <div className="border-border flex flex-col gap-2 border-b px-4 py-3 last:border-b-0">
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        className="h-11 rounded-xl"
                        disabled={
                            disabled ||
                            testing ||
                            !controlsEnabled ||
                            !url.trim()
                        }
                        onClick={sendTest}
                    >
                        {t('settings.notifications_extra_webhook_send_test')}
                    </Button>
                    {!controlsEnabled || !url.trim() ? (
                        <span className="text-muted-foreground text-xs leading-relaxed">
                            {t(
                                'settings.notifications_extra_webhook_send_test_hint'
                            )}
                        </span>
                    ) : null}
                </div>
                {testNotice ? (
                    testNotice.tone === 'error' ? (
                        <SettingsFailure
                            message={testNotice.text}
                            detail={testNotice.detail}
                        />
                    ) : (
                        <SettingsStatus tone="success">
                            {testNotice.text}
                        </SettingsStatus>
                    )
                ) : null}
            </div>

            <SettingsRow
                label={t('settings.notifications_extra_webhook_delivery_title')}
            >
                {deliveryLoading ? (
                    <SettingsStatus busy>
                        {t(
                            'settings.notifications_extra_webhook_delivery_loading'
                        )}
                    </SettingsStatus>
                ) : null}
                {deliveryError ? (
                    <SettingsFailure
                        message={t(
                            'settings.notifications_extra_webhook_delivery_load_failed'
                        )}
                        detail={deliveryError}
                    />
                ) : null}
                <WebhookDeliveryChannelStatus
                    label={t(
                        'settings.notifications_extra_webhook_delivery_activity'
                    )}
                    snapshot={delivery?.notification ?? null}
                />
                <WebhookDeliveryChannelStatus
                    label={t(
                        'settings.notifications_extra_webhook_delivery_auth'
                    )}
                    snapshot={delivery?.auth ?? null}
                />
                <Button
                    type="button"
                    variant="outline"
                    className="h-11 self-start rounded-xl"
                    disabled={deliveryLoading}
                    onClick={() => void refreshDelivery()}
                >
                    <RefreshCwIcon data-icon="inline-start" />
                    {t('settings.notifications_extra_webhook_delivery_refresh')}
                </Button>
            </SettingsRow>

            <ConfigSaveFailure
                failure={saveFailure}
                keys={WEBHOOK_CONFIG_KEYS}
            />
        </SettingsSection>
    );
}

function WebhookDeliveryChannelStatus({
    label,
    snapshot
}: {
    label: string;
    snapshot: WebhookDeliveryChannelSnapshot | null;
}) {
    const { t } = useTranslation('mobile');

    return (
        <div className="border-border flex flex-col gap-1 rounded-lg border p-2 text-xs">
            <div className="font-medium">{label}</div>
            <WebhookDeliveryRecordStatus
                label={t(
                    'settings.notifications_extra_webhook_delivery_last_success'
                )}
                record={snapshot?.lastSuccess ?? null}
            />
            <WebhookDeliveryRecordStatus
                label={t(
                    'settings.notifications_extra_webhook_delivery_last_failure'
                )}
                record={snapshot?.lastFailure ?? null}
            />
            <div className="text-muted-foreground">
                {t('settings.notifications_extra_webhook_delivery_dropped', {
                    count: snapshot?.droppedCount ?? 0
                })}
            </div>
        </div>
    );
}

function WebhookDeliveryRecordStatus({
    label,
    record
}: {
    label: string;
    record: WebhookDeliveryRecord | null;
}) {
    const { t } = useTranslation('mobile');
    if (!record) {
        return (
            <div className="text-muted-foreground">
                {label}:{' '}
                {t('settings.notifications_extra_webhook_delivery_never')}
            </div>
        );
    }

    const observedAt = new Date(record.observedAt);
    const time = Number.isNaN(observedAt.getTime())
        ? record.observedAt
        : observedAt.toLocaleString();

    return (
        <div className="text-muted-foreground break-words">
            {label}:{' '}
            {t('settings.notifications_extra_webhook_delivery_record', {
                event: record.event,
                status:
                    record.status === null
                        ? t(
                              'settings.notifications_extra_webhook_delivery_no_status'
                          )
                        : `HTTP ${record.status}`,
                attempts: record.attempts,
                time
            })}
        </div>
    );
}
