import { ArrowRightIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
    LogFilterMenuItems,
    type LogFilterCommands
} from '@/components/data-table/LogFilterContextMenu';
import { openGroupDialog } from '@/services/dialogService';
import { parseLocation } from '@/shared/utils/location';
import { replaceBioSymbols } from '@/shared/utils/string';
import { userStatusLabel } from '@/shared/utils/userStatus';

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
        // 老项目是一句话（「加入了群组 X」）：谓语 + 空格 + 群组名，不是「名字 + 徽标」。
        // 空格由代码补（翻译串本身不带），`whitespace-pre` 保住 flex 子项的边界空格。
        const label = `${t(`view.feed.group_change_${changeType}`)} `;

        return (
            <div className="flex min-w-0 items-center text-sm">
                <span className="shrink-0 whitespace-pre">{label}</span>
                {groupId.startsWith('grp_') ? (
                    <button
                        type="button"
                        className="min-w-0 cursor-pointer truncate text-left hover:underline"
                        onClick={() =>
                            openGroupDialog({
                                groupId,
                                title: groupName || undefined
                            })
                        }
                    >
                        {groupName}
                    </button>
                ) : (
                    <span className="min-w-0 truncate">{groupName}</span>
                )}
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
