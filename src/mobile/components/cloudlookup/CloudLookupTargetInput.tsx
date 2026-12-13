import { PlusIcon, XIcon } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useRuntimeStore } from '@/state/runtimeStore';
import { Spinner } from '@/ui/shadcn/spinner';

import type { MobileCloudAddTargetResult } from '../../runtime/mobileCloudLookupController';
import {
    SettingsFailure,
    SettingsStatus
} from '../settings/SettingsPrimitives';
import { extractMobileCloudUserId } from './cloudLookupModel';
import { useMobileKnownUserOptions } from './useMobileKnownUserOptions';

type InputStatus = {
    tone: 'success' | 'error';
    message: string;
};

/**
 * 添加查询目标的输入区（手机版）。
 *
 * 口径照桌面 `CloudLookupTargetInput`：支持玩家名称（从本地已知用户解析）、
 * `usr_...` ID 与 VRChat 资料链接；**只添加目标，绝不创建云端搜索**。
 * 名称匹配不到 / 匹配到多个时给出与桌面同样的提示（改用 ID 或资料链接）。
 * 输入框按移动端统一写法：隐藏原生清除钮 + 自绘 44px 清除钮。
 */
export function CloudLookupTargetInput({
    onAdd
}: {
    /** 返回添加结果；成功时清空输入框。 */
    onAdd: (userId: string) => Promise<MobileCloudAddTargetResult>;
}) {
    const { t } = useTranslation('mobile');
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const currentUserEndpoint = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    const [value, setValue] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [status, setStatus] = useState<InputStatus | null>(null);

    const knownUsers = useMobileKnownUserOptions({
        enabled: true,
        endpoint: currentUserEndpoint || ''
    });

    const knownUserByName = useMemo(() => {
        const byName = new Map<string, string[]>();
        for (const user of knownUsers) {
            const name = String(user?.displayName || '')
                .trim()
                .toLowerCase();
            const id = String(user?.id || '');
            if (!name || !id) {
                continue;
            }
            const ids = byName.get(name) ?? [];
            ids.push(id);
            byName.set(name, ids);
        }
        return byName;
    }, [knownUsers]);

    const add = useCallback(
        async (userId: string) => {
            setSubmitting(true);
            setStatus(null);
            try {
                const result = await onAdd(userId);
                if (result === 'added') {
                    setValue('');
                    setStatus({
                        tone: 'success',
                        message: t('cloudlookup.added')
                    });
                    return;
                }
                setStatus({
                    tone: 'error',
                    message: t(
                        result === 'duplicate'
                            ? 'cloudlookup.target_duplicate'
                            : result === 'invalid'
                              ? 'cloudlookup.target_invalid'
                              : 'cloudlookup.add_failed'
                    )
                });
            } finally {
                setSubmitting(false);
            }
        },
        [onAdd, t]
    );

    const submit = useCallback(async () => {
        const raw = value.trim();
        if (!raw || submitting) {
            return;
        }
        const directId = extractMobileCloudUserId(raw);
        if (!directId) {
            const matches = knownUserByName.get(raw.toLowerCase()) ?? [];
            if (matches.length !== 1) {
                setStatus({
                    tone: 'error',
                    message: t(
                        matches.length > 1
                            ? 'cloudlookup.input_ambiguous'
                            : 'cloudlookup.input_not_found'
                    )
                });
                return;
            }
            await add(matches[0].toLowerCase());
            return;
        }
        await add(directId.toLowerCase());
    }, [add, knownUserByName, submitting, t, value]);

    const isSelf = Boolean(
        currentUserId &&
        extractMobileCloudUserId(value).toLowerCase() === currentUserId
    );

    return (
        <section
            className="border-border bg-card flex flex-col gap-2 rounded-xl border p-3"
            aria-label={t('cloudlookup.input_label')}
        >
            <label
                htmlFor="cloud-lookup-player"
                className="text-muted-foreground text-sm font-medium"
            >
                {t('cloudlookup.input_label')}
            </label>
            <div className="relative flex items-center">
                <input
                    id="cloud-lookup-player"
                    type="text"
                    value={value}
                    onChange={(event) => setValue(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter' && value.trim()) {
                            event.preventDefault();
                            void submit();
                        }
                    }}
                    placeholder={t('cloudlookup.input_placeholder')}
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    enterKeyHint="done"
                    data-testid="cloud-lookup-player-input"
                    className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-12 w-full rounded-xl border pr-12 pl-3.5 text-base outline-none focus-visible:ring-3"
                />
                {value ? (
                    <button
                        type="button"
                        aria-label={t('common.close')}
                        onClick={() => setValue('')}
                        className="text-muted-foreground absolute right-0 flex size-11 items-center justify-center rounded-full"
                    >
                        <XIcon className="size-4" />
                    </button>
                ) : null}
            </div>
            <button
                type="button"
                disabled={!value.trim() || submitting}
                onClick={() => void submit()}
                data-testid="cloud-lookup-add-target"
                className="bg-primary text-primary-foreground flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-base font-medium active:opacity-90 disabled:opacity-50"
            >
                {submitting ? (
                    <Spinner className="size-4" />
                ) : (
                    <PlusIcon className="size-4" />
                )}
                {t('cloudlookup.add_target')}
            </button>
            <p className="text-muted-foreground text-xs leading-relaxed">
                {isSelf
                    ? t('cloudlookup.input_self')
                    : t('cloudlookup.input_hint')}
            </p>
            {status?.tone === 'success' ? (
                <SettingsStatus tone="success">{status.message}</SettingsStatus>
            ) : null}
            {status?.tone === 'error' ? (
                <SettingsFailure message={status.message} />
            ) : null}
        </section>
    );
}
