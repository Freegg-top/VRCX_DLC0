import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    actionErrorTitle,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { toast } from '@/services/toastService';

import {
    createEmptyProfileThemeDraft,
    profileThemeDraftFromCatalog,
    profileThemeDraftFromTheme,
    ProfileThemeValidationError,
    type ProfileTheme,
    type ProfileThemeDraft
} from './profileThemeModel';
import {
    createProfileTheme,
    deleteProfileTheme,
    fetchProfileThemeCatalog,
    updateProfileTheme
} from './profileThemeService';

const I18N = 'dialog.profile_theme';

/** 旧版 `debounce(saveTheme, 300)`。 */
export const PROFILE_THEME_SAVE_DEBOUNCE_MS = 300;

export type UserDialogProfileThemesController = {
    themes: ProfileTheme[];
    selectedThemeId: string;
    draft: ProfileThemeDraft;
    loading: boolean;
    saving: boolean;
    selectTheme: (themeId: string) => void;
    updateDraft: (patch: Partial<ProfileThemeDraft>) => void;
    createTheme: (name: string) => Promise<boolean>;
    deleteTheme: () => Promise<boolean>;
    reload: () => void;
};

function validationMessageKey(field: string) {
    return field === 'name' ? `${I18N}.name_invalid` : `${I18N}.color_invalid`;
}

/** i18n 键缺省时的英文兜底（主会话补齐 localization 前的过渡）。 */
const FALLBACK_TEXT: Record<string, string> = {
    [`${I18N}.name_invalid`]: 'Theme name must be between 1 and 12 characters.',
    [`${I18N}.color_invalid`]: 'Theme colors must be 6-digit hex values.',
    [`${I18N}.load_failed`]: 'Failed to load profile themes',
    [`${I18N}.create_failed`]: 'Failed to create profile theme',
    [`${I18N}.update_failed`]: 'Failed to update profile theme',
    [`${I18N}.delete_failed`]: 'Failed to delete profile theme'
};

/**
 * 编辑资料面板「主题」页的控制器。
 *
 * 逐条对齐旧版 `EditProfileDialog.vue`：
 * - 列表 / 当前主题高亮（self profile 的 `themeId`）；
 * - 选中主题 → 名称与三个颜色回填（不写回）；
 * - 改名 / 改色 → 同步列表里的名称 + 300ms 防抖写回；
 * - 新建：名称来自弹窗（1–12 字符），配色用默认色，成功后追加并选中；
 * - 删除：成功后从列表移除，列表还有主题时回落到最后一条。
 *
 * 写操作全部走 `profileThemeService`（聚合态在服务层再拦一道）。
 */
