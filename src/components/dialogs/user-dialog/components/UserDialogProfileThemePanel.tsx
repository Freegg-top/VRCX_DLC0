import { PaletteIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
    AccountBoundActionTooltip,
    useAccountBoundActionLock
} from '@/components/accounts/accountBoundActionLock';
import { EmptyState, LoadingState } from '@/components/layout/PageScaffold';
import { useModalStore } from '@/state/modalStore';
import { Button } from '@/ui/shadcn/button';
import {
    Field,
    FieldDescription,
    FieldGroup,
    FieldLabel,
    FieldLegend,
    FieldSet
} from '@/ui/shadcn/field';
import { Input } from '@/ui/shadcn/input';
import {
    NumberField,
    NumberFieldDecrement,
    NumberFieldGroup,
    NumberFieldIncrement,
    NumberFieldInput
} from '@/ui/shadcn/number-field';
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/ui/shadcn/select';
import { Separator } from '@/ui/shadcn/separator';
import { Switch } from '@/ui/shadcn/switch';

import {
    normalizeProfileBackgroundOpacity,
    PROFILE_BACKGROUND_OPACITY_MAX,
    PROFILE_BACKGROUND_OPACITY_MIN,
    PROFILE_BACKGROUND_OPACITY_STEP
} from '../profileThemeDisplay';
import {
    PROFILE_THEME_NAME_MAX_LENGTH,
    profileThemeColorInputValue,
    type ProfileThemeColorField
} from '../profileThemeModel';
import { useProfileThemeDisplayPreferences } from '../useProfileThemeDisplayPreferences';
import { useUserDialogProfileThemes } from '../useUserDialogProfileThemes';

const I18N = 'dialog.profile_theme';

/** 旧版 `pattern: /^.{1,12}$/`（新建主题弹窗的名称校验）。 */
const PROFILE_THEME_NAME_PATTERN = /^.{1,12}$/;

const COLOR_FIELDS: readonly {
    field: ProfileThemeColorField;
    labelKey: string;
    fallback: string;
}[] = [
    {
        field: 'buttonColor',
        labelKey: `${I18N}.button_color`,
        fallback: 'Button'
    },
    { field: 'iconColor', labelKey: `${I18N}.icon_color`, fallback: 'Icon' },
    {
        field: 'subtextColor',
        labelKey: `${I18N}.subtext_color`,
        fallback: 'Subtext'
    }
];

function ThemeColorSwatches({
    buttonColor,
    iconColor,
    subtextColor
}: {
    buttonColor: string;
    iconColor: string;
    subtextColor: string;
}) {
    return (
        <span className="inline-flex shrink-0 items-center gap-1">
            {[buttonColor, iconColor, subtextColor].map((color, index) => (
                <span
                    key={index}
                    className="border-border size-3 rounded-sm border"
                    style={{
                        backgroundColor: profileThemeColorInputValue(color)
                    }}
                />
            ))}
        </span>
    );
}

/**
 * 编辑资料面板的「主题」页（旧版 `EditProfileDialog.vue` 的主题段）。
 *
 * 列表 / 新建 / 编辑（改名 + 三个颜色，防抖写回）/ 删除 / 当前主题高亮 /
 * 名称与颜色校验 / 展示开关与背景透明度，全部保留。
 * 写操作是账号维度：聚合态禁用并提示「聚焦账号后可用」。
 */
