import { ArrowRightIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
    LogFilterMenuItems,
    type LogFilterCommands
} from '@/components/data-table/LogFilterContextMenu';
import { cn } from '@/lib/utils';
import { openGroupDialog } from '@/services/dialogService';
import { parseLocation } from '@/shared/utils/location';
import { replaceBioSymbols } from '@/shared/utils/string';
import { userStatusLabel } from '@/shared/utils/userStatus';
import { Button } from '@/ui/shadcn/button';

import { AvatarInfoLine } from './FeedAvatarInfoLine';
import { FeedLocationLink } from './FeedLocationLink';
import { FeedMutualDetail } from './FeedMutualDetail';
import {
    isFeedMutualType,
    normalizeFeedId,
    resolveFeedLocationForDisplay
} from './feedRows';
import { FeedStatusBadge } from './FeedStatusBadge';
import type { FeedLocationActionPayload, FeedRow } from './feedTypes';

type FeedDetailCellProps = {
    filterCommands?: LogFilterCommands;
    loadingHistoryKey?: string;
    locationClassName?: string;
    onNewInstance?(payload?: FeedLocationActionPayload): void;
    onOpenPreviousInstances?(payload?: FeedLocationActionPayload): void;
    row: FeedRow;
};

// 群组变更徽标沿用 FeedStatusBadge 的“状态点 + 文案”结构。
function GroupChangeBadge({ changeType }: { changeType: 'joined' | 'left' }) {
    const { t } = useTranslation();
    return (
        <span className="inline-flex min-w-0 shrink-0 items-center gap-1.5">
            <span
                aria-hidden="true"
                className={cn(
                    'size-2.5 shrink-0 rounded-full',
                    changeType === 'joined'
                        ? 'bg-[var(--status-online)]'
                        : 'bg-slate-400'
                )}
            />
            <span className="text-muted-foreground truncate">
                {t(`view.feed.group_change.${changeType}`)}
            </span>
        </span>
    );
}

function FeedDetailCell({
    filterCommands,
    loadingHistoryKey = '',
    locationClassName = '',
    onNewInstance,
    onOpenPreviousInstances,
    row
}: FeedDetailCellProps) {
    const { t } = useTranslation();
    const type = row?.type;

    if (type === 'GPS' || type === 'Online' || type === 'Offline') {
        const location = resolveFeedLocationForDisplay(row);
        return (
            <FeedLocationLink
                className={locationClassName}
                contextMenuExtraItems={
                    filterCommands ? (
                        <LogFilterMenuItems
                            commands={filterCommands}
                            target={{
                                worldId: parseLocation(location).worldId,
                                worldName: row?.worldName || ''
                            }}
                        />
                    ) : undefined
                }
                disableTooltip
                groupName={row?.groupName}
                loadingHistoryKey={loadingHistoryKey}
                location={location}
                onNewInstance={onNewInstance}
                onOpenPreviousInstances={onOpenPreviousInstances}
                worldName={row?.worldName}
            />
        );
    }

    if (type === 'GroupChange') {
        // location 列约定承载 groupId（与实时投影/持久化投影保持一致）。
        const groupId = normalizeFeedId(row?.location);
        const groupName = normalizeFeedId(row?.groupName) || groupId;
        // 合同只有 joined/left 两种值，异常值按 joined 展示即可保持兜底简单。
        const changeType = row?.changeType === 'left' ? 'left' : 'joined';

        return (
            <div className="flex min-w-0 items-center gap-2 text-sm">
                <Button
                    type="button"
                    variant="ghost"
                    className="hover:text-content-primary h-auto max-w-full min-w-0 justify-start p-0 text-left font-medium hover:bg-transparent"
                    disabled={!groupId}
                    onClick={() =>
                        openGroupDialog({
                            groupId,
                            title: groupName || undefined
                        })
                    }
                >
                    <span className="min-w-0 truncate">{groupName}</span>
                </Button>
                <GroupChangeBadge changeType={changeType} />
            </div>
        );
    }

    if (type === 'Status') {
        if (row?.statusDescription === row?.previousStatusDescription) {
            return (
                <div className="flex min-w-0 items-center gap-2 text-sm">
                    <FeedStatusBadge
                        status={row?.previousStatus}
                        label={userStatusLabel(row?.previousStatus, t)}
                    />
                    <ArrowRightIcon className="text-muted-foreground size-4 shrink-0" />
                    <FeedStatusBadge
                        status={row?.status}
                        label={userStatusLabel(row?.status, t)}
                    />
                </div>
            );
        }

        return (
            <div className="flex min-w-0 items-center gap-2">
                <FeedStatusBadge status={row?.status} />
                <span className="block w-full min-w-0 truncate">
                    {row.statusDescription || ''}
                </span>
            </div>
        );
    }

    if (type === 'Avatar') {
        return (
            <div className="w-full min-w-0 truncate">
                <AvatarInfoLine
                    avatarName={row?.avatarName}
                    avatarTags={row?.currentAvatarTags}
                    imageUrl={row?.currentAvatarImageUrl}
                    ownerId={row?.ownerId}
                    userId={row?.userId}
                />
            </div>
        );
    }

    if (type === 'Bio') {
        return (
            <span className="block w-full min-w-0 truncate">
                {replaceBioSymbols(row.bio)}
            </span>
        );
    }

    // 共同好友四类：A（行 userId）与 B（行 friendId）的关系文案，OptOut 只有 A。
    if (isFeedMutualType(type)) {
        return <FeedMutualDetail row={row} />;
    }

    return null;
}

export { FeedDetailCell };
