import { ImageIcon, ImagePlusIcon, TriangleAlertIcon } from 'lucide-react';
import {
    useEffect,
    useId,
    useRef,
    useState,
    type CSSProperties,
    type KeyboardEvent
} from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import type {
    AppIconMode,
    AppIconState,
    AppIconWarning
} from '@/platform/tauri/bindings';
import { toast } from '@/services/toastService';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import defaultIconUrl from '../../../../images/brand/VRCX_DLC0.png?url';
import lightIconUrl from '../../../../images/brand/VRCX_DLC0_light.png?url';
import transparentIconUrl from '../../../../images/brand/VRCX_DLC0_transparent.png?url';
import {
    getAppIconState,
    pickCustomAppIcon,
    setAppIconMode
} from '../app-icon/appIconService';
import { Field } from './SettingsField';

const MODE_LABEL_KEY = 'view.settings.general.application.app_icon_mode_label';
const MODE_LABEL_KEYS: Record<AppIconMode, string> = {
    default: 'view.settings.general.application.app_icon_mode_default',
    light: 'view.settings.general.application.app_icon_mode_light',
    transparent: 'view.settings.general.application.app_icon_mode_transparent',
    custom: 'view.settings.general.application.app_icon_mode_custom'
};
const CHOOSE_IMAGE_KEY =
    'view.settings.general.application.app_icon_choose_image';
const NO_CUSTOM_IMAGE_KEY =
    'view.settings.general.application.app_icon_no_custom_image';
// 每种 warning 单独一句：哪一部分没更新成功就只说哪一部分。
const WARNING_KEYS: Record<AppIconWarning, string> = {
    'shortcut-update-failed':
        'view.settings.general.application.app_icon_shortcut_warning',
    'window-icon-failed':
        'view.settings.general.application.app_icon_window_warning',
    'tray-icon-failed':
        'view.settings.general.application.app_icon_tray_warning'
};
const INVALID_IMAGE_KEY =
    'view.settings.general.application.app_icon_invalid_image';
const APPLY_FAILED_KEY =
    'view.settings.general.application.app_icon_apply_failed';
const APPLYING_KEY = 'view.settings.general.application.app_icon_applying';
const LOAD_FAILED_KEY = 'view.settings.toast.failed_to_load_settings';

// 顺序：现在的默认图标 → 最早那套浅色图标 → 透明图标 → 自定义。
const MODES: readonly AppIconMode[] = [
    'default',
    'light',
    'transparent',
    'custom'
];
const PRESET_ICON_URLS: Record<'default' | 'light' | 'transparent', string> = {
    default: defaultIconUrl,
    light: lightIconUrl,
    transparent: transparentIconUrl
};
const RADIO_NAVIGATION_KEYS = [
    'ArrowRight',
    'ArrowDown',
    'ArrowLeft',
    'ArrowUp',
    'Home',
    'End'
];

// 预览底：轻微棋盘格，半透明图标在浅色 / 深色主题下都能看出透明效果。
const PREVIEW_CHECKER =
    'color-mix(in oklch, var(--muted-foreground) 14%, transparent)';
const PREVIEW_BACKGROUND: CSSProperties = {
    backgroundImage: [
        `linear-gradient(45deg, ${PREVIEW_CHECKER} 25%, transparent 25%, transparent 75%, ${PREVIEW_CHECKER} 75%)`,
        `linear-gradient(45deg, ${PREVIEW_CHECKER} 25%, transparent 25%, transparent 75%, ${PREVIEW_CHECKER} 75%)`
    ].join(', '),
    backgroundSize: '12px 12px',
    backgroundPosition: '0 0, 6px 6px'
};

function getFileName(path: string) {
    const segments = path.split(/[\\/]/);
    return segments[segments.length - 1] || path;
}

/**
 * 应用图标卡片内容：默认 / 浅色 / 透明 / 自定义四个单选项。
 *
 * 状态完全以后端返回的 `AppIconState` 为准：进页面读一次，之后每次应用都用
 * 返回值覆盖，不做乐观更新。后端错误信息是英文且面向排查，统一换成中文提示。
 */
