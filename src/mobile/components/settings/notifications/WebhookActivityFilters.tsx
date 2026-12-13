import { ChevronDownIcon } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    commands,
    type ActivityCategory,
    type ActivityFilterProfile,
    type ActivityScope,
    type ActivityTypeDefinition,
    type NotificationActivityFilterSurface
} from '../../../bindings';
import { describeMobileCommandError } from '../../../runtime/mobileHost';
import {
    activityCategoryDescriptionKey,
    activityCategoryLabelKey,
    activityScopeLabelKey,
    activityTypeLabelKey,
    groupActivityDefinitions,
    isActivityScopeLocked,
    needsFavoritesScopeNote,
    patchActivityScope,
    resolveActivityRule,
    selectableActivityScopes
} from '../notificationActivityModel';
import {
    SettingsChipGroup,
    SettingsFailure,
    SettingsStatus
} from '../SettingsPrimitives';

/** Webhook 自己的过滤配置出口（与桌面「通知过滤」对话框同一份）。 */
const WEBHOOK_ACTIVITY_SURFACE: NotificationActivityFilterSurface = 'webhook';

type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Webhook 的「通知过滤」（桌面是矩阵对话框）。
 *
 * 手机端按触屏改成「分类切换 + 类型列表 + 每项一个分段选择」，读写的是
 * `webhook` 这一套过滤配置（`app__notification_activity_filters_get/_set`），
 * 与桌面完全同一份：
 * - 展开时才读（设置页平时不多发命令）；
 * - 每次改动整份写回后端，失败时回滚到改动前的值并给失败提示；
 * - 「仅选中的分组」需要桌面侧的分组键，手机端不给假开关（已保存成该范围时显示为锁定项）。
 */
