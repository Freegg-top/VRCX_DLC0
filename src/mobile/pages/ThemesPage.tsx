import { ServerOffIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { Spinner } from '@/ui/shadcn/spinner';

import {
    SettingsFailure,
    SettingsStatus
} from '../components/settings/SettingsPrimitives';
import { AccentColorCard } from '../components/themes/AccentColorCard';
import { CommunityThemesSection } from '../components/themes/CommunityThemesSection';
import { CustomCssCard } from '../components/themes/CustomCssCard';
import {
    mobileThemeControlsAccent,
    resolveActiveMobileThemeSource
} from '../components/themes/themeModel';
import { ThemesConfirmSheet } from '../components/themes/ThemesConfirmSheet';
import { ThemeSourceCard } from '../components/themes/ThemeSourceCard';
import {
    clearMobileThemeOverrideCss,
    clearMobileThemesFeedback,
    disableMobileThemeOverrideCss,
    initializeMobileThemes,
    refreshMobileThemeCatalog,
    saveMobileThemeOverrideCss,
    selectMobileBuiltInSource,
    selectMobileCommunitySource,
    setMobileThemeAccentOverride,
    setMobileThemeColor,
    setMobileThemeMode
} from '../runtime/mobileThemesController';
import { useMobileThemesStore } from '../state/mobileThemesStore';

/** 成功提示的自动消失时间（桌面 toast 同量级）。 */
const SUCCESS_FEEDBACK_TIMEOUT_MS = 4000;

/**
 * 主题页（移动端，推入页）。
 *
 * 桌面 `features/themes/ThemesPage.tsx` 的触屏版，区块顺序照旧：
 * 当前主题（来源 + 默认主题下的明暗）→ 社区主题 → 强调色 → 自定义 CSS。
 *
 * 与桌面的有意差异：
 * - 没有「背景图片」来源（`app__background_image_*` 与文件夹选择器不在移动端
 *   命令面里），卡片脚注里说明它只在桌面可用；
 * - 没有「本地主题预览」开发者区块（桌面专属命令 + 文件夹选择器，且只在
 *   devtools 构建里出现）；
 * - 主题应用只改 DOM（`themeApplier`），不碰窗口 / 缩放 / 托盘；
 * - 动作结果不进 toast（手机端没有 toast 服务），落在页面顶部一行提示。
 */
export function ThemesPage() {
    const { t } = useTranslation('mobile');
    const {
        status,
        error,
        themeMode,
        themeColor,
        accentOverride,
        enabled,
        installedTheme,
        catalogCount,
        installedCount,
        catalogError,
        overrideCss,
        overrideCssLength,
        loading,
        selectedSource,
        feedback
    } = useMobileThemesStore(
        useShallow((state) => ({
            status: state.status,
            error: state.error,
            themeMode: state.themeMode,
            themeColor: state.themeColor,
            accentOverride: state.accentOverride,
            enabled: state.enabled,
            installedTheme: state.installedTheme,
            catalogCount: state.catalog.length,
            installedCount: state.installedThemes.length,
            catalogError: state.catalogError,
            overrideCss: state.overrideCss,
            overrideCssLength: state.overrideCssLength,
            loading: state.loading,
            selectedSource: state.selectedSource,
            feedback: state.feedback
        }))
    );
    const [overrideDraft, setOverrideDraft] = useState(overrideCss);
    const [customCssOpen, setCustomCssOpen] = useState(
        Boolean(overrideCssLength)
    );
    const [clearOverrideConfirmOpen, setClearOverrideConfirmOpen] =
        useState(false);

    useEffect(() => {
        void initializeMobileThemes();
    }, []);

    // 投影里的自定义 CSS 变了（初始化完成 / 应用 / 清空）就同步到编辑框。
    useEffect(() => {
        setOverrideDraft(overrideCss);
    }, [overrideCss]);

    // 与桌面一致：已有生效的自定义 CSS 时自动展开编辑器。
    useEffect(() => {
        if (overrideCssLength) {
            setCustomCssOpen(true);
        }
    }, [overrideCssLength]);

    const activeSource = resolveActiveMobileThemeSource(enabled);
    const visibleSource =
        activeSource === 'built-in' ? selectedSource : activeSource;

    // 与桌面一致：社区主题一旦生效，来源页签跟着切过去。
    useEffect(() => {
        if (activeSource !== 'built-in') {
            useMobileThemesStore.getState().setSelectedSource(activeSource);
        }
    }, [activeSource]);

    // 成功提示 4 秒后自动消失（桌面是带超时的 toast）；失败提示保留到下一次动作。
    useEffect(() => {
        if (!feedback || feedback.tone !== 'success') {
            return undefined;
        }
        const timer = window.setTimeout(() => {
            clearMobileThemesFeedback();
        }, SUCCESS_FEEDBACK_TIMEOUT_MS);
        return () => window.clearTimeout(timer);
    }, [feedback]);

    const hasContent = catalogCount > 0 || installedCount > 0;
    const themeControlsAccent = mobileThemeControlsAccent(
        enabled,
        installedTheme
    );
    const accentThemeName = installedTheme?.themeName ?? '';
    const customCssBadge = overrideCssLength
        ? t('themes.summary.custom_css_on')
        : '';

    if (status === 'host-unavailable') {
        return (
            <div className="text-muted-foreground flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                <ServerOffIcon className="size-7" />
                <p className="text-foreground text-base font-medium">
                    {t('themes.host_unavailable')}
                </p>
                <p className="max-w-sm text-sm leading-relaxed">
                    {t('themes.host_unavailable_hint')}
                </p>
            </div>
        );
    }

    if (status === 'loading' && !hasContent) {
        return (
            <div className="text-muted-foreground flex min-h-0 flex-1 flex-col items-center justify-center gap-3">
                <Spinner className="size-6" />
                <p className="text-sm">{t('themes.loading')}</p>
            </div>
        );
    }

    if (status === 'error' && !hasContent) {
        return (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                <SettingsFailure
                    message={t('themes.load_failed')}
                    detail={error}
                />
                <button
                    type="button"
                    onClick={() => void initializeMobileThemes()}
                    className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                >
                    {t('common.retry')}
                </button>
            </div>
        );
    }

    return (
        <div className="mobile-scroll flex min-h-0 flex-1 flex-col gap-3 px-4 py-4">
            {status === 'error' && hasContent ? (
                <SettingsFailure
                    message={t('themes.load_failed')}
                    detail={error}
                />
            ) : null}

            {feedback ? (
                feedback.tone === 'error' ? (
                    <SettingsFailure
                        message={t(feedback.messageKey, {
                            version: feedback.version
                        })}
                        detail={feedback.detail}
                    />
                ) : (
                    <SettingsStatus tone="success">
                        {t(feedback.messageKey, { version: feedback.version })}
                    </SettingsStatus>
                )
            ) : null}

            <ThemeSourceCard
                visibleSource={visibleSource}
                onSelectBuiltIn={() => void selectMobileBuiltInSource()}
                onSelectCommunity={() => void selectMobileCommunitySource()}
                themeMode={themeMode}
                onThemeModeChange={(mode) => void setMobileThemeMode(mode)}
                themeModeVisible={visibleSource === 'built-in'}
                customCssBadge={customCssBadge}
                busy={loading}
            />

            {visibleSource === 'community' ? <CommunityThemesSection /> : null}

            {/* 社区主题目录要连上游仓库，拿不到时只在这一块给失败提示 + 重试；
                主题源 / 明暗 / 强调色 / 自定义 CSS 读本机配置，不受影响。 */}
            {catalogError ? (
                <div className="border-border bg-card flex flex-col gap-2 rounded-xl border p-3">
                    <SettingsFailure
                        message={t('themes.catalog_failed')}
                        detail={catalogError}
                    />
                    <button
                        type="button"
                        onClick={() => void refreshMobileThemeCatalog()}
                        className="border-border min-h-11 self-start rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                </div>
            ) : null}

            <AccentColorCard
                themeColor={themeColor}
                themeControlsAccent={themeControlsAccent}
                accentOverride={accentOverride}
                accentThemeName={accentThemeName}
                onThemeColorChange={(color) => void setMobileThemeColor(color)}
                onAccentOverrideChange={(override) =>
                    void setMobileThemeAccentOverride(override)
                }
                busy={loading}
            />

            <CustomCssCard
                open={customCssOpen}
                onOpenChange={setCustomCssOpen}
                overrideCssLength={overrideCssLength}
                draft={overrideDraft}
                onDraftChange={setOverrideDraft}
                onSave={() => void saveMobileThemeOverrideCss(overrideDraft)}
                onDisable={() => void disableMobileThemeOverrideCss()}
                onClear={() => setClearOverrideConfirmOpen(true)}
                busy={loading}
            />

            <ThemesConfirmSheet
                open={clearOverrideConfirmOpen}
                title={t('themes.confirm.clear_override_title')}
                description={t('themes.confirm.clear_override_description')}
                confirmLabel={t('themes.confirm.clear_override_confirm')}
                busy={loading}
                onCancel={() => setClearOverrideConfirmOpen(false)}
                onConfirm={() => {
                    setClearOverrideConfirmOpen(false);
                    void clearMobileThemeOverrideCss().then(() => {
                        setOverrideDraft('');
                    });
                }}
            />
        </div>
    );
}