export function AppIconSetting() {
    const { t } = useTranslation();
    const labelId = useId();
    const [state, setState] = useState<AppIconState | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadFailed, setLoadFailed] = useState(false);
    const [pending, setPending] = useState(false);
    const radioRefs = useRef<
        Partial<Record<AppIconMode, HTMLButtonElement | null>>
    >({});

    useEffect(() => {
        let active = true;

        async function load() {
            try {
                const next = await getAppIconState();
                if (active) {
                    setState(next);
                    setLoadFailed(false);
                }
            } catch {
                if (active) {
                    setLoadFailed(true);
                }
            } finally {
                if (active) {
                    setLoading(false);
                }
            }
        }

        void load();
        return () => {
            active = false;
        };
    }, []);

    const busy = pending || loading;
    // 还没读到状态（加载中或读取失败）时不可交互，避免在未知状态下写后端。
    const interactive = !busy && state !== null;
    const hasCustomIcon = Boolean(
        state?.customSourcePath || state?.customPreviewDataUrl
    );
    const customFileName = state?.customSourcePath
        ? getFileName(state.customSourcePath)
        : null;
    // 后端若返回契约之外的 warning 值，这里查不到键就不显示提示，而不是显示错的文案。
    const warningKey = state?.warning ? WARNING_KEYS[state.warning] : null;

    function isModeDisabled(mode: AppIconMode) {
        if (!interactive) {
            return true;
        }
        // 还没有自定义图标时不能直接切到自定义模式，只能先选图。
        return mode === 'custom' && !hasCustomIcon && state?.mode !== 'custom';
    }

    /** `failureKey` 区分失败提示：选图失败说图片不能用，切换模式失败说应用失败。 */
    async function apply(
        request: () => Promise<AppIconState>,
        failureKey = INVALID_IMAGE_KEY
    ) {
        setPending(true);
        try {
            setState(await request());
        } catch {
            toast.add({ type: 'error', title: t(failureKey) });
        } finally {
            setPending(false);
        }
    }

    function selectMode(mode: AppIconMode) {
        if (isModeDisabled(mode)) {
            return;
        }
        void apply(() => setAppIconMode(mode), APPLY_FAILED_KEY);
    }

    function chooseImage() {
        if (!interactive) {
            return;
        }
        void apply(() => pickCustomAppIcon());
    }

    async function reload() {
        setLoading(true);
        setLoadFailed(false);
        try {
            setState(await getAppIconState());
        } catch {
            setLoadFailed(true);
        } finally {
            setLoading(false);
        }
    }

    function findNextMode(key: string, index: number): AppIconMode | null {
        if (key === 'Home' || key === 'End') {
            const order = key === 'Home' ? MODES : [...MODES].reverse();
            return order.find((mode) => !isModeDisabled(mode)) ?? null;
        }
        const step = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
        for (let offset = 1; offset < MODES.length; offset += 1) {
            const nextIndex =
                step > 0
                    ? (index + offset) % MODES.length
                    : (index - offset + MODES.length) % MODES.length;
            const mode = MODES[nextIndex];
            if (!isModeDisabled(mode)) {
                return mode;
            }
        }
        return null;
    }

    function handleKeyDown(
        event: KeyboardEvent<HTMLButtonElement>,
        index: number
    ) {
        if (!RADIO_NAVIGATION_KEYS.includes(event.key)) {
            return;
        }
        event.preventDefault();
        const next = findNextMode(event.key, index);
        if (!next) {
            return;
        }
        radioRefs.current[next]?.focus();
        selectMode(next);
    }

    function renderPreview(mode: AppIconMode) {
        if (mode === 'custom') {
            return state?.customPreviewDataUrl ? (
                <img
                    src={state.customPreviewDataUrl}
                    alt=""
                    className="size-12 object-contain"
                />
            ) : (
                <ImageIcon
                    aria-hidden="true"
                    className="text-muted-foreground size-6"
                />
            );
        }
        return (
            <img
                src={PRESET_ICON_URLS[mode as keyof typeof PRESET_ICON_URLS]}
                alt=""
                className="size-12 object-contain"
            />
        );
    }

    return (
        <>
            <Field
                settingId="system.app-icon.mode"
                label={<span id={labelId}>{t(MODE_LABEL_KEY)}</span>}
                className="border-b-0 lg:grid-cols-[minmax(0,1fr)_auto]"
                controlClassName="max-w-full"
            >
                <div
                    role="radiogroup"
                    aria-labelledby={labelId}
                    aria-busy={pending || undefined}
                    className="flex flex-wrap items-start gap-2"
                >
                    {MODES.map((mode, index) => {
                        const checked = state?.mode === mode;
                        const disabled = isModeDisabled(mode);
                        return (
                            <div
                                key={mode}
                                className="flex min-w-32 flex-col items-start gap-1.5"
                            >
                                <button
                                    type="button"
                                    role="radio"
                                    aria-checked={checked}
                                    // 请求进行中只标 aria-disabled 而不是原生 disabled：
                                    // 键盘用户按方向键切到这一项后焦点要留住。
                                    aria-disabled={disabled || undefined}
                                    tabIndex={checked ? 0 : -1}
                                    ref={(node) => {
                                        radioRefs.current[mode] = node;
                                    }}
                                    onClick={() => selectMode(mode)}
                                    onKeyDown={(event) =>
                                        handleKeyDown(event, index)
                                    }
                                    className={cn(
                                        'border-stroke-subtle bg-background flex w-32 flex-col items-center gap-1.5 rounded-lg border p-2 text-sm transition-colors outline-none',
                                        'hover:bg-muted/50 focus-visible:ring-ring focus-visible:ring-2',
                                        'aria-disabled:hover:bg-background aria-disabled:cursor-not-allowed aria-disabled:opacity-60',
                                        checked &&
                                            'border-primary ring-primary/40 ring-2'
                                    )}
                                >
                                    <span
                                        className="border-stroke-subtle bg-muted/40 flex size-16 items-center justify-center overflow-hidden rounded-md border"
                                        style={PREVIEW_BACKGROUND}
                                    >
                                        {renderPreview(mode)}
                                    </span>
                                    <span className="font-medium">
                                        {t(MODE_LABEL_KEYS[mode])}
                                    </span>
                                </button>
                                {mode === 'custom' ? (
                                    <>
                                        <span
                                            className="text-muted-foreground w-32 truncate text-xs"
                                            title={
                                                state?.customSourcePath ??
                                                undefined
                                            }
                                        >
                                            {customFileName ??
                                                t(NO_CUSTOM_IMAGE_KEY)}
                                        </span>
                                        <Button
                                            type="button"
                                            variant="outline"
                                            size="sm"
                                            disabled={!interactive}
                                            onClick={chooseImage}
                                        >
                                            <ImagePlusIcon data-icon="inline-start" />
                                            {t(CHOOSE_IMAGE_KEY)}
                                        </Button>
                                    </>
                                ) : null}
                            </div>
                        );
                    })}
                </div>
            </Field>
            {loading ? (
                <p
                    role="status"
                    className="text-muted-foreground flex items-center gap-2 text-sm"
                >
                    <Spinner aria-hidden="true" className="size-4" />
                    {t('common.loading')}
                </p>
            ) : null}
            {pending ? (
                <p
                    role="status"
                    className="text-muted-foreground flex items-center gap-2 text-sm"
                >
                    <Spinner aria-hidden="true" className="size-4" />
                    {t(APPLYING_KEY)}
                </p>
            ) : null}
            {loadFailed && !loading ? (
                <p
                    role="status"
                    className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm"
                >
                    {t(LOAD_FAILED_KEY)}
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void reload()}
                    >
                        {t('common.action.retry')}
                    </Button>
                </p>
            ) : null}
            {warningKey ? (
                <p
                    role="status"
                    className="text-muted-foreground flex items-start gap-2 text-sm"
                >
                    <TriangleAlertIcon
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0"
                    />
                    <span>{t(warningKey)}</span>
                </p>
            ) : null}
        </>
    );
}