export function UserDialogProfileThemePanel() {
    const { t } = useTranslation();
    const prompt = useModalStore((state) => state.prompt);
    const { locked: accountActionsLocked, lockHint } =
        useAccountBoundActionLock();
    const controller = useUserDialogProfileThemes();
    const {
        displayThemes,
        setDisplayThemes,
        backgroundOpacity,
        setBackgroundOpacity
    } = useProfileThemeDisplayPreferences();

    const busy = controller.loading || controller.saving;
    const writesDisabled = busy || accountActionsLocked;
    const selectedTheme =
        controller.themes.find(
            (theme) => theme.id === controller.selectedThemeId
        ) ?? null;
    const nameLength = controller.draft.name.length;

    async function handleCreateTheme() {
        const result = await prompt({
            title: t(`${I18N}.header`, { defaultValue: 'Profile theme' }),
            description: t(`${I18N}.create_description`, {
                defaultValue: 'Enter a theme name (1-12 characters).'
            }),
            confirmText: t(`${I18N}.create_confirm`, {
                defaultValue: 'Create'
            }),
            cancelText: t('common.actions.cancel'),
            pattern: PROFILE_THEME_NAME_PATTERN,
            errorMessage: t(`${I18N}.name_invalid`, {
                defaultValue: 'Theme name must be between 1 and 12 characters.'
            })
        });
        if (!result.ok) {
            return;
        }
        await controller.createTheme(String(result.value ?? ''));
    }

    if (controller.loading) {
        return <LoadingState className="min-h-48" />;
    }

    return (
        <div className="flex flex-col gap-4">
            {accountActionsLocked ? (
                <p
                    data-account-bound-actions-hint=""
                    className="text-muted-foreground text-xs"
                >
                    {lockHint}
                </p>
            ) : null}

            <Field>
                <FieldLabel htmlFor="profile-theme-select">
                    {t(`${I18N}.header`, { defaultValue: 'Profile theme' })}
                </FieldLabel>
                <div className="flex flex-wrap items-center gap-2">
                    <Select
                        value={controller.selectedThemeId}
                        onValueChange={(value) => {
                            controller.selectTheme(String(value ?? ''));
                        }}
                    >
                        <SelectTrigger
                            id="profile-theme-select"
                            size="sm"
                            className="w-48"
                            disabled={busy}
                        >
                            <SelectValue
                                placeholder={t(`${I18N}.name_placeholder`, {
                                    defaultValue: 'Theme name'
                                })}
                            >
                                {selectedTheme ? (
                                    <span className="flex min-w-0 items-center gap-2">
                                        <ThemeColorSwatches
                                            buttonColor={
                                                selectedTheme.buttonColor
                                            }
                                            iconColor={selectedTheme.iconColor}
                                            subtextColor={
                                                selectedTheme.subtextColor
                                            }
                                        />
                                        <span className="truncate">
                                            {selectedTheme.name}
                                        </span>
                                    </span>
                                ) : null}
                            </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                            <SelectGroup>
                                {controller.themes.map((theme) => (
                                    <SelectItem key={theme.id} value={theme.id}>
                                        <span className="flex min-w-0 items-center gap-2">
                                            <ThemeColorSwatches
                                                buttonColor={theme.buttonColor}
                                                iconColor={theme.iconColor}
                                                subtextColor={
                                                    theme.subtextColor
                                                }
                                            />
                                            <span className="truncate">
                                                {theme.name}
                                            </span>
                                        </span>
                                    </SelectItem>
                                ))}
                            </SelectGroup>
                        </SelectContent>
                    </Select>

                    <AccountBoundActionTooltip locked={accountActionsLocked}>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={writesDisabled}
                            title={lockHint || undefined}
                            onClick={() => {
                                void handleCreateTheme();
                            }}
                        >
                            <PlusIcon data-icon="inline-start" />
                            {t(`${I18N}.create`, {
                                defaultValue: 'Create theme'
                            })}
                        </Button>
                    </AccountBoundActionTooltip>

                    <AccountBoundActionTooltip locked={accountActionsLocked}>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={
                                writesDisabled || !controller.selectedThemeId
                            }
                            title={lockHint || undefined}
                            onClick={() => {
                                void controller.deleteTheme();
                            }}
                        >
                            <Trash2Icon data-icon="inline-start" />
                            {t(`${I18N}.delete`, {
                                defaultValue: 'Delete theme'
                            })}
                        </Button>
                    </AccountBoundActionTooltip>
                </div>
                {!controller.themes.length ? (
                    <EmptyState
                        icon={PaletteIcon}
                        className="min-h-32"
                        title={t(`${I18N}.empty_title`, {
                            defaultValue: 'No themes yet'
                        })}
                        description={t(`${I18N}.empty_description`, {
                            defaultValue:
                                'Create a theme to customize your profile.'
                        })}
                    />
                ) : null}
            </Field>

            <Field data-invalid={nameLength === 0}>
                <div className="flex items-center justify-between gap-2">
                    <FieldLabel htmlFor="profile-theme-name">
                        {t(`${I18N}.name`, { defaultValue: 'Theme name' })}
                    </FieldLabel>
                    <span className="text-muted-foreground text-xs tabular-nums">
                        {nameLength}/{PROFILE_THEME_NAME_MAX_LENGTH}
                    </span>
                </div>
                <Input
                    id="profile-theme-name"
                    value={controller.draft.name}
                    maxLength={PROFILE_THEME_NAME_MAX_LENGTH}
                    placeholder={t(`${I18N}.name_placeholder`, {
                        defaultValue: 'Theme name'
                    })}
                    disabled={writesDisabled || !controller.selectedThemeId}
                    onChange={(event) => {
                        controller.updateDraft({
                            name: event.target.value.slice(
                                0,
                                PROFILE_THEME_NAME_MAX_LENGTH
                            )
                        });
                    }}
                />
                {nameLength === 0 ? (
                    <FieldDescription>
                        {t(`${I18N}.name_invalid`, {
                            defaultValue:
                                'Theme name must be between 1 and 12 characters.'
                        })}
                    </FieldDescription>
                ) : null}
            </Field>

            <div className="flex flex-wrap gap-3">
                {COLOR_FIELDS.map(({ field, labelKey, fallback }) => (
                    <label
                        key={field}
                        className="flex shrink-0 items-center gap-1.5 text-xs font-medium"
                    >
                        <span className="text-muted-foreground">
                            {t(labelKey, { defaultValue: fallback })}
                        </span>
                        <Input
                            type="color"
                            aria-label={t(labelKey, {
                                defaultValue: fallback
                            })}
                            value={profileThemeColorInputValue(
                                controller.draft[field]
                            )}
                            disabled={
                                writesDisabled || !controller.selectedThemeId
                            }
                            className="size-8 shrink-0 cursor-pointer p-0.5"
                            onChange={(event) => {
                                controller.updateDraft({
                                    [field]: event.target.value
                                });
                            }}
                        />
                    </label>
                ))}
            </div>

            <Separator className="-my-1" />

            <FieldSet>
                <FieldLegend variant="label">
                    {t(`${I18N}.display.header`, { defaultValue: 'Display' })}
                </FieldLegend>
                <FieldGroup className="gap-3">
                    <Field orientation="horizontal">
                        <Switch
                            id="profile-theme-display"
                            checked={displayThemes}
                            onCheckedChange={(checked) =>
                                setDisplayThemes(checked === true)
                            }
                        />
                        <FieldLabel htmlFor="profile-theme-display">
                            {t(`${I18N}.display.themes`, {
                                defaultValue: 'Show VRC+ profile themes'
                            })}
                        </FieldLabel>
                    </Field>
                    <Field>
                        <FieldLabel htmlFor="profile-background-opacity">
                            {t(`${I18N}.display.background_opacity`, {
                                defaultValue: 'Profile background opacity'
                            })}
                        </FieldLabel>
                        <NumberField
                            id="profile-background-opacity"
                            min={PROFILE_BACKGROUND_OPACITY_MIN}
                            max={PROFILE_BACKGROUND_OPACITY_MAX}
                            step={PROFILE_BACKGROUND_OPACITY_STEP}
                            format={{ maximumFractionDigits: 2 }}
                            value={normalizeProfileBackgroundOpacity(
                                backgroundOpacity
                            )}
                            className="w-32"
                            onValueChange={(value) => {
                                if (value === null) {
                                    return;
                                }
                                setBackgroundOpacity(
                                    normalizeProfileBackgroundOpacity(value)
                                );
                            }}
                        >
                            <NumberFieldGroup>
                                <NumberFieldDecrement />
                                <NumberFieldInput />
                                <NumberFieldIncrement />
                            </NumberFieldGroup>
                        </NumberField>
                        <FieldDescription>
                            {t(
                                `${I18N}.display.background_opacity_description`,
                                {
                                    defaultValue:
                                        '1 shows the profile background fully, 0 hides it behind the card.'
                                }
                            )}
                        </FieldDescription>
                    </Field>
                </FieldGroup>
            </FieldSet>
        </div>
    );
}
