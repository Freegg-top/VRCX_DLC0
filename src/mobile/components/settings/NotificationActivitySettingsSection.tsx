import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    commands,
    type ActivityCategory,
    type ActivityFilterProfile,
    type ActivityScope,
    type ActivityTypeDefinition
} from '../../bindings';
import { describeMobileCommandError } from '../../runtime/mobileHost';
import {
    activityCategoryDescriptionKey,
    activityCategoryLabelKey,
    activityScopeLabelKey,
    activityTypeLabelKey,
    groupActivityDefinitions,
    isActivityScopeLocked,
    MOBILE_ACTIVITY_SURFACE,
    needsFavoritesScopeNote,
    patchActivityScope,
    resolveActivityRule,
    selectableActivityScopes
} from './notificationActivityModel';
import {
    SettingsChipGroup,
    SettingsFailure,
    SettingsRow,
    SettingsSection,
    SettingsStatus
} from './SettingsPrimitives';

type LoadStatus = 'loading' | 'ready' | 'error';

/**
 * 设置页「通知活动」区块。
 *
 * 桌面是「类型 × 范围」矩阵；手机端按触屏改成「分类切换 + 类型列表 + 每项一个
 * 分段选择」。后端能力：
 *
 * - `app__overlay_activity_definitions_get`：有哪些活动类型、每种类型能选哪些范围；
 * - `app__notification_activity_filters_get` / `_set`：读写过滤配置（安卓系统通知
 *   走桌面分发器，所以读写 `desktop` 这一套）。
 *
 * 每次改动整份写回后端，失败时回滚到改动前的值并给「本地化文案 + 可展开详情」。
 */
export function NotificationActivitySettingsSection() {
    const { t } = useTranslation('mobile');
    const [status, setStatus] = useState<LoadStatus>('loading');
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
            setProfile(profiles.desktop);
            setStatus('ready');
        } catch (error) {
            setLoadError(describeMobileCommandError(error));
            setStatus('error');
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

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
                    surface: MOBILE_ACTIVITY_SURFACE,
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
        <SettingsSection
            title={t('settings.notifications_activity_title')}
            footer={t('settings.notifications_activity_note')}
        >
            <SettingsRow
                label={t('settings.notifications_activity_desc')}
                description={
                    activeCategory
                        ? t(activityCategoryDescriptionKey(activeCategory))
                        : undefined
                }
            >
                {status === 'loading' ? (
                    <SettingsStatus busy>
                        {t('settings.notifications_activity_loading')}
                    </SettingsStatus>
                ) : null}

                {status === 'error' ? (
                    <div className="flex flex-col gap-2">
                        <SettingsFailure
                            message={t(
                                'settings.notifications_activity_load_failed'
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
                                    onClick={() => setCategory(group.category)}
                                    className={cn(
                                        'min-h-11 shrink-0 rounded-full border px-4 text-sm',
                                        group.category === activeCategory
                                            ? 'border-primary bg-primary text-primary-foreground'
                                            : 'border-border text-foreground'
                                    )}
                                >
                                    {t(
                                        activityCategoryLabelKey(group.category)
                                    )}
                                </button>
                            ))}
                        </div>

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
                                            {savingType === definition.key ? (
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
                                    'settings.notifications_activity_save_failed'
                                )}
                                detail={saveError}
                            />
                        ) : null}
                    </>
                ) : null}
            </SettingsRow>
        </SettingsSection>
    );
}
