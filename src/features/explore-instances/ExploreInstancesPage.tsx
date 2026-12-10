/**
 * 「探索实例」页（旧版 `views/ExploreInstances/ExploreInstances.vue` 的移植）。
 *
 * 账号绑定页面：实例 / 活动货架都走远程 VRChat API，必须以某个确定账号的身份
 * 发起（`instances/discover` / `instances/active` 带 actingUserId）—— 聚合态没有
 * 「以谁的身份」这个答案，整页不可用；聚焦某个账号后显示该账号看到的内容。
 * 与搜索页（同样吃这两个实例列表命令）的门控约定一致。
 *
 * 逐条保留的旧版机制见 exploreInstancesModel / useExploreInstances 的注释；
 * 这里负责页面骨架：货架页签条 + 刷新 + 副标题 + 加载 / 失败 / 空态 +
 * 实例卡片网格或活动时间线 + 「加载更多」。
 */

import { useTranslation } from 'react-i18next';

import { AccountBoundPageGate } from '@/components/accounts/AccountBoundPageGate';
import {
    getEventGroupId,
    getEventId
} from '@/components/group-event/groupEventFormat';
import { EmptyState, PageScaffold } from '@/components/layout/PageScaffold';
import { ToolbarRefreshButton } from '@/components/layout/ToolbarControls';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import type { GroupCalendarEventRecord } from '@/repositories/vrchatToolsRepository';
import vrchatToolsRepository from '@/repositories/vrchatToolsRepository';
import { toast } from '@/services/toastService';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import { ExploreEvents } from './components/ExploreEvents';
import { ExploreInstanceCard } from './components/ExploreInstanceCard';
import { ExploreShelfTabs } from './components/ExploreShelfTabs';
import {
    isEventShelf,
    isFollowedExploreEvent,
    type ExploreInstanceRecord
} from './exploreInstancesModel';
import { useExploreInstances } from './useExploreInstances';

export function ExploreInstancesPage() {
    return (
        <AccountBoundPageGate>
            <ExploreInstancesPageContent />
        </AccountBoundPageGate>
    );
}

function ExploreInstancesPageContent() {
    const { t } = useTranslation();
    const {
        instanceShelves,
        eventShelves,
        activeShelfId,
        activeShelf,
        isLoading,
        friendNamesByLocation,
        categories,
        vibes,
        selectShelf,
        loadShelfContent,
        updateEvent
    } = useExploreInstances();

    const isEventShelfActive = Boolean(
        activeShelf && isEventShelf(activeShelf.shelf)
    );

    function refresh() {
        if (activeShelf) {
            void loadShelfContent(activeShelf.shelf.id);
        }
    }

    async function toggleFollow(event: GroupCalendarEventRecord) {
        if (!activeShelf) {
            return;
        }
        const groupId = getEventGroupId(event);
        const eventId = getEventId(event);
        if (!groupId || !eventId) {
            return;
        }
        try {
            const updated = await vrchatToolsRepository.followGroupEvent({
                groupId,
                eventId,
                isFollowing: !isFollowedExploreEvent(event)
            });
            // 旧版 updateEvent：按 id 把关注态回写进当前货架的条目。
            updateEvent(
                activeShelf.shelf.id,
                { ...event, ...updated },
                eventId
            );
        } catch (error) {
            toast.add({
                type: 'error',
                title: userFacingErrorMessage(
                    error,
                    t(
                        'host.tools_dialogs.toast.failed_to_update_group_event_follow_state'
                    )
                )
            });
        }
    }

    return (
        <PageScaffold>
            <div className="mb-2 flex min-w-0 shrink-0 items-center gap-2">
                <ExploreShelfTabs
                    instanceShelves={instanceShelves}
                    eventShelves={eventShelves}
                    activeShelfId={activeShelfId}
                    onSelect={selectShelf}
                />
                <ToolbarRefreshButton
                    onRefresh={refresh}
                    loading={isLoading}
                    disabled={isLoading}
                />
            </div>

            <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
                {activeShelf ? (
                    <>
                        <div className="text-muted-foreground mb-2 text-sm">
                            {t(activeShelf.shelf.subtitleKey)}
                        </div>

                        {activeShelf.isLoading && !activeShelf.items.length ? (
                            <div className="flex justify-center py-10">
                                <Spinner className="size-6" />
                            </div>
                        ) : activeShelf.error ? (
                            <div className="text-muted-foreground text-sm">
                                {t('view.explore_instances.load_failed')}
                            </div>
                        ) : !activeShelf.items.length ? (
                            <div className="text-muted-foreground text-sm">
                                {t('view.explore_instances.no_results')}
                            </div>
                        ) : isEventShelfActive ? (
                            <ExploreEvents
                                events={
                                    activeShelf.items as GroupCalendarEventRecord[]
                                }
                                onToggleFollow={(event) => {
                                    void toggleFollow(event);
                                }}
                            />
                        ) : (
                            <div className="grid [grid-template-columns:repeat(auto-fill,minmax(190px,1fr))] gap-2">
                                {(
                                    activeShelf.items as ExploreInstanceRecord[]
                                ).map((instance) => (
                                    <ExploreInstanceCard
                                        key={instance.id}
                                        instance={instance}
                                        friendNames={
                                            friendNamesByLocation.get(
                                                instance.location
                                            ) ?? []
                                        }
                                        categories={categories}
                                        vibes={vibes}
                                    />
                                ))}
                            </div>
                        )}

                        {activeShelf.nextCursor ? (
                            <div className="mt-3 flex justify-center">
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={activeShelf.isLoading}
                                    onClick={() => {
                                        void loadShelfContent(
                                            activeShelf.shelf.id,
                                            { append: true }
                                        );
                                    }}
                                >
                                    {activeShelf.isLoading ? (
                                        <Spinner data-icon="inline-start" />
                                    ) : null}
                                    {t('common.load_more')}
                                </Button>
                            </div>
                        ) : null}
                    </>
                ) : (
                    <EmptyState
                        title={t('view.explore_instances.no_results')}
                    />
                )}
            </div>
        </PageScaffold>
    );
}

export default ExploreInstancesPage;
