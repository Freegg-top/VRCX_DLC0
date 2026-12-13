import { XIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/**
 * 底部弹出面板（动态页的「排除用户」与行操作共用）。
 *
 * 手机端没有右键菜单 / 悬浮层，这两种入口都落到这块面板上：
 * - 背景整块可点 = 关闭；
 * - 标题栏的关闭按钮 44px；
 * - 底部按安全区留白，内容区自己滚动。
 */
export function BottomSheet({
    open,
    title,
    closeLabel,
    onClose,
    children
}: {
    open: boolean;
    title: string;
    closeLabel: string;
    onClose: () => void;
    children: ReactNode;
}) {
    if (!open) {
        return null;
    }

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className="fixed inset-0 z-50 flex flex-col justify-end"
        >
            <button
                type="button"
                aria-label={closeLabel}
                onClick={onClose}
                className="absolute inset-0 bg-black/40"
            />
            <div
                className="bg-background border-border relative z-10 flex max-h-[85%] min-h-0 flex-col rounded-t-2xl border-t shadow-lg"
                style={{ paddingBottom: 'var(--mobile-safe-bottom)' }}
            >
                <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-2 pb-1">
                    <h2 className="min-w-0 truncate text-base font-semibold">
                        {title}
                    </h2>
                    <button
                        type="button"
                        aria-label={closeLabel}
                        onClick={onClose}
                        className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
                    >
                        <XIcon className="size-5" />
                    </button>
                </div>
                <div className="mobile-scroll min-h-0 flex-1 px-2 pb-3">
                    {children}
                </div>
            </div>
        </div>
    );
}
