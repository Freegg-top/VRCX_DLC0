import { XIcon } from 'lucide-react';

import { cn } from '@/lib/utils';

import { SettingsFailure } from '../settings/SettingsPrimitives';

/**
 * 结果提示条（手机端没有桌面那套 toast 服务）。
 *
 * - 失败：本地化主文案 + 可展开的原始详情（`SettingsFailure`，与设置页同一口径）；
 * - 成功：一行文案。
 * 右侧是 44px 的关闭钮。
 */
export function StoreFeedbackBanner({
    tone,
    message,
    detail,
    dismissLabel,
    onDismiss,
    className
}: {
    tone: 'success' | 'error';
    message: string;
    detail?: string | null;
    dismissLabel: string;
    onDismiss: () => void;
    className?: string;
}) {
    return (
        <div
            role="status"
            className={cn(
                'flex items-start gap-2 rounded-xl border px-3 py-1.5',
                tone === 'error'
                    ? 'border-destructive/40 bg-destructive/5'
                    : 'border-border bg-card',
                className
            )}
        >
            <div className="min-w-0 flex-1 py-1">
                {tone === 'error' ? (
                    <SettingsFailure message={message} detail={detail} />
                ) : (
                    <p className="px-1 text-xs leading-relaxed">{message}</p>
                )}
            </div>
            <button
                type="button"
                aria-label={dismissLabel}
                onClick={onDismiss}
                className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
            >
                <XIcon className="size-4" />
            </button>
        </div>
    );
}
