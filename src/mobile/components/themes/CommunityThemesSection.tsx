import {
    CloudOffIcon,
    ExternalLinkIcon,
    RefreshCwIcon,
    SearchIcon,
    XIcon
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { cn } from '@/lib/utils';
import { Spinner } from '@/ui/shadcn/spinner';

import { openExternalLink } from '../../platform';
import {
    deleteMobileTheme,
    disableMobileTheme,
    enableMobileTheme,
    installMobileTheme,
    refreshMobileThemeCatalog,
    setMobileThemeFilter,
    setMobileThemeMode,
    setMobileThemeQuery,
    showMoreMobileThemes,
    updateAllMobileThemes,
    updateMobileTheme
} from '../../runtime/mobileThemesController';
import {
    useMobileThemesStore,
    type MobileThemeFilter
} from '../../state/mobileThemesStore';
import { SettingsChipGroup } from '../settings/SettingsPrimitives';
import { ThemeActionSheet } from './ThemeActionSheet';
import { ThemeCurrentBar } from './ThemeCurrentBar';
import { ThemeDetailSheet } from './ThemeDetailSheet';
import { ThemeListRow } from './ThemeListRow';
import {
    COMMUNITY_THEMES_REPOSITORY_URL,
    MOBILE_THEME_MODE_OPTIONS,
    buildMobileThemeEntries,
    filterMobileThemeEntries,
    mobileThemeControlsThemeMode,
    mobileThemePrimaryAction,
    type MobileThemeListEntry
} from './themeModel';
import { ThemesConfirmSheet } from './ThemesConfirmSheet';

/**
 * 社区主题区块（桌面 `CommunityThemesSection` 的触屏版）。
 *
 * 逐条保留桌面机制：
 * - 顶部「当前启用主题」条：有更新给更新按钮、主题支持明暗时给明暗分段、
 *   「更多操作」里是禁用 / 删除（删除带二次确认）；
 * - 三个筛选页签（全部 / 已安装 / 可更新，可更新页签在没有更新时隐藏，
 *   且选中它时自动回落到「全部」）；
 * - 搜索（名称 / 作者 / 标签）与「全部更新」「检查更新」「制作并提交主题」；
 * - 目录为空 → 空态；筛选后为空 → 「没有符合搜索条件的主题」；
 * - 详情面板里的主动作按「有更新先更新 → 已装启用 → 未装安装」。
 *
 * 手机端的差异只有形态：卡片网格改单列 + 「加载更多」分页；对话框改底部面板；
 * 桌面那个全局「主题有新版本」toast 没有对应载体（手机端没有 toast 服务），
 * 更新提示落在当前主题条的更新按钮与徽标上。
 */
export function CommunityThemesSection() {
    const { t } = useTranslation('mobile');
    const {
        catalog,
        installedThemes,
        installedTheme,
        enabled,
        updates,
        statsById,
        loading,
        catalogLoading,
        filter,
        query,
        visibleCount,
        themeMode
    } = useMobileThemesStore(
        useShallow((state) => ({
            catalog: state.catalog,
            installedThemes: state.installedThemes,
            installedTheme: state.installedTheme,
            enabled: state.enabled,
            updates: state.updates,
            statsById: state.statsById,
            loading: state.loading,
            catalogLoading: state.catalogLoading,
            filter: state.filter,
            query: state.query,
            visibleCount: state.visibleCount,
            themeMode: state.themeMode
        }))
    );
    const [detailThemeId, setDetailThemeId] = useState<string | null>(null);
    const [actionSheetOpen, setActionSheetOpen] = useState(false);
    const [pendingDeleteThemeId, setPendingDeleteThemeId] = useState<
        string | null
    >(null);

    const entries = useMemo(
        () =>
            buildMobileThemeEntries({
                catalog,
                installedThemes,
                installedTheme,
                enabled,
                updates,
                statsById
            }),
        [catalog, enabled, installedTheme, installedThemes, statsById, updates]
    );
    const activeEntry = entries.find((entry) => entry.active) ?? null;
    const detailEntry =
        entries.find((entry) => entry.id === detailThemeId) ?? null;
    const installedCount = entries.filter((entry) => entry.installed).length;
    // 与桌面一致：没有可更新项时「可更新」页签不出现，选中它时回落到「全部」。
    const effectiveFilter: MobileThemeFilter =
        filter === 'updates' && !updates.length ? 'all' : filter;
    const visibleEntries = useMemo(
        () => filterMobileThemeEntries(entries, effectiveFilter, query),
        [effectiveFilter, entries, query]
    );
    const pagedEntries = visibleEntries.slice(0, visibleCount);
    const hasMore = visibleEntries.length > visibleCount;
    const themeModeSwitchable = !mobileThemeControlsThemeMode(
        enabled,
        installedTheme
    );
    const busy = loading || catalogLoading;

    function runPrimaryAction(entry: MobileThemeListEntry): void {
        const action = mobileThemePrimaryAction(entry);
        if (action === 'update') {
            void updateMobileTheme(entry.id);
            return;
        }
        if (action === 'enable') {
            void enableMobileTheme(entry.id);
            return;
        }
        if (action === 'install' && entry.manifest) {
            void installMobileTheme(entry.manifest);
        }
    }

    const filterTabs: Array<{
        value: MobileThemeFilter;
        label: string;
        count: number;
    }> = [
        {
            value: 'all',
            label: t('themes.community.tabs.all'),
            count: entries.length
        },
        {
            value: 'installed',
            label: t('themes.community.tabs.installed'),
            count: installedCount
        },
        ...(updates.length
            ? [
                  {
                      value: 'updates' as const,
                      label: t('themes.community.tabs.updates'),
                      count: updates.length
                  }
              ]
            : [])
    ];

    return (
        <div className="flex flex-col gap-3">
            {activeEntry ? (
                <ThemeCurrentBar
                    entry={activeEntry}
                    loading={loading}
                    onUpdate={() => void updateMobileTheme(activeEntry.id)}
                    onOpen={() => setDetailThemeId(activeEntry.id)}
                    onMoreActions={() => setActionSheetOpen(true)}
                    modeControl={
                        installedTheme?.modeSwitch && themeModeSwitchable ? (
                            <SettingsChipGroup
                                options={MOBILE_THEME_MODE_OPTIONS.map(
                                    (mode) => ({
                                        value: mode,
                                        label: t(`themes.mode.${mode}`)
                                    })
                                )}
                                value={themeMode}
                                disabled={loading}
                                onChange={(value) =>
                                    void setMobileThemeMode(
                                        value as typeof themeMode
                                    )
                                }
                            />
                        ) : null
                    }
                />
            ) : null}

            <div
                role="tablist"
                aria-label={t('themes.community.tabs.all')}
                className="grid grid-cols-3 gap-1"
            >
                {filterTabs.map((tab) => (
                    <button
                        key={tab.value}
                        type="button"
                        role="tab"
                        aria-selected={effectiveFilter === tab.value}
                        onClick={() => setMobileThemeFilter(tab.value)}
                        className={cn(
                            'flex min-h-11 items-center justify-center gap-1 rounded-full text-sm transition-colors',
                            effectiveFilter === tab.value
                                ? 'bg-primary text-primary-foreground font-medium'
                                : 'border-border text-muted-foreground border active:bg-[var(--state-pressed-surface)]'
                        )}
                    >
                        <span className="truncate">{tab.label}</span>
                        <span className="shrink-0 text-xs tabular-nums opacity-80">
                            {tab.count}
                        </span>
                    </button>
                ))}
            </div>

            <div className="relative flex items-center">
                <SearchIcon className="text-muted-foreground pointer-events-none absolute left-3.5 size-5" />
                <input
                    type="search"
                    value={query}
                    onChange={(event) =>
                        setMobileThemeQuery(event.target.value)
                    }
                    placeholder={t('themes.community.search_placeholder')}
                    aria-label={t('themes.community.search_label')}
                    className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-12 w-full rounded-full border pr-12 pl-10 text-base outline-none focus-visible:ring-3 [&::-webkit-search-cancel-button]:hidden"
                />
                {query ? (
                    <button
                        type="button"
                        aria-label={t('themes.community.clear_search')}
                        onClick={() => setMobileThemeQuery('')}
                        className="text-muted-foreground absolute right-1 flex size-11 items-center justify-center rounded-full"
                    >
                        <XIcon className="size-5" />
                    </button>
                ) : null}
            </div>

            <div className="flex items-center gap-2">
                {updates.length ? (
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => void updateAllMobileThemes()}
                        className="border-border min-h-11 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        {t('themes.community.action.update_all')}
                    </button>
                ) : null}
                <button
                    type="button"
                    aria-label={t('themes.community.action.check_updates')}
                    disabled={busy}
                    onClick={() => void refreshMobileThemeCatalog()}
                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                >
                    {catalogLoading ? (
                        <Spinner className="size-5" />
                    ) : (
                        <RefreshCwIcon className="size-5" />
                    )}
                </button>
                <button
                    type="button"
                    onClick={() =>
                        void openExternalLink(COMMUNITY_THEMES_REPOSITORY_URL)
                    }
                    className="border-border ml-auto flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)]"
                >
                    <ExternalLinkIcon className="size-4" />
                    {t('themes.community.action.contribute')}
                </button>
            </div>

            {!entries.length ? (
                <div className="text-muted-foreground flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
                    <CloudOffIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('themes.community.empty')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('themes.community.empty_hint')}
                    </p>
                </div>
            ) : !visibleEntries.length ? (
                <p className="text-muted-foreground py-8 text-center text-sm">
                    {t('themes.community.browse.no_results')}
                </p>
            ) : (
                <>
                    <div className="flex flex-col gap-2">
                        {pagedEntries.map((entry) => (
                            <ThemeListRow
                                key={entry.id}
                                entry={entry}
                                onOpen={() => setDetailThemeId(entry.id)}
                            />
                        ))}
                    </div>
                    <div className="flex items-center justify-center px-4 py-2">
                        {hasMore ? (
                            <button
                                type="button"
                                onClick={showMoreMobileThemes}
                                className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                            >
                                {t('themes.community.show_more')}
                            </button>
                        ) : (
                            <span className="text-muted-foreground text-xs">
                                {t('themes.community.all_loaded')}
                            </span>
                        )}
                    </div>
                </>
            )}

            <ThemeDetailSheet
                entry={detailEntry}
                loading={loading}
                onClose={() => setDetailThemeId(null)}
                onPrimaryAction={() => {
                    if (detailEntry) {
                        runPrimaryAction(detailEntry);
                    }
                }}
                onDisable={() => void disableMobileTheme()}
                onDelete={() => {
                    if (detailEntry) {
                        setPendingDeleteThemeId(detailEntry.id);
                    }
                }}
            />

            <ThemeActionSheet
                entry={actionSheetOpen ? activeEntry : null}
                busy={loading}
                onClose={() => setActionSheetOpen(false)}
                onDisable={() => {
                    setActionSheetOpen(false);
                    void disableMobileTheme();
                }}
                onDelete={() => {
                    setActionSheetOpen(false);
                    if (activeEntry) {
                        setPendingDeleteThemeId(activeEntry.id);
                    }
                }}
            />

            <ThemesConfirmSheet
                open={pendingDeleteThemeId !== null}
                title={t('themes.confirm.delete_theme_title')}
                description={t('themes.confirm.delete_theme_description')}
                confirmLabel={t('themes.confirm.delete_theme_confirm')}
                busy={loading}
                onCancel={() => setPendingDeleteThemeId(null)}
                onConfirm={() => {
                    const themeId = pendingDeleteThemeId;
                    setPendingDeleteThemeId(null);
                    setDetailThemeId(null);
                    void deleteMobileTheme(themeId ?? undefined);
                }}
            />
        </div>
    );
}
