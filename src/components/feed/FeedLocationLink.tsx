import type { ReactNode } from 'react';

import { Location } from '@/components/Location';
import { cn } from '@/lib/utils';
import { parseLocation } from '@/shared/utils/location';
import { useRuntimeStore } from '@/state/runtimeStore';

import { normalizeFeedId as normalizeId } from './feedRows';
import type { FeedLocationActionPayload } from './feedTypes';

type FeedLocationLinkProps = {
    className?: string;
    contextMenuExtraItems?: ReactNode;
    disableTooltip?: boolean;
    groupName?: string | null;
    loadingHistoryKey?: string;
    location?: string | null;
    onNewInstance?(payload?: FeedLocationActionPayload): void;
    onOpenPreviousInstances?(payload?: FeedLocationActionPayload): void;
    worldName?: string | null;
    wrapperClassName?: string;
};

function FeedLocationLink({
    className = '',
    contextMenuExtraItems,
    disableTooltip = false,
    groupName = '',
    loadingHistoryKey = '',
    location = '',
    onNewInstance,
    onOpenPreviousInstances,
    worldName = '',
    wrapperClassName = ''
}: FeedLocationLinkProps) {
    const endpoint = useRuntimeStore((state) => state.auth.currentUserEndpoint);
    const normalizedLocation = normalizeId(location);
    const parsedLocation = parseLocation(normalizedLocation);
    const worldTarget = parsedLocation.worldId || '';

    return (
        <span className={cn('block min-w-0', wrapperClassName)}>
            <Location
                location={normalizedLocation || worldTarget}
                hint={worldName}
                grouphint={groupName}
                endpoint={endpoint}
                enableContextMenu
                showLaunchActions
                contextMenuExtraItems={contextMenuExtraItems}
                disableTooltip={disableTooltip}
                previousInstancesDisabled={
                    !worldTarget || loadingHistoryKey === normalizedLocation
                }
                onShowPreviousInstances={
                    onOpenPreviousInstances
                        ? (payload: FeedLocationActionPayload) =>
                              onOpenPreviousInstances({
                                  ...payload,
                                  location:
                                      normalizedLocation || payload.location,
                                  worldId: worldTarget || payload.worldId,
                                  worldName: worldName || payload.worldName,
                                  groupName: groupName || payload.groupName
                              })
                        : undefined
                }
                onNewInstance={
                    onNewInstance
                        ? (payload: FeedLocationActionPayload) =>
                              onNewInstance({
                                  ...payload,
                                  location:
                                      normalizedLocation || payload.location,
                                  worldId: worldTarget || payload.worldId,
                                  worldName: worldName || payload.worldName,
                                  groupName: groupName || payload.groupName
                              })
                        : undefined
                }
                className={cn(
                    // 悬停目标色对齐「玩家」列的名字链接（`hover:text-content-primary`）：
                    // 房间性质继承触发器的悬停色，世界名自己带 `group-hover/location:` 跟上。
                    'text-muted-foreground [&_button:hover]:text-content-primary max-w-full text-sm',
                    className
                )}
                worldNameClassName="text-foreground/85 font-normal group-hover/location:text-content-primary"
            />
        </span>
    );
}

export { FeedLocationLink };
