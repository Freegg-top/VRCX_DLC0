import { BrushIcon, Trash2Icon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { BottomSheet } from '../feed/BottomSheet';
import type { MobileThemeListEntry } from './themeModel';

/**
 * 当前主题的「更多操作」面板（桌面 `ThemeActionsMenu` 下拉菜单的触屏版）。
 *
 * 桌面菜单只有两项：已启用时「禁用主题」+「删除主题」；这里逐条保留，
 * 删除仍要再过一层二次确认（由调用方弹 `ThemesConfirmSheet`）。
 */
export function ThemeActionSheet({
    entry,
    busy = false,
    onClose,
    onDisable,
    onDelete
}: {
    entry: MobileThemeListEntry | null;
    busy?: boolean;
    onClose: () => void;
    onDisable: () => void;
    onDelete: () => void;
}) {
    const { t } = useTranslation('mobile');
    if (!entry) {
        return null;
    }

    return (
        <BottomSheet
            open
            title={entry.name}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-2 px-2 pb-2">
                {entry.active ? (
                    <button
                        type="button"
                        disabled={busy}
                        onClick={onDisable}
                        className="border-border flex min-h-12 w-full items-center gap-3 rounded-xl border px-4 text-left text-sm disabled:opacity-50"
                    >
                        <BrushIcon className="size-4 shrink-0" />
                        {t('themes.community.action.disable_theme')}
                    </button>
                ) : null}
                <button
                    type="button"
                    disabled={busy}
                    onClick={onDelete}
                    className="border-border text-destructive flex min-h-12 w-full items-center gap-3 rounded-xl border px-4 text-left text-sm disabled:opacity-50"
                >
                    <Trash2Icon className="size-4 shrink-0" />
                    {t('themes.community.action.delete_theme')}
                </button>
            </div>
        </BottomSheet>
    );
}
