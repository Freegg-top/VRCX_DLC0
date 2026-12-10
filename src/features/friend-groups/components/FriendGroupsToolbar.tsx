import { RefreshCwIcon, UsersIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
    ToolbarSearch,
    ToolbarSegmented
} from '@/components/layout/ToolbarControls';
import { Button } from '@/ui/shadcn/button';
import { Progress, ProgressLabel, ProgressValue } from '@/ui/shadcn/progress';
import { Spinner } from '@/ui/shadcn/spinner';

import type { FriendGroupsSort } from '../friendGroupsModel';

export function FriendGroupsToolbar({
    fetch,
    isFriendsLoaded,
    loading,
    onLoad,
    onRefresh,
    onSearchChange,
    onSortChange,
    search,
    snapshotError,
    sort
}: {
    fetch: { done: number; running: boolean; total: number };
    isFriendsLoaded: boolean;
    loading: boolean;
    onLoad: () => void;
    onRefresh: () => void;
    onSearchChange: (value: string) => void;
    onSortChange: (sort: FriendGroupsSort) => void;
    search: string;
    snapshotError: string;
    sort: FriendGroupsSort;
}) {
    const { t } = useTranslation();
    const progressPercent =
        fetch.total > 0
            ? Math.min(100, Math.round((fetch.done / fetch.total) * 100))
            : 0;

    return (
        <section className="flex flex-col gap-3 rounded-lg border p-4">
            <div className="flex flex-wrap items-center gap-2">
                <Button
                    type="button"
                    size="sm"
                    disabled={loading || fetch.running}
                    onClick={onLoad}
                >
                    {loading ? (
                        <Spinner data-icon="inline-start" />
                    ) : (
                        <UsersIcon data-icon="inline-start" />
                    )}
                    {loading
                        ? t('view.friend_groups.loading')
                        : t('view.friend_groups.load')}
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={loading || fetch.running}
                    onClick={onRefresh}
                >
                    <RefreshCwIcon data-icon="inline-start" />
                    {fetch.running
                        ? t('view.friend_groups.refreshing')
                        : t('view.friend_groups.refresh')}
                </Button>

                <div className="ml-auto flex flex-wrap items-center gap-2">
                    <ToolbarSegmented<FriendGroupsSort>
                        value={sort}
                        onValueChange={onSortChange}
                        options={[
                            {
                                value: 'friends',
                                label: t('view.friend_groups.sort_friends')
                            },
                            {
                                value: 'members',
                                label: t('view.friend_groups.sort_members')
                            }
                        ]}
                    />
                    <ToolbarSearch
                        value={search}
                        onValueChange={onSearchChange}
                        placeholder={t('view.friend_groups.search')}
                        ariaLabel={t('view.friend_groups.search')}
                        className="w-40 sm:w-56"
                    />
                </div>
            </div>

            {!isFriendsLoaded ? (
                <p className="text-muted-foreground text-xs">
                    {t(
                        'view.friend_list.loading.loading_the_friend_roster_snapshot'
                    )}
                </p>
            ) : null}

            {snapshotError ? (
                <p className="text-muted-foreground text-xs">
                    {t('view.friend_groups.snapshot_error')}
                </p>
            ) : null}

            {fetch.running && fetch.total > 0 ? (
                <Progress value={progressPercent}>
                    <ProgressLabel className="text-muted-foreground text-xs font-normal">
                        {t('view.friend_groups.fetch_progress', {
                            done: fetch.done,
                            total: fetch.total
                        })}
                    </ProgressLabel>
                    <ProgressValue className="text-xs">
                        {() => `${fetch.done} / ${fetch.total}`}
                    </ProgressValue>
                </Progress>
            ) : null}
        </section>
    );
}
