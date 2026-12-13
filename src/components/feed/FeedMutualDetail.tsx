import { useTranslation } from 'react-i18next';

import { useKnownUserFact } from '@/lib/useKnownUser';
import { openUserDialog } from '@/services/dialogService';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    normalizeFeedId,
    resolveDisplayNameCandidate,
    resolveFeedUserId,
    UNKNOWN_FEED_USER_DISPLAY_NAME
} from './feedRows';
import type { FeedRow } from './feedTypes';

type MutualUserLinkProps = {
    displayName: unknown;
    userId: string;
};

/**
 * 共同好友详情里的一个用户名：能解析出 userId 就点开用户弹窗，否则退化为纯文本。
 *
 * 名字优先级：行上的展示名 → 好友名册 → 已知用户缓存 → `Unknown`
 * （沿用 Feed 用户列的约定，不把裸 userId 当名字展示）。
 */
function MutualUserLink({ displayName, userId }: MutualUserLinkProps) {
    const currentEndpoint = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    const friend = useFriendRosterStore((state) =>
        userId ? state.friendsById[userId] || null : null
    );
    const knownUser = useKnownUserFact(userId, { endpoint: currentEndpoint });
    const seedUser = friend
        ? {
              ...knownUser,
              ...friend,
              displayName: friend.displayName || knownUser?.displayName,
              username: friend.username || knownUser?.username
          }
        : knownUser;
    const label =
        resolveDisplayNameCandidate(displayName, userId) ||
        resolveDisplayNameCandidate(
            friend?.displayName || friend?.username,
            userId
        ) ||
        resolveDisplayNameCandidate(
            knownUser?.displayName || knownUser?.username,
            userId
        ) ||
        UNKNOWN_FEED_USER_DISPLAY_NAME;

    if (!userId) {
        return <span className="min-w-0 truncate">{label}</span>;
    }

    return (
        <button
            type="button"
            className="max-w-full min-w-0 shrink cursor-pointer truncate text-left font-medium hover:underline"
            onClick={(event) => {
                // 行本身可能绑定了点击（展开 / 选中），点名字只开用户弹窗。
                event.stopPropagation();
                openUserDialog({
                    userId,
                    title: label,
                    seedData: seedUser || null
                });
            }}
        >
            {label}
        </button>
    );
}

/**
 * 共同好友事件的详情列文案。
 *
 * - `MutualFriendshipStart` / `MutualFriend`：`{A} 与 {B} 成为好友`
 * - `MutualFriendshipEnd`：`{A} 与 {B} 不再是好友`
 * - `MutualOptOut`：`{A} 关闭了共同好友显示`（没有 B）
 *
 * A 也在用户列显示；这里把 A、B 都写全，表格与分栏两种视图的详情列读起来一致。
 * 文案里的前后空格由翻译串自带（`whitespace-pre` 保住 flex 子项的边界空格）。
 */
export function FeedMutualDetail({ row }: { row: FeedRow }) {
    const { t } = useTranslation();
    const type = normalizeFeedId(row?.type);
    const userA = resolveFeedUserId(row);
    const userB = normalizeFeedId(row?.friendId);
    const hasB = Boolean(
        userB || resolveDisplayNameCandidate(row?.friendDisplayName, userB)
    );
    // B 缺失或与 A 同 id（老项目 MutualOptOut 的 B 会等于 A）时只展示谓语；
    // 两边都没有 id、只有展示名时仍要展示 B。
    const showB =
        type !== 'MutualOptOut' && hasB && (!userB || userB !== userA);
    const predicateKey =
        type === 'MutualFriendshipEnd'
            ? 'view.feed.mutual_friendship_end_predicate'
            : type === 'MutualOptOut'
              ? 'view.feed.mutual_opt_out_suffix'
              : 'view.feed.mutual_friendship_start_predicate';

    return (
        <div
            className="flex min-w-0 items-center"
            data-feed-mutual-detail={type}
        >
            <MutualUserLink displayName={row?.displayName} userId={userA} />
            {showB ? (
                <>
                    <span className="text-muted-foreground shrink-0 whitespace-pre">
                        {t('view.feed.mutual_and')}
                    </span>
                    <MutualUserLink
                        displayName={row?.friendDisplayName}
                        userId={userB}
                    />
                </>
            ) : null}
            <span className="text-muted-foreground shrink-0 whitespace-pre">
                {t(predicateKey)}
            </span>
        </div>
    );
}
