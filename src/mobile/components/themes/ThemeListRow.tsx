import { useTranslation } from 'react-i18next';

import type { MobileThemeListEntry } from './themeModel';
import {
    ThemeDownloads,
    ThemePreview,
    ThemeStatusBadge,
    ThemeVersionText
} from './ThemeParts';

/**
 * 目录里的一行主题（桌面 `ThemeCatalogCard` 的单列版）。
 *
 * 整行 ≥ 44px 可点，点开详情面板；动作在详情面板里（桌面同样是点卡片开对话框）。
 */
export function ThemeListRow({
    entry,
    onOpen
}: {
    entry: MobileThemeListEntry;
    onOpen: () => void;
}) {
    const { t } = useTranslation('mobile');

    return (
        <button
            type="button"
            onClick={onOpen}
            aria-label={`${t('themes.community.action.open_detail')}: ${entry.name}`}
            className="mobile-pressable border-border bg-card flex min-h-20 w-full items-start gap-3 rounded-xl border p-2.5 text-left"
        >
            <ThemePreview entry={entry} className="w-28 shrink-0" />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex min-w-0 items-start justify-between gap-2">
                    <span className="text-foreground truncate text-sm font-medium">
                        {entry.name}
                    </span>
                    <span className="shrink-0">
                        <ThemeStatusBadge entry={entry} />
                    </span>
                </span>
                {entry.manifest ? (
                    <span className="text-muted-foreground truncate text-xs">
                        {entry.manifest.author.name}
                    </span>
                ) : null}
                <span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
                    <ThemeVersionText entry={entry} />
                    <ThemeDownloads entry={entry} />
                </span>
            </span>
        </button>
    );
}
