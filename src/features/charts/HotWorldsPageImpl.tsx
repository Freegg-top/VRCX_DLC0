import { InfoIcon } from 'lucide-react';
import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';

import {
    PageDescription,
    PageHeader,
    PageScaffold,
    PageTitle
} from '@/components/layout/PageScaffold';
import { HintTooltip } from '@/ui/hint-tooltip';
import { Spinner } from '@/ui/shadcn/spinner';
import {
    ToggleGroup,
    ToggleGroupItem,
    ToggleGroupSeparator
} from '@/ui/shadcn/toggle-group';

import { HotWorldFriendDetailSheet } from './components/hot-worlds/HotWorldFriendDetailSheet';
import {
    HotWorldsList,
    HotWorldsStatsRow
} from './components/hot-worlds/HotWorldsList';
import {
    HOT_WORLD_DAY_OPTIONS,
    useHotWorldsPageState
} from './hot-worlds/useHotWorldsPageState';

/** 「热门世界」：好友们最近扎堆访问的世界榜单（Top 20 双列）。 */
export function HotWorldsPage() {
    const { t } = useTranslation();
    const state = useHotWorldsPageState();

    return (
        <PageScaffold id="hot-worlds">
            <PageHeader>
                <PageTitle className="flex flex-wrap items-baseline gap-x-2">
                    <span>{t('view.charts.hot_worlds.header')}</span>
                    <HintTooltip
                        label={t('view.charts.hot_worlds.tips.description')}
                        side="bottom"
                    >
                        <InfoIcon className="text-muted-foreground/70 size-3.5 cursor-help" />
                    </HintTooltip>
                </PageTitle>
                <PageDescription>
                    {t('view.charts.hot_worlds.tips.description')}
                </PageDescription>
                <div className="flex flex-wrap items-center justify-end gap-2">
                    <ToggleGroup
                        variant="outline"
                        size="sm"
                        value={[String(state.days)]}
                        onValueChange={(nextValue) => {
                            const selected = Number(nextValue[0]);
                            if (selected) {
                                state.actions.changeDays(selected);
                            }
                        }}
                    >
                        {HOT_WORLD_DAY_OPTIONS.map((option, index) => (
                            <Fragment key={option}>
                                {index > 0 ? <ToggleGroupSeparator /> : null}
                                <ToggleGroupItem
                                    value={String(option)}
                                    className="text-xs"
                                >
                                    {t(
                                        `view.charts.hot_worlds.period.days_${option}`
                                    )}
                                </ToggleGroupItem>
                            </Fragment>
                        ))}
                    </ToggleGroup>
                </div>
            </PageHeader>

            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pr-1">
                {state.isLoading ? (
                    <div className="flex min-h-[200px] flex-1 items-center justify-center">
                        <Spinner className="text-muted-foreground size-6" />
                    </div>
                ) : state.worlds.length === 0 ? (
                    <div className="text-muted-foreground flex min-h-[200px] flex-1 flex-col items-center justify-center gap-2 text-sm">
                        {state.loadError ? (
                            <>
                                <span>{state.loadError}</span>
                                <button
                                    type="button"
                                    className="text-primary cursor-pointer text-xs hover:underline"
                                    onClick={state.actions.reload}
                                >
                                    {t('common.action.retry')}
                                </button>
                            </>
                        ) : (
                            <span>{t('common.no_data')}</span>
                        )}
                    </div>
                ) : (
                    <>
                        <HotWorldsStatsRow
                            coolingCount={state.stats.coolingCount}
                            risingCount={state.stats.risingCount}
                            totalVisits={state.stats.totalVisits}
                        />
                        <HotWorldsList
                            columns={state.columns}
                            maxFriends={state.maxFriends}
                            onOpenDetail={(world) =>
                                void state.actions.openDetail(world)
                            }
                            onOpenWorld={state.actions.openWorld}
                        />
                    </>
                )}
            </div>

            <HotWorldFriendDetailSheet
                friendDetail={state.friendDetail}
                isLoading={state.isLoadingDetail}
                onClose={state.actions.closeDetail}
                onOpenUser={state.actions.openUser}
                onOpenWorld={state.actions.openWorld}
                selectedWorld={state.selectedWorld}
            />
        </PageScaffold>
    );
}
