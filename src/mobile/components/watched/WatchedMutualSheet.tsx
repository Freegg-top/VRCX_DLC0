import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { formatCompactDateTime } from '@/lib/dateTime';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    loadMobileWatchedMutualFriends,
    toggleMobileWatchedUser
} from '../../runtime/mobileWatchedController';
import { useMobileWatchedStore } from '../../state/mobileWatchedStore';
import { BottomSheet } from '../feed/BottomSheet';
import { MobileAvatar } from '../MobileAvatar';
import { SettingsFailure } from '../settings/SettingsPrimitives';
import {
    watchedActionFailureKey,
    type MobileWatchedMutualSnapshot
} from './watchedModel';

type MutualState = {
    status: 'idle' | 'loading' | 'ready' | 'error';
    snapshot: MobileWatchedMutualSnapshot | null;
    failure: { message: string; detail: string } | null;
};

const IDLE_STATE: MutualState = {
    status: 'idle',
    snapshot: null,
    failure: null
};

/**
 * 关注玩家的共同好友抽屉。
 *
 * 数据来自 `app__watched_user_mutual_friends_get`（后台 mutual 比对的内存基线）：
 * - 目标是关注玩家时给「我的好友里与 TA 共同的人」；
 * - 目标是好友时给「把 TA 记为共同好友的关注玩家」（双向可见）。
 *
 * 快照只给 id：名字与头像按名册 / 实时档案 / 关注快照解析（解析不到就显示 id，
 * 不合成假名字）。每行带「关注 / 取消关注」切换（`app__watched_users_toggle`，
 * 写到当前确定账号的关注名单）。
 */
