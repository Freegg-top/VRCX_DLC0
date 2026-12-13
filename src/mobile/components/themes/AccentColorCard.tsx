import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { THEME_COLORS } from '@/shared/constants/themes';
import { normalizeCustomThemeColor } from '@/shared/utils/themeColor';

import { ThemesCard } from './ThemesCard';

const DEFAULT_CUSTOM_THEME_COLOR = '#2563eb';

/**
 * 强调色区块（桌面 `AccentColorPicker` 的触屏版）。
 *
 * 逐条保留桌面行为：
 * - 七个预设 + 自定义色（取色器 + 十六进制输入）；
 * - 社区主题提供强调色时给出说明，并提供「覆盖主题强调色」开关；
 *   主题接管且未覆盖时整套控件禁用（桌面 `accentControlled`）；
 * - 十六进制输入在失焦 / 回车时提交，非法值回退到当前色。
 */
export function AccentColorCard({
    themeColor,
    themeControlsAccent,
    accentOverride,
    accentThemeName,
    onThemeColorChange,
    onAccentOverrideChange,
    busy = false
}: {
    themeColor: string;
    themeControlsAccent: boolean;
    accentOverride: boolean;
    accentThemeName: string;
    onThemeColorChange: (themeColor: string) => void;
    onAccentOverrideChange: (accentOverride: boolean) => void;
    busy?: boolean;
}) {
    const { t } = useTranslation('mobile');
    const accentControlled = themeControlsAccent && !accentOverride;
    const activeCustomColor = normalizeCustomThemeColor(themeColor);
    const [customColorDraft, setCustomColorDraft] = useState(
        activeCustomColor ?? DEFAULT_CUSTOM_THEME_COLOR
    );
    const customColorActive = activeCustomColor !== null;
    const normalizedCustomColor = normalizeCustomThemeColor(customColorDraft);
    const customColorInvalid = normalizedCustomColor === null;
    const customColorValue =
        normalizedCustomColor ??
        activeCustomColor ??
        DEFAULT_CUSTOM_THEME_COLOR;

    useEffect(() => {
        if (activeCustomColor) {
            setCustomColorDraft(activeCustomColor);
        }
    }, [activeCustomColor]);

    function commitCustomColor(value: string): void {
        const normalized = normalizeCustomThemeColor(value);
        if (!normalized) {
            setCustomColorDraft(
                activeCustomColor ?? DEFAULT_CUSTOM_THEME_COLOR
            );
            return;
        }
        setCustomColorDraft(normalized);
        onThemeColorChange(normalized);
    }

    return (
        <ThemesCard
            title={t('themes.accent.header')}
            description={
                themeControlsAccent
                    ? accentOverride
                        ? t('themes.accent.override_hint')
                        : t('themes.accent.provided_by_theme', {
                              name: accentThemeName
                          })
                    : undefined
            }
        >
            {themeControlsAccent ? (
                <button
                    type="button"
                    role="switch"
                    aria-checked={accentOverride}
                    aria-label={t('themes.accent.override_theme')}
                    disabled={busy}
                    onClick={() => onAccentOverrideChange(!accentOverride)}
                    className="mobile-pressable border-border flex min-h-13 w-full items-center justify-between gap-4 rounded-xl border px-3 py-2 text-left disabled:opacity-50"
                >
                    <span className="text-sm">
                        {t('themes.accent.override_theme')}
                    </span>
                    <span
                        aria-hidden="true"
                        className={cn(
                            'relative h-7 w-12 shrink-0 rounded-full transition-colors',
                            accentOverride
                                ? 'bg-primary'
                                : 'bg-input dark:bg-input/80'
                        )}
                    >
                        <span
                            className={cn(
                                'absolute top-0.5 size-6 rounded-full transition-transform',
                                accentOverride
                                    ? 'bg-primary-foreground translate-x-5'
                                    : 'bg-background dark:bg-foreground translate-x-0.5'
                            )}
                        />
                    </span>
                </button>
            ) : null}

            <div className="flex flex-wrap gap-2">
                {THEME_COLORS.map((color) => (
                    <button
                        key={color.key}
                        type="button"
                        aria-pressed={themeColor === color.key}
                        disabled={accentControlled || busy}
                        onClick={() => onThemeColorChange(color.key)}
                        className={cn(
                            'flex min-h-11 items-center gap-2 rounded-full border px-3 text-sm disabled:opacity-50',
                            themeColor === color.key
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-border text-foreground'
                        )}
                    >
                        <span
                            aria-hidden="true"
                            className="border-foreground/10 size-3 shrink-0 rounded-full border"
                            style={{ backgroundColor: color.swatch }}
                        />
                        {t(`themes.color.${color.key}`)}
                    </button>
                ))}
            </div>

            <div className="flex items-end gap-2">
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <label
                        htmlFor="mobile-theme-accent-hex"
                        className="text-muted-foreground text-sm font-medium"
                    >
                        {t('themes.accent.hex_label')}
                    </label>
                    <input
                        id="mobile-theme-accent-hex"
                        className="border-input bg-background text-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-12 w-full rounded-xl border px-3.5 font-mono text-base uppercase outline-none focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50"
                        aria-invalid={customColorInvalid || undefined}
                        disabled={accentControlled || busy}
                        inputMode="text"
                        autoComplete="off"
                        autoCapitalize="characters"
                        spellCheck={false}
                        maxLength={7}
                        value={customColorDraft}
                        onChange={(event) =>
                            setCustomColorDraft(event.target.value)
                        }
                        onBlur={(event) =>
                            commitCustomColor(event.target.value)
                        }
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.currentTarget.blur();
                            }
                        }}
                    />
                </div>
                <input
                    type="color"
                    aria-label={t('themes.accent.custom')}
                    disabled={accentControlled || busy}
                    value={customColorValue}
                    onChange={(event) => commitCustomColor(event.target.value)}
                    className="border-input bg-background size-12 shrink-0 cursor-pointer rounded-xl border p-1 disabled:cursor-not-allowed disabled:opacity-50"
                />
            </div>
            {customColorInvalid ? (
                <p className="text-destructive text-xs">
                    {t('themes.accent.hex_invalid')}
                </p>
            ) : null}
            <button
                type="button"
                aria-pressed={customColorActive}
                disabled={accentControlled || busy || customColorInvalid}
                onClick={() => commitCustomColor(customColorValue)}
                className={cn(
                    'flex min-h-11 items-center justify-center gap-2 rounded-full border px-4 text-sm disabled:opacity-50',
                    customColorActive
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border text-foreground'
                )}
            >
                <span
                    aria-hidden="true"
                    className="border-foreground/10 size-3 shrink-0 rounded-full border"
                    style={{ backgroundColor: customColorValue }}
                />
                {t('themes.accent.custom')}
            </button>
        </ThemesCard>
    );
}
