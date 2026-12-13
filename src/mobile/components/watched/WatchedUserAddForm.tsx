import { PlusIcon } from 'lucide-react';
import { useCallback, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { Spinner } from '@/ui/shadcn/spinner';

import { MobileTextField } from '../MobileTextField';
import {
    SettingsFailure,
    SettingsSection,
    SettingsStatus
} from '../settings/SettingsPrimitives';
import {
    extractWatchedUserId,
    watchedActionFailureKey,
    type MobileWatchedActionResult,
    type MobileWatchedAddResult
} from './watchedModel';

type AddStatus = {
    tone: 'success' | 'error';
    message: string;
    detail: string;
};

/**
 * 关注名单添加区（手机版）。
 *
 * 口径照桌面 `WatchedUserAddForm`：输入 user id（`usr_…` / 资料链接 / 分享文本都能提取）
 * + 展示名（留空则用 user id）；重复添加只刷新展示名（后端命令语义），不报「重复」。
 *
 * 与桌面唯一的有意差异：桌面表单还带「按显示名联想 / VRChat 搜索解析 user id」的
 * 候选列表（`dlcxResolve` 是桌面服务，手机端没有对应命令面），手机端只收 ID。
 *
 * 聚合态没有确定账号可写：整块禁用并给出提示（不回退到当前会话账号）。
 */
export function WatchedUserAddForm({
    disabled = false,
    disabledHint = '',
    onAdd
}: {
    /** 聚合态等场景下禁止写入关注表。 */
    disabled?: boolean;
    disabledHint?: string;
    /** 返回结果；成功时输入框清空。 */
    onAdd: (
        userId: string,
        displayName: string
    ) => Promise<MobileWatchedActionResult<MobileWatchedAddResult>>;
}) {
    const { t } = useTranslation('mobile');
    const [userIdInput, setUserIdInput] = useState('');
    const [displayNameInput, setDisplayNameInput] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [status, setStatus] = useState<AddStatus | null>(null);

    const submit = useCallback(async () => {
        if (submitting || disabled) {
            return;
        }
        const userId = extractWatchedUserId(userIdInput);
        if (!userId) {
            setStatus({
                tone: 'error',
                message: t('watched.add.invalid'),
                detail: ''
            });
            return;
        }
        setSubmitting(true);
        setStatus(null);
        try {
            const result = await onAdd(userId, displayNameInput);
            if (result.ok) {
                setStatus({
                    tone: 'success',
                    message: t(
                        result.data.refreshed
                            ? 'watched.add.refreshed'
                            : 'watched.add.added',
                        { name: result.data.displayName }
                    ),
                    detail: ''
                });
                setUserIdInput('');
                setDisplayNameInput('');
                return;
            }
            setStatus({
                tone: 'error',
                message: t(watchedActionFailureKey(result.reason)),
                detail: result.detail
            });
        } finally {
            setSubmitting(false);
        }
    }, [disabled, displayNameInput, onAdd, submitting, t, userIdInput]);

    const handleKeyDown = useCallback(
        (event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                void submit();
            }
        },
        [submit]
    );

    return (
        <SettingsSection
            title={t('watched.add.label')}
            footer={
                disabled && disabledHint ? disabledHint : t('watched.add.hint')
            }
        >
            <div className="flex flex-col gap-3 p-4">
                <MobileTextField
                    label={t('watched.add.user_id')}
                    value={userIdInput}
                    onChange={setUserIdInput}
                    placeholder={t('watched.add.user_id_placeholder')}
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="done"
                    disabled={disabled}
                    onKeyDown={handleKeyDown}
                />
                <MobileTextField
                    label={t('watched.add.display_name')}
                    value={displayNameInput}
                    onChange={setDisplayNameInput}
                    placeholder={t('watched.add.display_name_placeholder')}
                    autoComplete="off"
                    enterKeyHint="done"
                    disabled={disabled}
                    onKeyDown={handleKeyDown}
                />
                <button
                    type="button"
                    disabled={disabled || submitting || !userIdInput.trim()}
                    onClick={() => void submit()}
                    className="bg-primary text-primary-foreground flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-base font-medium active:opacity-90 disabled:opacity-50"
                >
                    {submitting ? (
                        <Spinner className="size-4" />
                    ) : (
                        <PlusIcon className="size-4" />
                    )}
                    {submitting
                        ? t('watched.add.submitting')
                        : t('watched.add.submit')}
                </button>
                {status?.tone === 'success' ? (
                    <SettingsStatus tone="success">
                        {status.message}
                    </SettingsStatus>
                ) : null}
                {status?.tone === 'error' ? (
                    <SettingsFailure
                        message={status.message}
                        detail={status.detail}
                    />
                ) : null}
            </div>
        </SettingsSection>
    );
}
