import { RefreshCwIcon, UsersIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';
import { Progress, ProgressLabel, ProgressValue } from '@/ui/shadcn/progress';
import { Spinner } from '@/ui/shadcn/spinner';

export function FriendNetworkPoolCard({
    analysis,
    isFriendsLoaded,
    loadError,
    metLoaded,
    metLoading,
    onLoad,
    onRefresh,
    poolCount
}: {
    analysis: { done: number; running: boolean; total: number };
    isFriendsLoaded: boolean;
    loadError: string;
    metLoaded: boolean;
    metLoading: boolean;
    onLoad: () => void;
    onRefresh: () => void;
    poolCount: number;
}) {
    const { t } = useTranslation();
    const progressPercent =
        analysis.total > 0
            ? Math.min(100, Math.round((analysis.done / analysis.total) * 100))
            : 0;

    return (
        <section className="flex flex-col gap-3 rounded-lg border p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                    <h2 className="text-sm font-semibold">
                        {t('friend_network.met_header')}
                    </h2>
                    <p className="text-muted-foreground text-xs">
                        {t('friend_network.met_description_local')}
                    </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                    <Button
                        type="button"
                        size="sm"
                        disabled={metLoading || !isFriendsLoaded}
                        onClick={onLoad}
                    >
                        {metLoading ? (
                            <Spinner data-icon="inline-start" />
                        ) : (
                            <UsersIcon data-icon="inline-start" />
                        )}
                        {metLoading
                            ? t('friend_network.querying')
                            : t('friend_network.met_load')}
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={metLoading || analysis.running || !metLoaded}
                        onClick={onRefresh}
                    >
                        <RefreshCwIcon data-icon="inline-start" />
                        {t('friend_network.refresh')}
                    </Button>
                </div>
            </div>

            {!isFriendsLoaded ? (
                <p className="text-muted-foreground text-xs">
                    {t(
                        'view.friend_list.loading.loading_the_friend_roster_snapshot'
                    )}
                </p>
            ) : null}

            {loadError ? (
                <p className="text-destructive text-xs">
                    {t('friend_network.met_load_failed')}
                </p>
            ) : null}

            {metLoaded ? (
                <>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                        <span className="text-sm">
                            {t('friend_network.met_pool_count', {
                                count: poolCount
                            })}
                        </span>
                        {analysis.total > 0 ? (
                            <span className="text-muted-foreground text-xs tabular-nums">
                                {t('friend_network.met_analyzed', {
                                    done: analysis.done,
                                    total: analysis.total
                                })}
                            </span>
                        ) : null}
                    </div>
                    {analysis.running && analysis.total > 0 ? (
                        <Progress value={progressPercent}>
                            <ProgressLabel className="text-muted-foreground text-xs font-normal">
                                {t('friend_network.met_lookup_progress', {
                                    done: analysis.done,
                                    total: analysis.total
                                })}
                            </ProgressLabel>
                            <ProgressValue className="text-xs">
                                {() => `${analysis.done} / ${analysis.total}`}
                            </ProgressValue>
                        </Progress>
                    ) : null}
                    {poolCount === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            {t('friend_network.met_empty')}
                        </p>
                    ) : null}
                </>
            ) : null}
        </section>
    );
}
