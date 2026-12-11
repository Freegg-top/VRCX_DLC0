import {
    useConfigBoolPreference,
    useConfigFloatPreference
} from '@/lib/useConfigPreference';

import {
    DEFAULT_DISPLAY_VRC_PROFILE_THEMES,
    DEFAULT_PROFILE_BACKGROUND_OPACITY,
    PROFILE_THEME_DISPLAY_CONFIG_KEYS
} from './profileThemeDisplay';

/**
 * VRC+ 资料主题的两个展示偏好（旧版在「设置 → 界面」，机器级、不跟随账号）。
 *
 * 读写走 `useConfigPreference`（直落 `configRepository` + 广播偏好变更），
 * 不进 `preferencesStore`。
 */

export type ProfileThemeDisplayPreferences = {
    displayThemes: boolean;
    setDisplayThemes: (value: boolean) => void;
    backgroundOpacity: number;
    setBackgroundOpacity: (value: number) => void;
};

export function useProfileThemeDisplayPreferences(): ProfileThemeDisplayPreferences {
    const [displayThemes, setDisplayThemes] = useConfigBoolPreference(
        PROFILE_THEME_DISPLAY_CONFIG_KEYS.displayThemes,
        DEFAULT_DISPLAY_VRC_PROFILE_THEMES
    );
    const [backgroundOpacity, setBackgroundOpacity] = useConfigFloatPreference(
        PROFILE_THEME_DISPLAY_CONFIG_KEYS.backgroundOpacity,
        DEFAULT_PROFILE_BACKGROUND_OPACITY
    );

    return {
        displayThemes,
        setDisplayThemes,
        backgroundOpacity,
        setBackgroundOpacity
    };
}
