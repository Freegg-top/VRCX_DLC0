import { SaveIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Spinner } from '@/ui/shadcn/spinner';

import { SettingsFailure } from '../settings/SettingsPrimitives';
import type { AvatarMemoState } from './useAvatarMemo';

/**
 * 本地备注编辑块（两个详情抽屉共用）。
 *
 * 桌面是模态框里的多行输入 + 保存；手机上直接放在抽屉里：文本框 + 保存按钮，
 * 读取中 / 保存中给转圈，失败给一行可展开的详情。
 */
export function AvatarMemoField({ memo }: { memo: AvatarMemoState }) {
    const { t } = useTranslation('mobile');

    return (
        <section className="flex flex-col gap-2">
            <h3 className="text-muted-foreground px-1 text-xs font-medium">
                {t('avatars.memo_title')}
            </h3>
            <textarea
                value={memo.value}
                onChange={(event) => memo.onChange(event.target.value)}
                placeholder={t('avatars.memo_placeholder')}
                aria-label={t('avatars.memo_title')}
                rows={4}
                className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 w-full rounded-xl border p-3 text-base outline-none focus-visible:ring-3"
            />
            <div className="flex items-center gap-2">
                <button
                    type="button"
                    disabled={memo.saving || memo.status === 'loading'}
                    onClick={() => memo.onSave(memo.value)}
                    className="bg-primary text-primary-foreground flex min-h-11 items-center justify-center gap-2 rounded-full px-5 text-sm disabled:opacity-50"
                >
                    {memo.saving || memo.status === 'loading' ? (
                        <Spinner className="size-4" />
                    ) : (
                        <SaveIcon className="size-4" />
                    )}
                    {t('avatars.action_save')}
                </button>
                {memo.savedAt ? (
                    <span className="text-muted-foreground min-w-0 truncate text-xs">
                        {t('avatars.memo_saved_at', { time: memo.savedAt })}
                    </span>
                ) : null}
            </div>
            {memo.status === 'error' ? (
                <SettingsFailure
                    message={t('avatars.memo_failed')}
                    detail={memo.error}
                />
            ) : null}
        </section>
    );
}
