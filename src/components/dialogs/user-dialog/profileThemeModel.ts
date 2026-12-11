import type {
    ProfileThemeCatalogOutput,
    ProfileThemeCreateRequest,
    ProfileThemeOutput,
    ProfileThemeUpdateRequest
} from '@/platform/tauri/bindings';

/**
 * VRC+ 个人资料主题的纯模型（无 IO / 无 React）。
 *
 * 旧版 `EditProfileDialog.vue` 的主题段：
 * - 名称 1–12 字符（输入框 `maxlength=12`，新建弹窗 `pattern: /^.{1,12}$/`）；
 * - 三个颜色是 6 位 hex（不带 `#`），非法值一律规整成空串，不往命令里送；
 * - 新建主题用默认色（旧版取 `cachedConfig.profileDefaults`，新版前端拿不到
 *   该配置，固定用旧版兜底值）；
 * - 当前主题高亮 = self profile 的 `themeId`（目录里没有该条目时视为未选中）。
 */

export const PROFILE_THEME_NAME_MAX_LENGTH = 12;

/** 旧版 `createTheme()` 的兜底配色（`profileDefaults` 缺省时）。 */
export const DEFAULT_PROFILE_THEME_COLORS = Object.freeze({
    buttonColor: '064b5c',
    iconColor: '6ae3f9',
    subtextColor: 'a9a9a9'
});

export type ProfileTheme = {
    id: string;
    name: string;
    buttonColor: string;
    iconColor: string;
    subtextColor: string;
};

export type ProfileThemeDraft = {
    name: string;
    buttonColor: string;
    iconColor: string;
    subtextColor: string;
};

export type ProfileThemeCatalog = {
    themes: ProfileTheme[];
    /** self profile 当前套用的主题 id（目录里没有时为空串）。 */
    selectedThemeId: string;
    /** self profile 当前套用的配色（新建主题时的初始色）。 */
    colors: ProfileThemeDraft;
};

export type ProfileThemeColorField =
    | 'buttonColor'
    | 'iconColor'
    | 'subtextColor';

export type ProfileThemeValidationField = 'name' | ProfileThemeColorField;

export const PROFILE_THEME_COLOR_FIELDS: readonly ProfileThemeColorField[] = [
    'buttonColor',
    'iconColor',
    'subtextColor'
];

/** 名称 / 颜色不合法（命令入参校验失败）。 */
export class ProfileThemeValidationError extends Error {
    readonly field: ProfileThemeValidationField;

    constructor(field: ProfileThemeValidationField) {
        super(`Invalid profile theme ${field}.`);
        this.name = 'ProfileThemeValidationError';
        this.field = field;
    }
}

export function createEmptyProfileThemeDraft(): ProfileThemeDraft {
    return { name: '', buttonColor: '', iconColor: '', subtextColor: '' };
}

/** 6 位 hex（去 `#`、小写）；非法值返回空串。 */
export function normalizeProfileThemeColor(value: unknown): string {
    const hex = String(value ?? '')
        .trim()
        .replace(/^#/, '')
        .toLowerCase();
    return /^[0-9a-f]{6}$/.test(hex) ? hex : '';
}

/** `<input type="color">` 的取值（空值给 `#ffffff`，避免控件显示成黑色）。 */
export function profileThemeColorInputValue(value: unknown): string {
    const normalized = normalizeProfileThemeColor(value);
    return normalized ? `#${normalized}` : '#ffffff';
}

/** 旧版 `pattern: /^.{1,12}$/`：1–12 个字符，不裁剪。 */
export function isProfileThemeNameValid(name: unknown): boolean {
    const value = String(name ?? '');
    return value.length >= 1 && value.length <= PROFILE_THEME_NAME_MAX_LENGTH;
}

export function normalizeProfileThemeOutput(
    theme: ProfileThemeOutput | null | undefined
): ProfileTheme | null {
    const id = typeof theme?.id === 'string' ? theme.id.trim() : '';
    if (!id) {
        return null;
    }
    return {
        id,
        name: String(theme?.name ?? ''),
        buttonColor: normalizeProfileThemeColor(theme?.buttonColor),
        iconColor: normalizeProfileThemeColor(theme?.iconColor),
        subtextColor: normalizeProfileThemeColor(theme?.subtextColor)
    };
}

export function normalizeProfileThemeCatalog(
    output: ProfileThemeCatalogOutput | null | undefined
): ProfileThemeCatalog {
    const themes = (Array.isArray(output?.themes) ? output.themes : [])
        .map((theme) => normalizeProfileThemeOutput(theme))
        .filter((theme): theme is ProfileTheme => theme !== null);
    const rawThemeId =
        typeof output?.themeId === 'string' ? output.themeId.trim() : '';
    const selectedThemeId = themes.some((theme) => theme.id === rawThemeId)
        ? rawThemeId
        : '';
    const selectedTheme =
        themes.find((theme) => theme.id === selectedThemeId) ?? null;

    return {
        themes,
        selectedThemeId,
        colors: {
            name: selectedTheme?.name ?? '',
            buttonColor:
                normalizeProfileThemeColor(output?.themeButtonColor) ||
                selectedTheme?.buttonColor ||
                '',
            iconColor:
                normalizeProfileThemeColor(output?.themeIconColor) ||
                selectedTheme?.iconColor ||
                '',
            subtextColor:
                normalizeProfileThemeColor(output?.themeSubtextColor) ||
                selectedTheme?.subtextColor ||
                ''
        }
    };
}

export function profileThemeDraftFromTheme(
    theme: ProfileTheme | null | undefined
): ProfileThemeDraft {
    if (!theme) {
        return createEmptyProfileThemeDraft();
    }
    return {
        name: theme.name,
        buttonColor: theme.buttonColor,
        iconColor: theme.iconColor,
        subtextColor: theme.subtextColor
    };
}

export function profileThemeDraftFromCatalog(
    catalog: ProfileThemeCatalog
): ProfileThemeDraft {
    return { ...catalog.colors };
}

/** 名称不合法时抛 `ProfileThemeValidationError('name')`。 */
export function assertProfileThemeName(name: unknown): string {
    if (!isProfileThemeNameValid(name)) {
        throw new ProfileThemeValidationError('name');
    }
    return String(name);
}

/** 颜色不合法时抛 `ProfileThemeValidationError(field)`。 */
export function assertProfileThemeColor(
    field: ProfileThemeColorField,
    value: unknown
): string {
    const normalized = normalizeProfileThemeColor(value);
    if (!normalized) {
        throw new ProfileThemeValidationError(field);
    }
    return normalized;
}

/** 旧版 `createTheme()` 的请求体：名称 + 默认配色。 */
export function buildProfileThemeCreateInput(
    name: string
): ProfileThemeCreateRequest {
    return {
        name: assertProfileThemeName(name),
        ...DEFAULT_PROFILE_THEME_COLORS
    };
}

/**
 * 旧版 `saveTheme()` 的请求体：名称 + 三个颜色全部提交
 * （颜色非法 / 名称超长时抛校验错，不发命令）。
 */
export function buildProfileThemeUpdateParams(
    draft: ProfileThemeDraft
): ProfileThemeUpdateRequest {
    return {
        name: assertProfileThemeName(draft.name),
        buttonColor: assertProfileThemeColor('buttonColor', draft.buttonColor),
        iconColor: assertProfileThemeColor('iconColor', draft.iconColor),
        subtextColor: assertProfileThemeColor(
            'subtextColor',
            draft.subtextColor
        )
    };
}
