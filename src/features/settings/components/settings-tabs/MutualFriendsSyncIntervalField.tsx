import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { setIntConfigPreference } from '@/services/preferencesService';
import { toast } from '@/services/toastService';
import {
    MUTUAL_SYNC_INTERVAL_MINUTES_DEFAULT,
    MUTUAL_SYNC_INTERVAL_MINUTES_MAX,
    MUTUAL_SYNC_INTERVAL_MINUTES_MIN,
    normalizeMutualSyncIntervalMinutes,
    usePreferencesStore
} from '@/state/preferencesStore';
import { Badge } from '@/ui/shadcn/badge';
import {
    NumberField,
    NumberFieldDecrement,
    NumberFieldGroup,
    NumberFieldIncrement,
    NumberFieldInput
} from '@/ui/shadcn/number-field';

import { Field } from '../SettingsField';

const MUTUAL_SYNC_INTERVAL_CONTROL_ID = 'settings-mutual-sync-interval';

/**
 * 共同好友同步间隔（分钟）。
 *
 * 落盘走通用整型配置写入（configs 表的 mutualSyncIntervalMinutes 键），后端读同名键：
 * 0 = 关闭共同好友变化检测，>0 = 每 N 分钟跑一轮。
 */
export function MutualFriendsSyncIntervalField() {
    const { t } = useTranslation();
    const storedMinutes = usePreferencesStore(
        (state) => state.mutualSyncIntervalMinutes
    );
    // undefined = 没有草稿，跟随已落盘的值；null = 用户清空了输入框。
    const [draft, setDraft] = useState<number | null | undefined>(undefined);
    const minutes = draft === undefined ? storedMinutes : draft;

    async function commit(nextValue: number | null) {
        const nextMinutes = normalizeMutualSyncIntervalMinutes(
            nextValue ?? MUTUAL_SYNC_INTERVAL_MINUTES_DEFAULT
        );
        setDraft(nextMinutes);
        try {
            await setIntConfigPreference(
                'mutualSyncIntervalMinutes',
                nextMinutes,
                {
                    min: MUTUAL_SYNC_INTERVAL_MINUTES_MIN,
                    max: MUTUAL_SYNC_INTERVAL_MINUTES_MAX,
                    fallback: MUTUAL_SYNC_INTERVAL_MINUTES_DEFAULT
                }
            );
        } catch (error) {
            toast.add({
                type: 'error',
                title:
                    error instanceof Error
                        ? error.message
                        : t('view.settings.toast.failed_to_save_setting')
            });
        }
        setDraft(undefined);
    }

    return (
        <Field
            settingId="social.friend-bios.mutual-sync-interval"
            controlId={MUTUAL_SYNC_INTERVAL_CONTROL_ID}
            label={t('settings.social.mutual_friends.sync_interval')}
            description={t('settings.social.mutual_friends.sync_interval_help')}
        >
            <div className="flex items-center gap-3">
                <NumberField
                    id={MUTUAL_SYNC_INTERVAL_CONTROL_ID}
                    min={MUTUAL_SYNC_INTERVAL_MINUTES_MIN}
                    max={MUTUAL_SYNC_INTERVAL_MINUTES_MAX}
                    allowOutOfRange
                    className="w-36"
                    value={minutes}
                    onValueChange={(value) => setDraft(value)}
                    onValueCommitted={(value) => {
                        void commit(value);
                    }}
                >
                    <NumberFieldGroup>
                        <NumberFieldDecrement />
                        <NumberFieldInput />
                        <NumberFieldIncrement />
                    </NumberFieldGroup>
                </NumberField>
                {minutes === 0 ? (
                    <Badge variant="outline">
                        {t('settings.social.mutual_friends.sync_disabled')}
                    </Badge>
                ) : null}
            </div>
        </Field>
    );
}