export function WebhookActivityFilters() {
    const { t } = useTranslation('mobile');
    const [open, setOpen] = useState(false);
    const [status, setStatus] = useState<LoadStatus>('idle');
    const [loadError, setLoadError] = useState<string | null>(null);
    const [definitions, setDefinitions] = useState<ActivityTypeDefinition[]>(
        []
    );
    const [profile, setProfile] = useState<ActivityFilterProfile | null>(null);
    const [category, setCategory] = useState<ActivityCategory | null>(null);
    const [savingType, setSavingType] = useState<string | null>(null);
    const [saveError, setSaveError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setStatus('loading');
        setLoadError(null);
        try {
            const [nextDefinitions, profiles] = await Promise.all([
                commands.appOverlayActivityDefinitionsGet(),
                commands.appNotificationActivityFiltersGet()
            ]);
            setDefinitions(nextDefinitions ?? []);
            setProfile(profiles.webhook);
            setStatus('ready');
        } catch (error) {
            setLoadError(describeMobileCommandError(error));
            setStatus('error');
        }
    }, []);

    const toggle = () => {
        setOpen((current) => {
            const next = !current;
            if (next && status === 'idle') {
                void load();
            }
            return next;
        });
    };

    const groups = useMemo(
        () => groupActivityDefinitions(definitions),
        [definitions]
    );
    const activeCategory = category ?? groups[0]?.category ?? null;
    const activeDefinitions =
        groups.find((group) => group.category === activeCategory)
            ?.definitions ?? [];

    const handleScopeChange = useCallback(
        async (definition: ActivityTypeDefinition, scope: ActivityScope) => {
            if (!profile || savingType) {
                return;
            }
            const previous = profile;
            const next = patchActivityScope(profile, definition, scope);
            setProfile(next);
            setSavingType(definition.key);
            setSaveError(null);
            try {
                const saved = await commands.appNotificationActivityFiltersSet({
                    surface: WEBHOOK_ACTIVITY_SURFACE,
                    filters: next
                });
                setProfile(saved);
            } catch (error) {
                // 回到后端真相：不让界面停在「看起来改成功了」。
                setProfile(previous);
                setSaveError(describeMobileCommandError(error));
            } finally {
                setSavingType(null);
            }
        },
        [profile, savingType]
    );

    return (
        <div className="border-border flex flex-col gap-2 border-b px-4 py-3 last:border-b-0">
            <button
                type="button"
                aria-expanded={open}
                onClick={toggle}
                className="mobile-pressable flex min-h-11 w-full items-center justify-between gap-3 text-left"
            >
                <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-base">
                        {t(
                            'settings.notifications_extra_webhook_filters_title'
                        )}
                    </span>
                    <span className="text-muted-foreground text-xs leading-relaxed">
                        {t('settings.notifications_extra_webhook_filters_desc')}
                    </span>
                </span>
                <span className="text-muted-foreground flex shrink-0 items-center gap-1 text-sm">
                    {status === 'loading' ? (
                        <Spinner className="size-3.5" />
                    ) : null}
                    {t(
                        open
                            ? 'settings.notifications_extra_webhook_filters_collapse'
                            : 'settings.notifications_extra_webhook_filters_expand'
                    )}
                    <ChevronDownIcon
                        className={cn(
                            'size-4 transition-transform',
                            open && 'rotate-180'
                        )}
                    />
                </span>
            </button>

            {open ? (
                <div className="flex flex-col gap-2">
                    {status === 'loading' ? (
                        <SettingsStatus busy>
                            {t(
                                'settings.notifications_extra_webhook_filters_loading'
                            )}
                        </SettingsStatus>
                    ) : null}

                    {status === 'error' ? (
                        <div className="flex flex-col gap-2">
                            <SettingsFailure
                                message={t(
                                    'settings.notifications_extra_webhook_filters_load_failed'
                                )}
                                detail={loadError}
                            />
                            <button
                                type="button"
                                onClick={() => void load()}
                                className="border-border min-h-11 self-start rounded-full border px-5 text-sm"
                            >
                                {t('settings.retry')}
                            </button>
                        </div>
                    ) : null}

                    {status === 'ready' ? (
                        <>
                            <div className="flex [scrollbar-width:none] gap-2 overflow-x-auto pb-1 [&::-webkit-scrollbar]:hidden">
                                {groups.map((group) => (
                                    <button
                                        key={group.category}
                                        type="button"
                                        aria-pressed={
                                            group.category === activeCategory
                                        }
                                        onClick={() =>
                                            setCategory(group.category)
                                        }
                                        className={cn(
                                            'min-h-11 shrink-0 rounded-full border px-4 text-sm',
                                            group.category === activeCategory
                                                ? 'border-primary bg-primary text-primary-foreground'
                                                : 'border-border text-foreground'
                                        )}
                                    >
                                        {t(
                                            activityCategoryLabelKey(
                                                group.category
                                            )
                                        )}
                                    </button>
                                ))}
                            </div>

                            {activeCategory ? (
                                <p className="text-muted-foreground text-xs leading-relaxed">
                                    {t(
                                        activityCategoryDescriptionKey(
                                            activeCategory
                                        )
                                    )}
                                </p>
                            ) : null}

                            <div className="flex flex-col">
                                {activeDefinitions.map((definition) => {
                                    const rule = resolveActivityRule(
                                        profile,
                                        definition
                                    );
                                    const locked = isActivityScopeLocked(
                                        profile,
                                        definition
                                    );
                                    const scopes =
                                        selectableActivityScopes(definition);
                                    return (
                                        <div
                                            key={definition.key}
                                            className="border-border flex flex-col gap-2 border-b py-3 last:border-b-0"
                                        >
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="text-sm">
                                                    {t(
                                                        activityTypeLabelKey(
                                                            definition.key
                                                        )
                                                    )}
                                                </span>
                                                {savingType ===
                                                definition.key ? (
                                                    <Spinner className="text-muted-foreground size-3.5" />
                                                ) : null}
                                            </div>
                                            <SettingsChipGroup
                                                options={[
                                                    ...(locked
                                                        ? [
                                                              {
                                                                  value: 'selectedFavorites',
                                                                  label: t(
                                                                      activityScopeLabelKey(
                                                                          'selectedFavorites'
                                                                      )
                                                                  )
                                                              }
                                                          ]
                                                        : []),
                                                    ...scopes.map((scope) => ({
                                                        value: scope,
                                                        label: t(
                                                            activityScopeLabelKey(
                                                                scope
                                                            )
                                                        )
                                                    }))
                                                ]}
                                                value={rule.scope}
                                                disabled={savingType !== null}
                                                onChange={(value) => {
                                                    if (
                                                        value ===
                                                        'selectedFavorites'
                                                    ) {
                                                        return;
                                                    }
                                                    void handleScopeChange(
                                                        definition,
                                                        value as ActivityScope
                                                    );
                                                }}
                                            />
                                            {locked ? (
                                                <p className="text-muted-foreground text-xs leading-relaxed">
                                                    {t(
                                                        'settings.notifications_activity_scope_locked'
                                                    )}
                                                </p>
                                            ) : null}
                                            {needsFavoritesScopeNote(
                                                definition.key
                                            ) ? (
                                                <p className="text-muted-foreground text-xs leading-relaxed">
                                                    {t(
                                                        'settings.notifications_activity_favorites_note'
                                                    )}
                                                </p>
                                            ) : null}
                                        </div>
                                    );
                                })}
                            </div>

                            {saveError ? (
                                <SettingsFailure
                                    message={t(
                                        'settings.notifications_extra_webhook_filters_save_failed'
                                    )}
                                    detail={saveError}
                                />
                            ) : null}
                        </>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}
