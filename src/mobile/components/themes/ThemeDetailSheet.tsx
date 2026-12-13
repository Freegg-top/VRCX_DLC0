import {
    BrushIcon,
    DownloadIcon,
    ExternalLinkIcon,
    Trash2Icon
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { openExternalLink } from '../../platform';
import { BottomSheet } from '../feed/BottomSheet';
import {
    isSafeExternalUrl,
    mobileThemePrimaryAction,
    resolveThemeAuthorUrl,
    themeRepositoryPageUrl,
    themeVersionText,
    type MobileThemeListEntry
} from './themeModel';
import { ThemeDownloads, ThemePreview } from './ThemeParts';

/** 主动作按钮文案（桌面 `ThemeDetailDialog` 的三态）。 */
const PRIMARY_ACTION_LABEL_KEYS = {
    update: 'themes.community.action.update',
    enable: 'themes.community.action.enable_theme',
    install: 'themes.community.action.install'
} as const;

/**
 * 主题详情（桌面 `ThemeDetailDialog` 的底部面板版）。
 *
 * 桌面右侧那一列的「版本 / 测试版本 / 下载量 / 支持明暗」四条详情逐条保留，
 * 主动作与外链也照旧；桌面的下拉菜单（禁用 / 删除）在手机上直接摊成两个按钮。
 */
export function ThemeDetailSheet({
    entry,
    loading,
    onClose,
    onPrimaryAction,
    onDisable,
    onDelete
}: {
    entry: MobileThemeListEntry | null;
    loading: boolean;
    onClose: () => void;
    onPrimaryAction: () => void;
    onDisable: () => void;
    onDelete: () => void;
}) {
    const { t } = useTranslation('mobile');
    if (!entry) {
        return null;
    }

    const primaryAction = mobileThemePrimaryAction(entry);
    const authorUrl = entry.manifest
        ? resolveThemeAuthorUrl(entry.manifest)
        : '';
    const repositoryUrl = entry.manifest
        ? themeRepositoryPageUrl(entry.id)
        : '';

    return (
        <BottomSheet
            open
            title={entry.name}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-3 px-2 pb-2">
                <ThemePreview entry={entry} />

                {entry.manifest ? (
                    <div className="flex flex-col gap-1">
                        {isSafeExternalUrl(authorUrl) ? (
                            <button
                                type="button"
                                onClick={() => void openExternalLink(authorUrl)}
                                className="text-muted-foreground flex min-h-11 items-center gap-1 self-start text-sm underline-offset-2 hover:underline"
                            >
                                {entry.manifest.author.name}
                                <ExternalLinkIcon className="size-3.5" />
                            </button>
                        ) : (
                            <span className="text-muted-foreground text-sm">
                                {entry.manifest.author.name}
                            </span>
                        )}
                        {entry.manifest.description ? (
                            <p className="text-muted-foreground text-xs leading-relaxed">
                                {entry.manifest.description}
                            </p>
                        ) : null}
                    </div>
                ) : null}

                <dl className="border-border flex flex-col rounded-xl border">
                    <DetailRow
                        label={t('themes.community.field.version')}
                        value={themeVersionText(entry)}
                    />
                    {entry.manifest?.testedWith ? (
                        <DetailRow
                            label={t('themes.community.field.tested_with')}
                            value={entry.manifest.testedWith}
                        />
                    ) : null}
                    {entry.downloads === null ? null : (
                        <DetailRow
                            label={t('themes.community.field.downloads')}
                            value={<ThemeDownloads entry={entry} />}
                        />
                    )}
                    <DetailRow
                        label={t('themes.community.status.mode_switch')}
                        value={
                            entry.modeSwitch
                                ? t('themes.community.value.yes')
                                : t('themes.community.value.no')
                        }
                    />
                    {entry.manifest ? (
                        <DetailRow
                            label={t('themes.community.field.accent_mode')}
                            value={
                                entry.manifest.accentMode
                                    ? t('themes.community.value.yes')
                                    : t('themes.community.value.no')
                            }
                        />
                    ) : null}
                </dl>

                <div className="flex flex-col gap-2">
                    {primaryAction === 'none' ? (
                        <span className="text-muted-foreground py-2 text-center text-sm">
                            {t('themes.community.status.active')}
                        </span>
                    ) : (
                        <button
                            type="button"
                            disabled={loading}
                            onClick={onPrimaryAction}
                            className="bg-primary text-primary-foreground flex min-h-11 w-full items-center justify-center gap-2 rounded-full px-4 text-sm disabled:opacity-50"
                        >
                            {primaryAction === 'enable' ? (
                                <BrushIcon className="size-4" />
                            ) : (
                                <DownloadIcon className="size-4" />
                            )}
                            {t(PRIMARY_ACTION_LABEL_KEYS[primaryAction])}
                        </button>
                    )}

                    {entry.installed ? (
                        <div className="flex gap-2">
                            {entry.active ? (
                                <button
                                    type="button"
                                    disabled={loading}
                                    onClick={onDisable}
                                    className="border-border flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full border px-4 text-sm disabled:opacity-50"
                                >
                                    <BrushIcon className="size-4" />
                                    {t('themes.community.action.disable_theme')}
                                </button>
                            ) : null}
                            <button
                                type="button"
                                disabled={loading}
                                onClick={onDelete}
                                className="border-border text-destructive flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full border px-4 text-sm disabled:opacity-50"
                            >
                                <Trash2Icon className="size-4" />
                                {t('themes.community.action.delete_theme')}
                            </button>
                        </div>
                    ) : null}

                    {isSafeExternalUrl(repositoryUrl) ? (
                        <button
                            type="button"
                            onClick={() => void openExternalLink(repositoryUrl)}
                            className="border-border flex min-h-11 w-full items-center justify-center gap-2 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)]"
                        >
                            <ExternalLinkIcon className="size-4" />
                            {t('themes.community.action.view_on_github')}
                        </button>
                    ) : null}
                </div>
            </div>
        </BottomSheet>
    );
}

function DetailRow({ label, value }: { label: string; value: ReactNode }) {
    return (
        <div className="border-border flex min-h-11 items-center justify-between gap-3 border-b px-3 py-2 text-xs last:border-b-0">
            <dt className="text-muted-foreground shrink-0">{label}</dt>
            <dd className="text-foreground min-w-0 truncate text-right tabular-nums">
                {value}
            </dd>
        </div>
    );
}
