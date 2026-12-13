import { CheckIcon, SearchIcon, XIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { useFriendRosterStore } from '@/state/friendRosterStore';

import { MobileAvatar } from '../MobileAvatar';
import { VirtualRowList } from '../VirtualRowList';
import { BottomSheet } from './BottomSheet';

const EXCLUDE_HEADER_HEIGHT = 36;
const EXCLUDE_USER_ROW_HEIGHT = 56;

type ExcludeRow =
    | { kind: 'header'; key: string; label: string }
    | {
          kind: 'user';
          key: string;
          userId: string;
          label: string;
          iconUrl: string;
          excluded: boolean;
      };

function getRowHeight(row: ExcludeRow): number {
    return row.kind === 'header'
        ? EXCLUDE_HEADER_HEIGHT
        : EXCLUDE_USER_ROW_HEIGHT;
}

function getRowKey(row: ExcludeRow): string {
    return row.key;
}

/**
 * 「排除用户」面板。
 *
 * 名单与桌面设置页是同一份（`feedHiddenUsers` / `feedHiddenUsersHideAll`），
 * 这里只负责勾选交互：已排除的置顶一组，好友按名册顺序排在下面，
 * 好友名册动辄上千行，所以列表仍然走虚拟滚动。
 */
export function FeedExcludeSheet({
    open,
    excludedUserIds,
    hideAll,
    onClose,
    onToggleUser,
    onToggleHideAll
}: {
    open: boolean;
    excludedUserIds: readonly string[];
    hideAll: boolean;
    onClose: () => void;
    onToggleUser: (userId: string, excluded: boolean) => void;
    onToggleHideAll: (hideAll: boolean) => void;
}) {
    const { t } = useTranslation('mobile');
    const [query, setQuery] = useState('');
    const { onlineIds, activeIds, offlineIds, friendsById } =
        useFriendRosterStore(
            useShallow((state) => ({
                onlineIds: state.onlineIds,
                activeIds: state.activeIds,
                offlineIds: state.offlineIds,
                friendsById: state.friendsById
            }))
        );

    const rows = useMemo<ExcludeRow[]>(() => {
        if (!open) {
            return [];
        }
        const normalizedQuery = query.trim().toLowerCase();
        const excludedSet = new Set(excludedUserIds);
        const resolveName = (userId: string) =>
            String(friendsById[userId]?.displayName ?? '').trim() || userId;
        const matches = (userId: string) => {
            if (!normalizedQuery) {
                return true;
            }
            const friend = friendsById[userId];
            return (
                resolveName(userId).toLowerCase().includes(normalizedQuery) ||
                String(friend?.username ?? '')
                    .toLowerCase()
                    .includes(normalizedQuery) ||
                userId.toLowerCase().includes(normalizedQuery)
            );
        };
        const toUserRow = (userId: string): ExcludeRow => ({
            kind: 'user',
            key: `user:${userId}`,
            userId,
            label: resolveName(userId),
            iconUrl: String(friendsById[userId]?.iconUrl ?? ''),
            excluded: excludedSet.has(userId)
        });

        const next: ExcludeRow[] = [];
        const excludedRows = excludedUserIds.filter(matches).map(toUserRow);
        if (excludedRows.length) {
            next.push({
                kind: 'header',
                key: 'header:excluded',
                label: t('feed.exclude.excluded_group')
            });
            next.push(...excludedRows);
        }
        const friendIds = [...onlineIds, ...activeIds, ...offlineIds].filter(
            (userId) => !excludedSet.has(userId) && matches(userId)
        );
        if (friendIds.length) {
            next.push({
                kind: 'header',
                key: 'header:friends',
                label: t('feed.exclude.friends_group')
            });
            next.push(...friendIds.map(toUserRow));
        }
        return next;
    }, [
        activeIds,
        excludedUserIds,
        friendsById,
        offlineIds,
        onlineIds,
        open,
        query,
        t
    ]);

    return (
        <BottomSheet
            open={open}
            title={t('feed.exclude.title')}
            closeLabel={t('feed.exclude.close')}
            onClose={onClose}
        >
            <div className="flex min-h-0 flex-1 flex-col gap-2 px-2">
                <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                    {t('feed.exclude.description')}
                </p>

                <button
                    type="button"
                    role="switch"
                    aria-checked={hideAll}
                    onClick={() => onToggleHideAll(!hideAll)}
                    className="border-border flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border px-3 text-left active:bg-[var(--state-pressed-surface)]"
                >
                    <span className="flex min-w-0 flex-col">
                        <span className="text-sm font-medium">
                            {t('feed.exclude.hide_all')}
                        </span>
                        <span className="text-muted-foreground text-xs">
                            {t('feed.exclude.hide_all_hint')}
                        </span>
                    </span>
                    <span
                        aria-hidden="true"
                        className={
                            hideAll
                                ? 'bg-primary text-primary-foreground flex size-6 shrink-0 items-center justify-center rounded-full'
                                : 'border-border flex size-6 shrink-0 items-center justify-center rounded-full border'
                        }
                    >
                        {hideAll ? <CheckIcon className="size-4" /> : null}
                    </span>
                </button>

                <div className="relative flex items-center">
                    <SearchIcon className="text-muted-foreground pointer-events-none absolute left-3 size-4" />
                    <input
                        type="search"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder={t('feed.exclude.search_placeholder')}
                        aria-label={t('feed.exclude.search_placeholder')}
                        className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-11 w-full rounded-full border pr-12 pl-9 text-base outline-none focus-visible:ring-3 [&::-webkit-search-cancel-button]:hidden"
                    />
                    {query ? (
                        <button
                            type="button"
                            aria-label={t('common.close')}
                            onClick={() => setQuery('')}
                            className="text-muted-foreground absolute right-0 flex size-11 items-center justify-center rounded-full"
                        >
                            <XIcon className="size-4" />
                        </button>
                    ) : null}
                </div>

                {/*
                 * 列表必须有一个确定的高度上限：虚拟滚动按视口高度决定渲染哪些行，
                 * 高度跟着内容长（1500 个好友 = 84000px）就等于全量渲染。
                 */}
                <div className="flex max-h-[55vh] min-h-0 flex-col">
                    <VirtualRowList
                        rows={rows}
                        getRowHeight={getRowHeight}
                        getRowKey={getRowKey}
                        ariaLabel={t('feed.exclude.title')}
                        renderRow={(row) =>
                            row.kind === 'header' ? (
                                <div className="text-muted-foreground flex h-full items-center px-2 text-xs font-medium">
                                    {row.label}
                                </div>
                            ) : (
                                <div className="flex h-full items-center gap-3 px-2">
                                    <MobileAvatar
                                        imageUrl={row.iconUrl}
                                        name={row.label}
                                        className="size-9 [&_img]:size-full"
                                    />
                                    <span className="min-w-0 flex-1 truncate text-sm">
                                        {row.label}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() =>
                                            onToggleUser(
                                                row.userId,
                                                !row.excluded
                                            )
                                        }
                                        className={
                                            row.excluded
                                                ? 'border-border text-muted-foreground flex min-h-11 shrink-0 items-center rounded-full border px-3 text-sm active:bg-[var(--state-pressed-surface)]'
                                                : 'bg-primary text-primary-foreground flex min-h-11 shrink-0 items-center rounded-full px-3 text-sm'
                                        }
                                    >
                                        {row.excluded
                                            ? t('feed.exclude.remove')
                                            : t('feed.exclude.add')}
                                    </button>
                                </div>
                            )
                        }
                        emptyState={
                            <p className="text-muted-foreground px-2 py-6 text-center text-sm">
                                {query
                                    ? t('feed.exclude.no_match')
                                    : t('feed.exclude.empty')}
                            </p>
                        }
                    />
                </div>
            </div>
        </BottomSheet>
    );
}
