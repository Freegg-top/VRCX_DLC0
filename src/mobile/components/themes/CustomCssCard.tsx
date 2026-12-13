import {
    ChevronDownIcon,
    EraserIcon,
    PaletteIcon,
    SquareIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import { ThemesCard } from './ThemesCard';

/**
 * 自定义 CSS 区块（桌面 `CustomCssSection` 的触屏版）。
 *
 * 逐条保留桌面行为：
 * - 状态徽标（开启 / 关闭，按「已启用」判断，而不是按文本框里有没有字）；
 * - 折叠编辑器（默认在已有自定义 CSS 时展开）；
 * - 应用 / 禁用 / 清空三个动作（清空要二次确认，由页面层弹面板）。
 */
export function CustomCssCard({
    open,
    onOpenChange,
    overrideCssLength,
    draft,
    onDraftChange,
    onSave,
    onDisable,
    onClear,
    busy = false
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    overrideCssLength: number;
    draft: string;
    onDraftChange: (draft: string) => void;
    onSave: () => void;
    onDisable: () => void;
    onClear: () => void;
    busy?: boolean;
}) {
    const { t } = useTranslation('mobile');

    return (
        <ThemesCard
            title={t('themes.custom_css.header')}
            badge={
                <span
                    className={cn(
                        'rounded-md px-1.5 py-0.5 text-xs',
                        overrideCssLength
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-muted text-muted-foreground'
                    )}
                >
                    {t(
                        overrideCssLength
                            ? 'themes.custom_css.status_on'
                            : 'themes.custom_css.status_off'
                    )}
                </span>
            }
            headerAction={
                <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => onOpenChange(!open)}
                    className="border-border flex min-h-11 items-center gap-1 rounded-full border px-3 text-sm active:bg-[var(--state-pressed-surface)]"
                >
                    {t(
                        open
                            ? 'themes.custom_css.hide_editor'
                            : 'themes.custom_css.edit'
                    )}
                    <ChevronDownIcon
                        className={cn(
                            'size-4 opacity-60 transition-transform',
                            open && 'rotate-180'
                        )}
                    />
                </button>
            }
        >
            {open ? (
                <div className="flex flex-col gap-3">
                    <textarea
                        className="border-input bg-background text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 min-h-48 w-full rounded-xl border px-3.5 py-2.5 font-mono text-base outline-none focus-visible:ring-3"
                        aria-label={t('themes.custom_css.header')}
                        spellCheck={false}
                        autoCapitalize="none"
                        autoCorrect="off"
                        value={draft}
                        placeholder={t('themes.custom_css.placeholder')}
                        onChange={(event) => onDraftChange(event.target.value)}
                    />
                    <div className="flex flex-col gap-2">
                        <button
                            type="button"
                            disabled={busy}
                            onClick={onSave}
                            className="bg-primary text-primary-foreground flex min-h-11 w-full items-center justify-center gap-2 rounded-full px-4 text-sm disabled:opacity-50"
                        >
                            <PaletteIcon className="size-4" />
                            {t('themes.custom_css.apply')}
                        </button>
                        <div className="flex gap-2">
                            <button
                                type="button"
                                disabled={busy || !overrideCssLength}
                                onClick={onDisable}
                                className="border-border flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full border px-3 text-sm disabled:opacity-50"
                            >
                                <SquareIcon className="size-4" />
                                {t('themes.custom_css.disable')}
                            </button>
                            <button
                                type="button"
                                disabled={busy || !draft.trim()}
                                onClick={onClear}
                                className="border-border flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full border px-3 text-sm disabled:opacity-50"
                            >
                                <EraserIcon className="size-4" />
                                {t('themes.custom_css.clear')}
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}
        </ThemesCard>
    );
}
