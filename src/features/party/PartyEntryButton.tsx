// 入口按钮与房间胶囊。
//
// 由全局宿主 `PartyHost` 渲染（不在网易云 / 小B站页面里），不改这两个页面的文件。
// - 在网易云 / 小B站页面里：用 `fixed` 放在页面顶部按钮区那一行的左侧空位
//   （两个页面右上角都是「解析链接」等按钮，入口排在它们左边，同一行、同样高度），
//   不压住下面的内容。
// - 在其它页面且身处房间时：房间胶囊贴在窗口右缘、垂直居中偏上（其它页面顶部右侧
//   通常是搜索框或页面自己的按钮）。
// 对话框是 z-50，入口在它下面。

import { HeadphonesIcon, TvIcon, UsersIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { usePartyStore } from '@/features/party/partyStore';
import type { PartyKind, PartySyncStatus } from '@/features/party/partyTypes';
import { cn } from '@/lib/utils';

const ENTRY_VISUAL_CLASS =
    'z-40 flex items-center gap-1.5 rounded-full border border-border bg-popover/95 text-xs font-medium text-popover-foreground shadow-md backdrop-blur transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

/** 网易云 / 小B站页面：顶部按钮区那一行（高 32px，与页面右上角的按钮等高对齐）。 */
const ENTRY_HEADER_CLASS = cn(
    ENTRY_VISUAL_CLASS,
    'fixed top-12 right-[190px] h-8 px-3'
);

/** 其它页面的房间胶囊：窗口右缘、垂直居中偏上。 */
const ENTRY_FLOAT_CLASS = cn(
    ENTRY_VISUAL_CLASS,
    'fixed top-[34%] right-3 px-3 py-1.5'
);

const SYNC_STATUS_KEYS: Record<PartySyncStatus, string> = {
    synced: 'view.party.sync_synced',
    syncing: 'view.party.sync_syncing',
    reconnecting: 'view.party.sync_reconnecting'
};

const SYNC_STATUS_DOT: Record<PartySyncStatus, string> = {
    synced: 'bg-emerald-500',
    syncing: 'bg-amber-500 animate-pulse',
    reconnecting: 'bg-destructive animate-pulse'
};

export function partySyncStatusKey(status: PartySyncStatus): string {
    return SYNC_STATUS_KEYS[status];
}

export function PartyEntryButton({
    kind,
    onOpen
}: {
    kind: PartyKind;
    onOpen: () => void;
}) {
    const { t } = useTranslation();
    const label = t(
        kind === 'listen' ? 'view.party.entry_listen' : 'view.party.entry_watch'
    );
    const Icon = kind === 'listen' ? HeadphonesIcon : TvIcon;
    return (
        <button
            type="button"
            className={ENTRY_HEADER_CLASS}
            aria-label={label}
            title={label}
            data-testid="party-entry-button"
            data-kind={kind}
            onClick={onOpen}
        >
            <Icon className="size-3.5" />
            <span>{label}</span>
        </button>
    );
}

/**
 * 身处房间时在任何页面都常显的小胶囊：成员数 + 同步状态。
 * `inPage` 为 true 表示当前就在网易云 / 小B站页面：放到顶部按钮区那一行；
 * 否则贴在窗口右缘。
 */
export function PartyRoomPill({
    onOpen,
    inPage = false
}: {
    onOpen: () => void;
    inPage?: boolean;
}) {
    const { t } = useTranslation();
    const room = usePartyStore((state) => state.room);
    const syncStatus = usePartyStore((state) => state.syncStatus);
    if (!room) {
        return null;
    }
    const statusText = t(partySyncStatusKey(syncStatus));
    const membersText = t('view.party.pill_members', {
        count: room.members.length
    });
    return (
        <button
            type="button"
            className={cn(
                inPage ? ENTRY_HEADER_CLASS : ENTRY_FLOAT_CLASS,
                inPage && 'h-8'
            )}
            aria-label={`${room.title} · ${membersText} · ${statusText}`}
            title={`${room.title} · ${membersText} · ${statusText}`}
            data-testid="party-room-pill"
            data-kind={room.kind}
            data-sync-status={syncStatus}
            onClick={onOpen}
        >
            <UsersIcon className="size-3.5" />
            <span className="tabular-nums">{membersText}</span>
            <span
                className={cn(
                    'size-1.5 rounded-full',
                    SYNC_STATUS_DOT[syncStatus]
                )}
                aria-hidden="true"
            />
            <span className="text-muted-foreground">{statusText}</span>
        </button>
    );
}
