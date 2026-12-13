import { useTranslation } from 'react-i18next';

import type {
    MobileThemeMode,
    MobileThemeSource
} from '../../state/mobileThemesStore';
import { SettingsChipGroup } from '../settings/SettingsPrimitives';
import { MOBILE_THEME_MODE_OPTIONS } from './themeModel';
import { ThemesCard } from './ThemesCard';

/**
 * 「当前主题」区块（桌面 `ThemeSourceSelector` 的触屏版）。
 *
 * 桌面是三段 ToggleGroup（默认 / 背景图片 / 社区主题）+ 默认主题下的明暗分段；
 * 手机上背景图片整条链路不成立（命令不在移动端命令面里），只留两个来源，
 * 并在卡片脚注里说明原因。明暗分段在「社区主题锁定明暗」时与桌面一样不显示
 * （由页面传 `themeModeVisible`）。
 */
export function ThemeSourceCard({
    visibleSource,
    onSelectBuiltIn,
    onSelectCommunity,
    themeMode,
    onThemeModeChange,
    themeModeVisible,
    customCssBadge,
    busy = false
}: {
    visibleSource: MobileThemeSource;
    onSelectBuiltIn: () => void;
    onSelectCommunity: () => void;
    themeMode: MobileThemeMode;
    onThemeModeChange: (themeMode: MobileThemeMode) => void;
    themeModeVisible: boolean;
    customCssBadge: string;
    busy?: boolean;
}) {
    const { t } = useTranslation('mobile');

    return (
        <ThemesCard
            title={t('themes.summary.header')}
            badge={
                customCssBadge ? (
                    <span className="bg-muted text-muted-foreground rounded-md px-1.5 py-0.5 text-xs">
                        {customCssBadge}
                    </span>
                ) : null
            }
        >
            <SettingsChipGroup
                options={[
                    {
                        value: 'built-in',
                        label: t('themes.source.built_in')
                    },
                    {
                        value: 'community',
                        label: t('themes.source.community')
                    }
                ]}
                value={visibleSource}
                disabled={busy}
                onChange={(value) => {
                    if (value === 'community') {
                        onSelectCommunity();
                        return;
                    }
                    onSelectBuiltIn();
                }}
            />

            {visibleSource === 'built-in' ? (
                <div className="flex flex-col gap-2">
                    <p className="text-muted-foreground text-xs leading-relaxed">
                        {t('themes.source.built_in_description')}
                    </p>
                    {themeModeVisible ? (
                        <SettingsChipGroup
                            options={MOBILE_THEME_MODE_OPTIONS.map((mode) => ({
                                value: mode,
                                label: t(`themes.mode.${mode}`)
                            }))}
                            value={themeMode}
                            disabled={busy}
                            onChange={(value) =>
                                onThemeModeChange(value as MobileThemeMode)
                            }
                        />
                    ) : null}
                </div>
            ) : null}

            <p className="text-muted-foreground text-xs leading-relaxed">
                {t('themes.source.background_note')}
            </p>
        </ThemesCard>
    );
}
