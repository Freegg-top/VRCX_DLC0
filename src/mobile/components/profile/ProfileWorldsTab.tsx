import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import { formatDuration } from '../friends/friendFormatters';
import { formatProfileDate, type ProfileWorldRow } from './profileRows';
import {
    ProfileEntityRow,
    ProfileListCard,
    ProfileTabBody
} from './ProfileTabViews';
import type { ProfileTabState } from './useProfileTabData';

export type ProfileWorldsSection = 'visited' | 'favorites';

function visitedSubtitle(row: ProfileWorldRow, t: TFunction<'mobile'>): string {
    return [
        t('friends.worlds_visits', { count: row.visitCount }),
        formatDuration(row.totalTimeMs, t)
    ]
        .filter(Boolean)
        .join(' · ');
}

/**
 * 「世界」页签：去过的世界（本机观察）+ 收藏的世界（远端）。
 *
 * 桌面是两张独立页签；手机端合成一个页签 + 顶部分段开关，各自按需加载：
 * 只有切到的那一段才发命令（`app__friend_worlds` / 收藏分组 + `worlds/favorites`），
 * 所以分段状态由页面持有（页面要知道当前该加载哪一段）。
 */
export function ProfileWorldsTab({
    section,
    sections,
    onSectionChange,
    visited,
    favorites,
    onRetryVisited,
    onRetryFavorites,
    locale
}: {
    section: ProfileWorldsSection;
    /** 当前可用的分段（非好友没有本机观察数据，只有「收藏」）。 */
    sections: readonly ProfileWorldsSection[];
    onSectionChange: (section: ProfileWorldsSection) => void;
    visited: ProfileTabState<ProfileWorldRow[]>;
    favorites: ProfileTabState<ProfileWorldRow[]>;
    onRetryVisited: () => void;
    onRetryFavorites: () => void;
    locale: string;
}) {
    const { t } = useTranslation('mobile');

    if (!sections.length) {
        return (
            <div className="text-muted-foreground flex items-center justify-center px-6 py-10 text-center">
                <p className="text-sm">{t('friends.tab_empty_worlds')}</p>
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-3 px-4 py-3">
            {sections.length > 1 ? (
                <div className="flex gap-2">
                    {sections.map((entry) => (
                        <button
                            key={entry}
                            type="button"
                            aria-pressed={section === entry}
                            onClick={() => onSectionChange(entry)}
                            className={cn(
                                'min-h-11 flex-1 rounded-full border px-3 text-sm',
                                section === entry
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-border text-foreground'
                            )}
                        >
                            {t(
                                entry === 'visited'
                                    ? 'friends.worlds_visited'
                                    : 'friends.worlds_favorites'
                            )}
                        </button>
                    ))}
                </div>
            ) : null}

            {section === 'visited' ? (
                <ProfileTabBody
                    state={visited}
                    onRetry={onRetryVisited}
                    isEmpty={(rows) => rows.length === 0}
                    emptyKey="friends.tab_empty_worlds_visited"
                >
                    {(rows) => (
                        <ProfileListCard>
                            {rows.map((row) => (
                                <ProfileEntityRow
                                    key={row.worldId}
                                    imageUrl=""
                                    title={row.worldName}
                                    subtitle={visitedSubtitle(row, t)}
                                    meta={
                                        formatProfileDate(
                                            row.lastSeenAt,
                                            locale
                                        ) || undefined
                                    }
                                />
                            ))}
                        </ProfileListCard>
                    )}
                </ProfileTabBody>
            ) : (
                <ProfileTabBody
                    state={favorites}
                    onRetry={onRetryFavorites}
                    isEmpty={(rows) => rows.length === 0}
                    emptyKey="friends.tab_empty_worlds_favorites"
                >
                    {(rows) => (
                        <ProfileListCard>
                            {rows.map((row) => (
                                <ProfileEntityRow
                                    key={`${row.worldId}::${row.favoriteGroup}`}
                                    imageUrl={row.imageUrl}
                                    title={row.worldName}
                                    subtitle={row.favoriteGroup || undefined}
                                />
                            ))}
                        </ProfileListCard>
                    )}
                </ProfileTabBody>
            )}
        </div>
    );
}
