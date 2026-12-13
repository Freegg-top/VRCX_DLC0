import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import { BottomSheet } from '../feed/BottomSheet';
import { SettingsChipGroup } from '../settings/SettingsPrimitives';
import {
    MOBILE_AVATAR_TAG_BADGE_CLASS_NAME,
    resolveMobileAvatarTagBadgeStyle
} from './avatarRecord';
import {
    MOBILE_MY_AVATARS_PLATFORM_OPTIONS,
    MOBILE_MY_AVATARS_RELEASE_STATUS_OPTIONS,
    type MobileMyAvatarsPlatformFilter,
    type MobileMyAvatarsReleaseStatusFilter
} from './myAvatarsModel';

/**
 * 我的模型筛选面板（桌面筛选气泡的手机版）。
 *
 * 口径逐条照桌面 `MyAvatarFilterPopover`：可见性（全部 / 公开 / 私密）、平台
 * （全部 / PC / Android / iOS）、本地标签多选（命中任意一个即保留），
 * 生效的筛选数 > 0 时给「清除筛选」。
 */
export function MyAvatarsFilterSheet({
    open,
    allTags,
    releaseStatusFilter,
    platformFilter,
    tagFilters,
    activeFilterCount,
    onReleaseStatusChange,
    onPlatformChange,
    onToggleTag,
    onClearFilters,
    onClose
}: {
    open: boolean;
    allTags: readonly string[];
    releaseStatusFilter: MobileMyAvatarsReleaseStatusFilter;
    platformFilter: MobileMyAvatarsPlatformFilter;
    tagFilters: Set<string>;
    activeFilterCount: number;
    onReleaseStatusChange: (value: MobileMyAvatarsReleaseStatusFilter) => void;
    onPlatformChange: (value: MobileMyAvatarsPlatformFilter) => void;
    onToggleTag: (tag: string) => void;
    onClearFilters: () => void;
    onClose: () => void;
}) {
    const { t } = useTranslation('mobile');

    const visibilityLabel = (option: MobileMyAvatarsReleaseStatusFilter) =>
        option === 'all'
            ? t('avatars.filter_all')
            : option === 'public'
              ? t('avatars.visibility_public')
              : t('avatars.visibility_private');
    const platformLabel = (option: MobileMyAvatarsPlatformFilter) =>
        option === 'all'
            ? t('avatars.filter_all')
            : option === 'pc'
              ? 'PC'
              : option === 'android'
                ? 'Android'
                : 'iOS';

    return (
        <BottomSheet
            open={open}
            title={t('avatars.filter_title')}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-4 px-2 pb-2">
                <section className="flex flex-col gap-2">
                    <h3 className="text-muted-foreground px-1 text-xs font-medium">
                        {t('avatars.filter_visibility')}
                    </h3>
                    <SettingsChipGroup
                        options={MOBILE_MY_AVATARS_RELEASE_STATUS_OPTIONS.map(
                            (option) => ({
                                value: option,
                                label: visibilityLabel(option)
                            })
                        )}
                        value={releaseStatusFilter}
                        onChange={(value) =>
                            onReleaseStatusChange(
                                value as MobileMyAvatarsReleaseStatusFilter
                            )
                        }
                    />
                </section>

                <section className="flex flex-col gap-2">
                    <h3 className="text-muted-foreground px-1 text-xs font-medium">
                        {t('avatars.filter_platform')}
                    </h3>
                    <SettingsChipGroup
                        options={MOBILE_MY_AVATARS_PLATFORM_OPTIONS.map(
                            (option) => ({
                                value: option,
                                label: platformLabel(option)
                            })
                        )}
                        value={platformFilter}
                        onChange={(value) =>
                            onPlatformChange(
                                value as MobileMyAvatarsPlatformFilter
                            )
                        }
                    />
                </section>

                {allTags.length ? (
                    <section className="flex flex-col gap-2">
                        <h3 className="text-muted-foreground px-1 text-xs font-medium">
                            {t('avatars.filter_tags')}
                        </h3>
                        <div className="flex flex-wrap gap-2">
                            {allTags.map((tag) => {
                                const selected = tagFilters.has(tag);
                                return (
                                    <button
                                        key={tag}
                                        type="button"
                                        aria-pressed={selected}
                                        onClick={() => onToggleTag(tag)}
                                        className={cn(
                                            'min-h-11 max-w-full rounded-full border px-3',
                                            selected
                                                ? 'border-primary'
                                                : 'border-border'
                                        )}
                                    >
                                        <span
                                            className={cn(
                                                MOBILE_AVATAR_TAG_BADGE_CLASS_NAME,
                                                'block max-w-40 truncate'
                                            )}
                                            style={resolveMobileAvatarTagBadgeStyle(
                                                { tag }
                                            )}
                                        >
                                            {tag}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </section>
                ) : null}

                {activeFilterCount ? (
                    <button
                        type="button"
                        onClick={onClearFilters}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('avatars.action_clear_filters')}
                    </button>
                ) : null}
            </div>
        </BottomSheet>
    );
}