export function useUserDialogProfileThemes(): UserDialogProfileThemesController {
    const { t } = useTranslation();
    const [themes, setThemes] = useState<ProfileTheme[]>([]);
    const [selectedThemeId, setSelectedThemeId] = useState('');
    const [draft, setDraft] = useState<ProfileThemeDraft>(
        createEmptyProfileThemeDraft
    );
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    const requestRef = useRef(0);
    const themesRef = useRef<ProfileTheme[]>([]);
    const selectedThemeIdRef = useRef('');
    const draftRef = useRef<ProfileThemeDraft>(createEmptyProfileThemeDraft());
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pendingSaveRef = useRef<{
        themeId: string;
        draft: ProfileThemeDraft;
    } | null>(null);
    const mountedRef = useRef(true);
    // `t` 的身份变化（例如切换语言）不该触发目录重新拉取：放进 ref，
    // 报错文案在调用时现取，`reportError` / `load` 因此保持稳定身份。
    const translateRef = useRef(t);
    useEffect(() => {
        translateRef.current = t;
    }, [t]);

    const applyState = useCallback(
        (
            nextThemes: ProfileTheme[],
            nextSelectedThemeId: string,
            nextDraft: ProfileThemeDraft
        ) => {
            themesRef.current = nextThemes;
            selectedThemeIdRef.current = nextSelectedThemeId;
            draftRef.current = nextDraft;
            setThemes(nextThemes);
            setSelectedThemeId(nextSelectedThemeId);
            setDraft(nextDraft);
        },
        []
    );

    const reportError = useCallback(
        (error: unknown, fallbackKey: string, actingUserId?: string) => {
            const translate = (key: string) =>
                translateRef.current(key, {
                    defaultValue: FALLBACK_TEXT[key] ?? key
                });
            const fallback =
                error instanceof ProfileThemeValidationError
                    ? translate(validationMessageKey(error.field))
                    : translate(fallbackKey);
            toast.add({
                type: 'error',
                title: actionErrorTitle(error, fallback, actingUserId)
            });
        },
        []
    );

    const cancelPendingSave = useCallback(() => {
        if (saveTimerRef.current !== null) {
            clearTimeout(saveTimerRef.current);
            saveTimerRef.current = null;
        }
        pendingSaveRef.current = null;
    }, []);

    const flushSave = useCallback(async () => {
        const pending = pendingSaveRef.current;
        pendingSaveRef.current = null;
        saveTimerRef.current = null;
        if (!pending) {
            return;
        }
        const actingUserId = resolveActingUserId();
        setSaving(true);
        try {
            const theme = await updateProfileTheme(
                pending.themeId,
                pending.draft
            );
            if (!mountedRef.current) {
                return;
            }
            themesRef.current = themesRef.current.map((entry) =>
                entry.id === theme.id ? theme : entry
            );
            setThemes(themesRef.current);
        } catch (error) {
            if (mountedRef.current) {
                reportError(error, `${I18N}.update_failed`, actingUserId);
            }
        } finally {
            if (mountedRef.current) {
                setSaving(false);
            }
        }
    }, [reportError]);

    const scheduleSave = useCallback(
        (themeId: string, nextDraft: ProfileThemeDraft) => {
            pendingSaveRef.current = { themeId, draft: nextDraft };
            if (saveTimerRef.current !== null) {
                clearTimeout(saveTimerRef.current);
            }
            saveTimerRef.current = setTimeout(() => {
                void flushSave();
            }, PROFILE_THEME_SAVE_DEBOUNCE_MS);
        },
        [flushSave]
    );

    const load = useCallback(async () => {
        const requestId = requestRef.current + 1;
        requestRef.current = requestId;
        setLoading(true);
        try {
            const catalog = await fetchProfileThemeCatalog();
            if (!mountedRef.current || requestRef.current !== requestId) {
                return;
            }
            applyState(
                catalog.themes,
                catalog.selectedThemeId,
                profileThemeDraftFromCatalog(catalog)
            );
        } catch (error) {
            if (!mountedRef.current || requestRef.current !== requestId) {
                return;
            }
            reportError(error, `${I18N}.load_failed`, resolveActingUserId());
        } finally {
            if (mountedRef.current && requestRef.current === requestId) {
                setLoading(false);
            }
        }
    }, [applyState, reportError]);

    useEffect(() => {
        mountedRef.current = true;
        void load();
        return () => {
            mountedRef.current = false;
            cancelPendingSave();
            requestRef.current += 1;
        };
    }, [cancelPendingSave, load]);

    const selectTheme = useCallback(
        (themeId: string) => {
            const theme =
                themesRef.current.find((entry) => entry.id === themeId) ?? null;
            if (!theme) {
                return;
            }
            cancelPendingSave();
            applyState(
                themesRef.current,
                theme.id,
                profileThemeDraftFromTheme(theme)
            );
        },
        [applyState, cancelPendingSave]
    );

    const updateDraft = useCallback(
        (patch: Partial<ProfileThemeDraft>) => {
            const nextDraft = { ...draftRef.current, ...patch };
            draftRef.current = nextDraft;
            setDraft(nextDraft);

            const themeId = selectedThemeIdRef.current;
            if (!themeId) {
                return;
            }
            themesRef.current = themesRef.current.map((entry) =>
                entry.id === themeId
                    ? { ...entry, name: nextDraft.name }
                    : entry
            );
            setThemes(themesRef.current);
            scheduleSave(themeId, nextDraft);
        },
        [scheduleSave]
    );

    const createTheme = useCallback(
        async (name: string) => {
            cancelPendingSave();
            const actingUserId = resolveActingUserId();
            setSaving(true);
            try {
                const theme = await createProfileTheme(name);
                if (!mountedRef.current) {
                    return true;
                }
                applyState(
                    [...themesRef.current, theme],
                    theme.id,
                    profileThemeDraftFromTheme(theme)
                );
                return true;
            } catch (error) {
                if (mountedRef.current) {
                    reportError(error, `${I18N}.create_failed`, actingUserId);
                }
                return false;
            } finally {
                if (mountedRef.current) {
                    setSaving(false);
                }
            }
        },
        [applyState, cancelPendingSave, reportError]
    );

    const deleteTheme = useCallback(async () => {
        const themeId = selectedThemeIdRef.current;
        if (!themeId) {
            return false;
        }
        cancelPendingSave();
        const actingUserId = resolveActingUserId();
        setSaving(true);
        try {
            await deleteProfileTheme(themeId);
            if (!mountedRef.current) {
                return true;
            }
            const remaining = themesRef.current.filter(
                (entry) => entry.id !== themeId
            );
            const fallback = remaining.length
                ? remaining[remaining.length - 1]
                : null;
            applyState(
                remaining,
                fallback?.id ?? '',
                profileThemeDraftFromTheme(fallback)
            );
            return true;
        } catch (error) {
            if (mountedRef.current) {
                reportError(error, `${I18N}.delete_failed`, actingUserId);
            }
            return false;
        } finally {
            if (mountedRef.current) {
                setSaving(false);
            }
        }
    }, [applyState, cancelPendingSave, reportError]);

    return {
        themes,
        selectedThemeId,
        draft,
        loading,
        saving,
        selectTheme,
        updateDraft,
        createTheme,
        deleteTheme,
        reload: () => {
            void load();
        }
    };
}
