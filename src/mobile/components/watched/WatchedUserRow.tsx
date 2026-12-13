import { MoreVerticalIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { formatCompactDateTime, formatRelativeTime } from '@/lib/dateTime';
import { useMinuteNowMs } from '@/lib/useMinuteNowMs';
import type { AccountIdentity } from '@/shared/accounts/identity';
import { Spinner } from '@/ui/shadcn/spinner';

import { MobileAccountMarkGroup } from '../accounts/MobileAccountMark';
import { MobileAvatar } from '../MobileAvatar';
import { useWatchedRowProfile } from './useWatchedRowProfile';
import type { MobileWatchedRow } from './watchedModel';

/** 关注行高度（px）：头像 44 + 两行文字 + 上下留白，≥ 44px 触控目标。 */
export const WATCHED_ROW_HEIGHT = 76;

/**
 * 关注玩家行。
 *
 * 桌面行上的字段全部保留：头像、显示名（实时档案优先，关注时的快照名兜底）、
 * userId、关注时间（相对时间，标题里是完整时间）；来源徽标（本地 / 云端）在手机端
 * 没有对应命令，不画。聚合态名称后挂账号纹章组（超过两个折叠成「+N」）。
 *
 * 整行点进资料页，右侧 44px 的操作按钮打开动作面板（共同好友 / 取消关注）。
 */
export function WatchedUserRow({
    row,
    actingUserId,
    ownerIdentities,
    ownerLabel,
    pending,
    onOpenActions
}: {
    row: MobileWatchedRow;
    /** 行档案的动作身份（行 owner / 聚焦账号）；null = 主会话。 */
    actingUserId: string | null;
    ownerIdentities: readonly AccountIdentity[];
    ownerLabel?: (identity: AccountIdentity) => string;
    pending: boolean;
    onOpenActions: (row: MobileWatchedRow, displayName: string) => void;
}) {
    const { t } = useTranslation('mobile');
    const nowMs = useMinuteNowMs();
    const profile = useWatchedRowProfile({
        userId: row.userId,
        actingUserId
    });
    const displayName = profile?.displayName || row.displayName || row.userId;
    const addedAtMs = row.addedAt ? Date.parse(row.addedAt) : Number.NaN;
    const addedAtLabel = Number.isNaN(addedAtMs)
        ? t('watched.added_at_unknown')
        : formatRelativeTime(addedAtMs, {
              nowMs,
              style: 'short',
              minUnit: 'minute'
          }) || t('watched.added_at_unknown');

    return (
        <div className="flex h-full w-full items-center gap-1 px-2">
            <Link
                to={`/friend/${encodeURIComponent(row.userId)}`}
                className="mobile-pressable flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl px-2"
            >
                <MobileAvatar
                    imageUrl={profile?.iconUrl ?? ''}
                    name={displayName}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-base font-medium">
                            {displayName}
                        </span>
                        <MobileAccountMarkGroup
                            identities={ownerIdentities}
                            labelFor={ownerLabel}
                        />
                    </span>
                    <span className="text-muted-foreground truncate text-sm">
                        {row.userId}
                    </span>
                </span>
                {row.addedAt ? (
                    <span className="flex shrink-0 flex-col items-end gap-0.5">
                        <span className="text-muted-foreground text-xs">
                            {t('watched.added_at')}
                        </span>
                        <time
                            className="text-xs tabular-nums"
                            dateTime={row.addedAt}
                            title={formatCompactDateTime(row.addedAt)}
                        >
                            {addedAtLabel}
                        </time>
                    </span>
                ) : null}
            </Link>
            <button
                type="button"
                aria-label={t('watched.row_actions.title_for', {
                    name: displayName
                })}
                onClick={() => onOpenActions(row, displayName)}
                className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
            >
                {pending ? (
                    <Spinner className="size-5" />
                ) : (
                    <MoreVerticalIcon className="size-5" />
                )}
            </button>
        </div>
    );
}
