import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    feedbackCooldownRemainingMs,
    useFeedbackDraftStore
} from '@/state/feedbackDraftStore';
import { Button } from '@/ui/shadcn/button';

import { submitMobileFeedback } from '../../runtime/mobileFeedbackController';
import {
    SettingsRow,
    SettingsSection,
    SettingsStatus
} from './SettingsPrimitives';

const MAX_FEEDBACK_LENGTH = 2000;

/**
 * 反馈区块：与桌面设置页同一个命令（`app__telemetry_submit_feedback`），
 * 草稿 / 感谢态 / 冷却时间沿用共享的 `feedbackDraftStore`。
 */
export function FeedbackSettingsSection() {
    const { t } = useTranslation('mobile');
    const draft = useFeedbackDraftStore((state) => state.draft);
    const submitting = useFeedbackDraftStore((state) => state.submitting);
    const thanksVisible = useFeedbackDraftStore((state) => state.thanksVisible);
    const submittedAt = useFeedbackDraftStore((state) => state.submittedAt);
    const setDraft = useFeedbackDraftStore((state) => state.setDraft);
    const setSubmitting = useFeedbackDraftStore((state) => state.setSubmitting);
    const markSubmitted = useFeedbackDraftStore((state) => state.markSubmitted);
    const [now, setNow] = useState(() => Date.now());
    const [failed, setFailed] = useState(false);

    const cooldownRemaining = feedbackCooldownRemainingMs(submittedAt, now);

    useEffect(() => {
        if (feedbackCooldownRemainingMs(submittedAt, Date.now()) === 0) {
            return undefined;
        }
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [submittedAt]);

    const canSubmit =
        !submitting && cooldownRemaining === 0 && draft.trim().length > 0;

    const submit = () => {
        if (!canSubmit) {
            return;
        }
        setFailed(false);
        setSubmitting(true);
        void submitMobileFeedback(draft)
            .then(() => {
                markSubmitted(Date.now());
                setNow(Date.now());
            })
            .catch(() => setFailed(true))
            .finally(() => setSubmitting(false));
    };

    return (
        <SettingsSection title={t('settings.section_feedback')}>
            <SettingsRow
                label={t('settings.feedback_title')}
                description={t('settings.feedback_desc')}
            >
                {/* 不用桌面 Textarea：它挂了右键菜单，移动端长按会与系统菜单打架。 */}
                <textarea
                    value={draft}
                    maxLength={MAX_FEEDBACK_LENGTH}
                    disabled={submitting}
                    rows={4}
                    placeholder={t('settings.feedback_placeholder')}
                    onChange={(event) => setDraft(event.target.value)}
                    className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 w-full rounded-xl border px-3.5 py-2.5 text-base outline-none focus-visible:ring-3 disabled:opacity-50"
                />
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        type="button"
                        className="h-11 rounded-xl"
                        disabled={!canSubmit}
                        onClick={submit}
                    >
                        {t(
                            submitting
                                ? 'settings.feedback_submitting'
                                : 'settings.feedback_submit'
                        )}
                    </Button>
                    <span className="text-muted-foreground text-xs tabular-nums">
                        {draft.length}/{MAX_FEEDBACK_LENGTH}
                    </span>
                </div>
                {thanksVisible ? (
                    <SettingsStatus tone="success">
                        {t('settings.feedback_thanks')}
                    </SettingsStatus>
                ) : null}
                {cooldownRemaining > 0 ? (
                    <SettingsStatus>
                        {t('settings.feedback_cooldown', {
                            seconds: Math.ceil(cooldownRemaining / 1000)
                        })}
                    </SettingsStatus>
                ) : null}
                {failed ? (
                    <SettingsStatus tone="error">
                        {t('settings.feedback_error')}
                    </SettingsStatus>
                ) : null}
            </SettingsRow>
        </SettingsSection>
    );
}
