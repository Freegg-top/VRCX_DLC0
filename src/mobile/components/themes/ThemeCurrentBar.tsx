import { DownloadIcon, EllipsisIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import type { MobileThemeListEntry } from './themeModel';
import { ThemePreview, ThemeStatusBadge, ThemeVersionText } from './ThemeParts';

/**
 * 当前启用的主题（桌面 `CurrentThemeBar`）。
 *
 * 桌面右侧是「更新 + 明暗分段 + 更多菜单」；手机上把菜单换成「更多操作」按钮
 * （点开底部操作面板），其余保持一致：点预览图进详情、有更新时给更新按钮。
 */
export function ThemeCurrentBar({
    entry,
    loading,
    onUpdate,
    onOpen,
    onMoreActions,
    modeControl
}: {
    entry: MobileThemeListEntry;
    loading: boolean;
    onUpdate: () => void;
    onOpen: () => void;
    onMoreActions: () => void;
    modeControl: ReactNode;
}) {
    const { t } = useTranslation('mobile');

    return (
        <div className="border-border bg-card flex flex-col gap-3 rounded-xl border p-3">
            <button
                type="button"
                onClick={onOpen}
                aria-label={`${t('themes.community.action.open_detail')}: ${entry.name}`}
                className="mobile-pressable flex min-w-0 items-start gap-3 text-left"
            >
                <ThemePreview entry={entry} className="w-28 shrink-0" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-foreground truncate text-sm font-medium">
                        {entry.name}
                    </span>
                    {entry.manifest ? (
                        <span className="text-muted-foreground truncate text-xs">
                            {entry.manifest.author.name}
                        </span>
                    ) : null}
                    <span className="text-muted-foreground text-xs">
                        <ThemeVersionText entry={entry} />
                    </span>
                    {entry.manifest?.testedWith ? (
                        <span className="text-muted-foreground text-xs">
                            {t('themes.community.status.tested_with', {
                                version: entry.manifest.testedWith
                            })}
                        </span>
                    ) : null}
                    <span className="pt-0.5">
                        <ThemeStatusBadge entry={entry} />
                    </span>
                </span>
            </button>

            {modeControl}

            <div className="flex items-center gap-2">
                {entry.latestVersion ? (
                    <button
                        type="button"
                        disabled={loading}
                        onClick={onUpdate}
                        className="bg-primary text-primary-foreground flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full px-4 text-sm disabled:opacity-50"
                    >
                        <DownloadIcon className="size-4" />
                        {t('themes.community.action.update')}
                    </button>
                ) : null}
                <button
                    type="button"
                    aria-label={t('themes.community.action.more')}
                    onClick={onMoreActions}
                    className="border-border ml-auto flex size-11 shrink-0 items-center justify-center rounded-full border active:bg-[var(--state-pressed-surface)]"
                >
                    <EllipsisIcon className="size-5" />
                </button>
            </div>
        </div>
    );
}
