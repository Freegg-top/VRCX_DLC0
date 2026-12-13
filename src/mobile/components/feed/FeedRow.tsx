import { MoreVerticalIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { formatRelativeTime } from '@/lib/dateTime';
import { useMinuteNowMs } from '@/lib/useMinuteNowMs';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';

import type { FeedRowOutput } from '../../bindings';
import { useMobileAccountScopeStore } from '../../state/mobileAccountScopeStore';
import { MobileAvatar } from '../MobileAvatar';
import {
    feedRowTypeLabelKey,
    normalizeFeedText,
    resolveFeedDisplayNameCandidate,
    resolveFeedRowDetail,
    resolveFeedUserId
} from './feedRowModel';
import { FeedTypeBadge } from './FeedTypeBadge';

/**
 * 动态行高度（px）。
 *
 * 固定行高是虚拟滚动的前提：头像 40 + 四行文字（时间/类型、玩家、详情、旧值）
 * + 上下留白，全部 `truncate`，不会撑破。
 */
export const FEED_ROW_HEIGHT = 96;

/**
 * 动态行卡片。
 *
 * 桌面是「时间 / 类型 / 玩家 / 详细信息」四列的表格行；手机端按同样的信息顺序
 * 竖排成三段（时间+类型 → 玩家 → 详情/旧值），整块可点进好友资料页，
 * 右侧留一个 44px 的操作按钮（排除此用户）。
 */
export function FeedRow({
    row,
    onOpenActions
}: {
    row: FeedRowOutput;
    onOpenActions: (row: FeedRowOutput) => void;
}) {
    const { t } = useTranslation('mobile');
    const nowMs = useMinuteNowMs();
    const userId = resolveFeedUserId(row);
    const rowOwnerUserId = normalizeFeedText(row.ownerUserId);
    const activeUserId = useRuntimeStore((state) => state.auth.currentUserId);
    // 行归属其他账号时，活跃账号名册里没有这个人（或是另一个账号视角）：
    // 按行 owner 去该账号的实时补丁 / 落库名册切片里找，头像与显示名才是这一行的。
    const useOwnerRoster =
        Boolean(rowOwnerUserId) && rowOwnerUserId !== activeUserId;
    const activeFriend = useFriendRosterStore((state) =>
        userId && !useOwnerRoster ? state.friendsById[userId] : undefined
    );
    const ownerLiveRow = useSecondaryFriendRosterStore((state) =>
        userId && useOwnerRoster
            ? state.rostersByOwner[rowOwnerUserId]?.rowsById[userId]
            : undefined
    );
    const ownerScopeRow = useMobileAccountScopeStore((state) =>
        userId && useOwnerRoster
            ? state.rostersByOwner[rowOwnerUserId]?.rowsById[userId]
            : undefined
    );
    const friend = useMemo(() => {
        if (activeFriend) {
            return {
                displayName: String(activeFriend.displayName ?? '').trim(),
                iconUrl: String(activeFriend.iconUrl ?? '').trim()
            };
        }
        // 实时补丁优先（第二通道推的档案更新），落库切片兜底。
        const entry = ownerLiveRow ?? ownerScopeRow;
        if (!entry) {
            return undefined;
        }
        return {
            displayName: String(entry.displayName ?? '').trim(),
            iconUrl: String(entry.avatarUrl ?? '').trim()
        };
    }, [activeFriend, ownerLiveRow, ownerScopeRow]);

    const displayName =
        resolveFeedDisplayNameCandidate(row.displayName, userId) ||
        String(friend?.displayName ?? '').trim() ||
        normalizeFeedText(row.displayName) ||
        t('feed.unknown_user');
    const detail = resolveFeedRowDetail(row, t);
    const typeLabel = t(feedRowTypeLabelKey(row));
    const createdAt = normalizeFeedText(row.created_at);
    const timeLabel = createdAt
        ? formatRelativeTime(Date.parse(createdAt), {
              nowMs,
              style: 'short',
              minUnit: 'minute'
          })
        : '-';

    const body = (
        <>
            <MobileAvatar
                imageUrl={String(friend?.iconUrl ?? '')}
                name={displayName}
                className="size-10 [&_img]:size-full"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
                    <time
                        className="shrink-0 tabular-nums"
                        dateTime={createdAt}
                    >
                        {timeLabel}
                    </time>
                    <span aria-hidden="true">·</span>
                    <FeedTypeBadge type={row.type} label={typeLabel} />
                </span>
                <span className="truncate text-base font-medium">
                    {displayName}
                </span>
                {detail.primary ? (
                    <span className="text-muted-foreground truncate text-sm">
                        {detail.primary}
                    </span>
                ) : null}
                {detail.secondary ? (
                    <span className="text-muted-foreground/80 truncate text-xs">
                        {detail.secondary}
                    </span>
                ) : null}
            </span>
        </>
    );

    return (
        <div className="flex h-full w-full items-center gap-1 px-2">
            {userId ? (
                <Link
                    to={`/friend/${encodeURIComponent(userId)}`}
                    className="mobile-pressable flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl px-2"
                >
                    {body}
                </Link>
            ) : (
                <div className="flex min-h-11 min-w-0 flex-1 items-center gap-3 px-2">
                    {body}
                </div>
            )}
            <button
                type="button"
                aria-label={t('feed.row_actions.title')}
                onClick={() => onOpenActions(row)}
                className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
            >
                <MoreVerticalIcon className="size-5" />
            </button>
        </div>
    );
}
