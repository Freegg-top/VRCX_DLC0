import type {
    PaginationState,
    RowData,
    TableFeatures
} from '@tanstack/react-table';
import type { Dispatch, SetStateAction } from 'react';

import type { AppColumnDef, AppTable } from '@/components/data-table/appTable';
import type { LogFilterCommands } from '@/components/data-table/LogFilterContextMenu';
import type { LocationNewInstanceTarget } from '@/components/Location';
import type { LoadStatus } from '@/domain/shared/types';
import type { UserFact } from '@/domain/users/userFacts';
import type { FeedRowOutput } from '@/platform/tauri/bindings';
import type { FeedFilterType } from '@/repositories/feedRepository';
import type { GameLogPreviousInstanceWorldRow } from '@/repositories/gameLogRepository';

/**
 * 动态行。
 *
 * `ownerUserIds` 是合流态的客户端归并结果（见 `mergeFeedRowsAcrossOwners`）：
 * 两个账号各自记下的同一件事合成一行，来源列把两个账号的纹章都画出来。
 * 未归并的行没有这个字段，行为与后端输出完全一致。
 */
export type FeedRow = FeedRowOutput & { ownerUserIds?: string[] };

export type FeedLoadStatus = LoadStatus;

export type FeedFriendActionTarget = Record<string, unknown> | null;

export type FeedLocationActionPayload = Partial<LocationNewInstanceTarget>;

export type FeedPreviousInstanceRow = GameLogPreviousInstanceWorldRow;

export type FeedFriendActions = {
    canSendInviteFromFeed: boolean;
    canBoopFromFeed: boolean;
    isFeedUserHidden(userId: string): boolean;
    addFeedHiddenUser(userId: string): Promise<void>;
    removeFeedHiddenUser(userId: string): Promise<void>;
    canUseFeedFriendLocation(location: string): boolean;
    selfInviteFeedFriendLocation(location: string): Promise<void>;
    sendFeedFriendInvite(friend: FeedFriendActionTarget): Promise<void>;
    requestFeedFriendInvite(friend: FeedFriendActionTarget): Promise<void>;
    sendFeedFriendBoop(friend: FeedFriendActionTarget): Promise<void>;
    openFeedNewInstance(payload?: FeedLocationActionPayload): void;
};

export type FeedTableMeta = {
    actions: FeedFriendActions;
    filterCommands?: LogFilterCommands;
    friendLogNamesById: Record<string, string>;
    knownUsersById: Record<string, UserFact>;
    loadingPreviousInstancesKey: string;
    onOpenPreviousInstances(payload?: FeedLocationActionPayload): void;
};

declare module '@tanstack/react-table' {
    interface TableMeta<
        TFeatures extends TableFeatures,
        TData extends RowData
    > {
        feed?: FeedTableMeta;
    }
}

export type FeedColumns = AppColumnDef<FeedRow>[];

export type FeedTableInstance = AppTable<FeedRow>;

export type FeedPaginationSetter = Dispatch<SetStateAction<PaginationState>>;

export type { FeedFilterType };