export function WatchedMutualSheet({
    open,
    targetUserId,
    targetName,
    onClose
}: {
    open: boolean;
    targetUserId: string;
    targetName: string;
    onClose: () => void;
}) {
    const { t } = useTranslation('mobile');
    const [state, setState] = useState<MutualState>(IDLE_STATE);
    const [reloadToken, setReloadToken] = useState(0);
    const [toggleFailure, setToggleFailure] = useState<{
        message: string;
        detail: string;
    } | null>(null);
    const friendsById = useFriendRosterStore((state_) => state_.friendsById);
    const profilesById = useMobileWatchedStore((state_) => state_.profilesById);
    const watchedRows = useMobileWatchedStore((state_) => state_.rows);
    const pendingUserIds = useMobileWatchedStore(
        (state_) => state_.pendingUserIds
    );

    const watchedNames = useMemo(
        () => new Map(watchedRows.map((row) => [row.userId, row.displayName])),
        [watchedRows]
    );
    const watchedIds = useMemo(
        () => new Set(watchedRows.map((row) => row.userId)),
        [watchedRows]
    );

    useEffect(() => {
        if (!open || !targetUserId) {
            return undefined;
        }
        let cancelled = false;
        setState({ status: 'loading', snapshot: null, failure: null });
        setToggleFailure(null);
        void loadMobileWatchedMutualFriends(targetUserId).then((result) => {
            if (cancelled) {
                return;
            }
            if (result.ok) {
                setState({
                    status: 'ready',
                    snapshot: result.data,
                    failure: null
                });
                return;
            }
            setState({
                status: 'error',
                snapshot: null,
                failure: {
                    message: t(watchedActionFailureKey(result.reason)),
                    detail: result.detail
                }
            });
        });
        return () => {
            cancelled = true;
        };
    }, [open, reloadToken, t, targetUserId]);

    const handleToggle = useCallback(
        async (userId: string, displayName: string) => {
            setToggleFailure(null);
            const result = await toggleMobileWatchedUser({
                userId,
                displayName
            });
            if (!result.ok) {
                setToggleFailure({
                    message: t(watchedActionFailureKey(result.reason)),
                    detail: result.detail
                });
            }
        },
        [t]
    );

    const renderPlayer = useCallback(
        (userId: string) => {
            const friend = friendsById[userId];
            const profile = profilesById[userId];
            const displayName =
                String(friend?.displayName ?? '').trim() ||
                profile?.displayName ||
                watchedNames.get(userId) ||
                userId;
            const iconUrl =
                String(friend?.iconUrl ?? '').trim() || profile?.iconUrl || '';
            const watched = watchedIds.has(userId);
            const pending = pendingUserIds.includes(userId);
            return (
                <div
                    key={userId}
                    className="border-border flex items-center gap-1 rounded-xl border"
                >
                    <Link
                        to={`/friend/${encodeURIComponent(userId)}`}
                        className="mobile-pressable flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl px-3"
                    >
                        <MobileAvatar
                            imageUrl={iconUrl}
                            name={displayName}
                            className="size-9"
                        />
                        <span className="min-w-0 flex-1 truncate text-base">
                            {displayName}
                        </span>
                    </Link>
                    <button
                        type="button"
                        disabled={pending}
                        aria-label={t(
                            watched
                                ? 'watched.mutual.unwatch'
                                : 'watched.mutual.watch',
                            { name: displayName }
                        )}
                        onClick={() => void handleToggle(userId, displayName)}
                        className="border-border text-muted-foreground mr-2 flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        {pending ? <Spinner className="size-4" /> : null}
                        {t(
                            watched
                                ? 'watched.mutual.unwatch'
                                : 'watched.mutual.watch'
                        )}
                    </button>
                </div>
            );
        },
        [
            friendsById,
            handleToggle,
            pendingUserIds,
            profilesById,
            t,
            watchedIds,
            watchedNames
        ]
    );

    const snapshot = state.snapshot;
    const isEmpty =
        state.status === 'ready' &&
        !snapshot?.mutualFriendIds.length &&
        !snapshot?.watchedMutualUserIds.length;

    return (
        <BottomSheet
            open={open}
            title={
                targetName
                    ? `${t('watched.mutual.title')} · ${targetName}`
                    : t('watched.mutual.title')
            }
            closeLabel={t('watched.mutual.close')}
            onClose={onClose}
        >
            <div className="flex flex-col gap-2 px-2 pt-1">
                {toggleFailure ? (
                    <SettingsFailure
                        message={toggleFailure.message}
                        detail={toggleFailure.detail}
                    />
                ) : null}

                {state.status === 'loading' || state.status === 'idle' ? (
                    <p className="text-muted-foreground flex items-center justify-center gap-2 py-6 text-sm">
                        <Spinner className="size-4" />
                        {t('watched.mutual.loading')}
                    </p>
                ) : null}

                {state.status === 'error' ? (
                    <>
                        <SettingsFailure
                            message={
                                state.failure?.message ??
                                t('watched.mutual.failed')
                            }
                            detail={state.failure?.detail}
                        />
                        <button
                            type="button"
                            onClick={() => setReloadToken((token) => token + 1)}
                            className="border-border mx-auto min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                        >
                            {t('common.retry')}
                        </button>
                    </>
                ) : null}

                {isEmpty ? (
                    <div className="flex flex-col items-center gap-1 px-4 py-6 text-center">
                        <p className="text-base font-medium">
                            {t('watched.mutual.empty')}
                        </p>
                        <p className="text-muted-foreground text-sm leading-relaxed">
                            {t('watched.mutual.empty_hint')}
                        </p>
                    </div>
                ) : null}

                {snapshot?.mutualFriendIds.length ? (
                    <section className="flex flex-col gap-2">
                        <h3 className="text-muted-foreground px-1 text-xs font-medium">
                            {t('watched.mutual.friends_section', {
                                count: snapshot.mutualFriendIds.length
                            })}
                        </h3>
                        {snapshot.mutualFriendIds.map(renderPlayer)}
                    </section>
                ) : null}

                {snapshot?.watchedMutualUserIds.length ? (
                    <section className="flex flex-col gap-2">
                        <h3 className="text-muted-foreground px-1 text-xs font-medium">
                            {t('watched.mutual.watched_section', {
                                count: snapshot.watchedMutualUserIds.length
                            })}
                        </h3>
                        {snapshot.watchedMutualUserIds.map(renderPlayer)}
                    </section>
                ) : null}

                {state.status === 'ready' && snapshot ? (
                    <p className="text-muted-foreground px-1 pt-1 text-xs leading-relaxed">
                        {snapshot.lastRefreshedAt
                            ? t('watched.mutual.refreshed_at', {
                                  time: formatCompactDateTime(
                                      snapshot.lastRefreshedAt
                                  )
                              })
                            : t('watched.mutual.never_refreshed')}
                    </p>
                ) : null}
            </div>
        </BottomSheet>
    );
}
