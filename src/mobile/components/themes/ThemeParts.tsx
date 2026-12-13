import { ArrowUpIcon, BadgeCheckIcon, DownloadIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import { themeVersionText, type MobileThemeListEntry } from './themeModel';

/**
 * 主题预览图（桌面 `ThemePreview`）。
 *
 * 预览地址来自社区仓库（后端拉取的不可信输入），这里只当图片用；
 * 没有清单（目录里已下架、但本机装过）时给一块占位。
 */
export function ThemePreview({
    entry,
    className
}: {
    entry: MobileThemeListEntry;
    className?: string;
}) {
    return (
        <div
            className={cn(
                'bg-muted border-border overflow-hidden rounded-md border',
                className
            )}
        >
            {entry.manifest ? (
                <img
                    src={entry.manifest.previewUrl}
                    alt={entry.name}
                    className="aspect-video w-full object-cover"
                    loading="lazy"
                />
            ) : (
                <div className="aspect-video w-full" />
            )}
        </div>
    );
}

/** 状态徽标：有更新 > 已启用 > 已安装（桌面 `ThemeStatusBadge` 同顺序）。 */
export function ThemeStatusBadge({ entry }: { entry: MobileThemeListEntry }) {
    const { t } = useTranslation('mobile');
    if (entry.latestVersion) {
        return (
            <span className="bg-primary text-primary-foreground inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs">
                <ArrowUpIcon className="size-3" />
                {t('themes.community.status.update_available')}
            </span>
        );
    }
    if (entry.active) {
        return (
            <span className="bg-muted text-foreground inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs">
                <BadgeCheckIcon className="size-3" />
                {t('themes.community.status.active')}
            </span>
        );
    }
    if (entry.installed) {
        return (
            <span className="bg-muted text-muted-foreground inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs">
                {t('themes.community.status.installed')}
            </span>
        );
    }
    return null;
}

/** 版本号（`v1.0.0` / `v1.0.0 → 1.1.0`）。 */
export function ThemeVersionText({ entry }: { entry: MobileThemeListEntry }) {
    return <span className="tabular-nums">{themeVersionText(entry)}</span>;
}

/** 下载量（未知时什么都不显示）。 */
export function ThemeDownloads({ entry }: { entry: MobileThemeListEntry }) {
    if (entry.downloads === null) {
        return null;
    }
    return (
        <span className="inline-flex shrink-0 items-center gap-0.5 tabular-nums">
            <DownloadIcon aria-hidden="true" className="size-3" />
            {entry.downloads.toLocaleString()}
        </span>
    );
}
