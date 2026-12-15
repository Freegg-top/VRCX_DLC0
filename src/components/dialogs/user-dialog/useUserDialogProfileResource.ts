import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useMergedFriendRoster } from '@/components/accounts/useMergedFriendRoster';
import {
    isSecondaryRosterRow,
    type FriendRecord
} from '@/domain/friends/types';
import userProfileRepository from '@/repositories/userProfileRepository';
import { enrichEntityDialogHistory } from '@/services/dialogService';
import { mergeCurrentUserPresenceFields } from '@/shared/utils/currentUserPresence';
import { useFriendRosterStore } from '@/state/friendRosterStore';

import {
    getCurrentAvatarDetails,
    mergeCurrentAvatarProfile,
    mergeCurrentUserAvatarFields,
    normalizedAvatarName,
    shouldHydrateCurrentAvatar
} from './userDialogCurrentAvatar';
import {
    mergeUserDialogProfileAppearance,
    preserveUserDialogProfileAppearance,
    retainUserDialogProfileAppearance
} from './userDialogProfileAppearance';
import {
    mergeActivityTimestampsIntoProfile,
    mergeLocalSnapshotIntoProfile,
    mergeSnapshotIntoCurrentProfile,
    normalizeTargetSnapshot,
    overlayFriendPresence,
    preserveProfileIdentity,
    previousTargetProfile,
    profileMatchesTarget,
    stripSyntheticSnapshotDefaults
} from './userDialogProfileSnapshot';
import type {
    ActiveUserTarget,
    UserDialogProfileLoadStatus,
    UserDialogProfileSnapshot,
    UseUserDialogProfileResourceInput
} from './userDialogProfileTypes';
import { normalizeUserId } from './userProfileFields';

/**
 * 合并名册行 → `overlayFriendPresence` 吃的行形状。
 *
 * 合并名册的行（主账号富行 / 副账号合成行）字段名与主名册一致，`$presence` 与
 * `status` 都在行上，**不需要改名**；只有一处要适配：
 *
 * - 主账号行：原样透传（`$presence` + `status` 都盖到档案上，与今天一致 ——
 *   它的 `status` 来自实时投影，比按需拉到的远端档案准）。
 * - 副账号合成行：只交出 `$presence`。它的 `status` 来自落库快照 / 第二通道，
 *   按 `SECONDARY_SNAPSHOT_DEFERRED_FIELDS` 的约定只能当开场值（远端有值就以
 *   远端为准），整块覆盖会把资料卡刚拉到的状态压回旧值。行里的在场则必须盖
 *   上去 —— 资料卡的在场要跟列表显示的那一份一致。
 *
 * 刻意不改 `overlayFriendPresence` 本身的语义（它只有这一处消费方，但语义由
 * `userDialogProfileSnapshot` 统一维护）。
 */
function friendPresenceOverlayOf(row: FriendRecord): Record<string, unknown> {
    return isSecondaryRosterRow(row) ? { $presence: row.$presence } : row;
}

export type { UserDialogProfileRecord } from './userDialogProfileTypes';
export {
    mergeLocalSnapshotIntoProfile,
    mergeUserDialogLocalSnapshot
} from './userDialogProfileSnapshot';

export function useUserDialogProfileResource({
    activitySnapshot = null,
    currentEndpoint,
    currentUserSnapshot,
    isFriend = false,
    isTargetCurrentUser,
    localSnapshot,
    normalizedUserId,
    updateEntityDialogMetadata
}: UseUserDialogProfileResourceInput) {
    const normalizedLocalSnapshot = useMemo(
        () => normalizeTargetSnapshot(localSnapshot, normalizedUserId),
        [localSnapshot, normalizedUserId]
    );
    const currentUserPresenceSnapshot = useMemo(
        () =>
            normalizeTargetSnapshot(currentUserSnapshot, normalizedUserId, {
                allowMissingId: false
            }),
        [currentUserSnapshot, normalizedUserId]
    );
    const normalizedActivitySnapshot = useMemo(
        () => normalizeTargetSnapshot(activitySnapshot, normalizedUserId),
        [activitySnapshot, normalizedUserId]
    );
    const localSnapshotRef = useRef(normalizedLocalSnapshot);
    const activitySnapshotRef = useRef(normalizedActivitySnapshot);
    const avatarHydrationKeyRef = useRef('');
    const [baseProfile, setBaseProfile] = useState<UserDialogProfileSnapshot>(
        () => normalizedLocalSnapshot
    );
    const activeBaseProfile = useMemo(
        () =>
            profileMatchesTarget(baseProfile, normalizedUserId)
                ? baseProfile
                : normalizedLocalSnapshot,
        [baseProfile, normalizedLocalSnapshot, normalizedUserId]
    );
    const activeRosterUserId = useFriendRosterStore(
        (state) => state.currentUserId
    );
    const activeRosterFriendsById = useFriendRosterStore(
        (state) => state.friendsById
    );
    const activeRosterOnlineIds = useFriendRosterStore(
        (state) => state.onlineIds
    );
    const activeRosterActiveIds = useFriendRosterStore(
        (state) => state.activeIds
    );
    const activeRosterOfflineIds = useFriendRosterStore(
        (state) => state.offlineIds
    );
    const activeRosterOrderedIds = useFriendRosterStore(
        (state) => state.orderedFriendIds
    );
    // 好友在场一律读**合并名册**（多账号合流）：仅副账号的好友在主名册里没有行，
    // 主名册也看不到多账号共有好友里更准的那一份。活跃账号的富行原引用透传，
    // 所以单账号 / 聚焦活跃账号时与今天完全一致。
    const mergedRoster = useMergedFriendRoster({
        activeUserId: activeRosterUserId,
        friendsById: activeRosterFriendsById,
        onlineIds: activeRosterOnlineIds,
        activeIds: activeRosterActiveIds,
        offlineIds: activeRosterOfflineIds,
        orderedFriendIds: activeRosterOrderedIds
    });
    const mergedRosterRow = mergedRoster.friendsById[normalizedUserId] || null;
    const activeRosterRow = activeRosterFriendsById[normalizedUserId] || null;
    const friendPresenceSource = useMemo(() => {
        // 自账号走它自己的 current-user presence：名册行不能盖它。
        if (isTargetCurrentUser) {
            return null;
        }
        // 聚焦某个副账号时合并名册只有该账号的行：主账号好友回退主名册行，
        // 保持今天的行为（合流 / 单账号视角下这份回退永远用不上 —— 主名册的行
        // 一定在合并名册里）。非好友两边都没有行 → 不硬造，保持未知。
        const row = mergedRosterRow || activeRosterRow;
        return row ? friendPresenceOverlayOf(row) : null;
    }, [activeRosterRow, isTargetCurrentUser, mergedRosterRow]);
    const profile = useMemo(() => {
        const base =
            isTargetCurrentUser && activeBaseProfile
                ? mergeCurrentUserPresenceFields(
                      activeBaseProfile,
                      currentUserPresenceSnapshot
                  )
                : activeBaseProfile;
        return overlayFriendPresence(base, friendPresenceSource);
    }, [
        activeBaseProfile,
        currentUserPresenceSnapshot,
        isTargetCurrentUser,
        friendPresenceSource
    ]);
    const profileRef = useRef(profile);
    const currentAvatar = normalizeUserId(profile?.currentAvatar);
    const currentAvatarImageUrl =
        normalizedAvatarName(profile?.currentAvatarImageUrl) ||
        normalizedAvatarName(profile?.currentAvatarThumbnailImageUrl);
    const currentAvatarShouldHydrate = shouldHydrateCurrentAvatar(profile);
    const [loadStatus, setLoadStatus] = useState<UserDialogProfileLoadStatus>(
        normalizedUserId ? 'running' : 'idle'
    );
    const [reloadToken, setReloadToken] = useState(0);
    const [detail, setDetail] = useState('');
    const activeUserTargetRef = useRef<ActiveUserTarget>({
        userId: normalizedUserId,
        endpoint: currentEndpoint
    });

    useLayoutEffect(() => {
        localSnapshotRef.current = normalizedLocalSnapshot;
        activitySnapshotRef.current = normalizedActivitySnapshot;
        profileRef.current = profile;
        activeUserTargetRef.current.userId = normalizedUserId;
        activeUserTargetRef.current.endpoint = currentEndpoint;
    });

    const effectiveLoadStatus =
        normalizedUserId && !profile && loadStatus !== 'error'
            ? 'running'
            : loadStatus;

    useEffect(() => {
        if (normalizedLocalSnapshot) {
            setBaseProfile((currentProfile) =>
                mergeSnapshotIntoCurrentProfile({
                    currentProfile,
                    isTargetCurrentUser,
                    snapshot: normalizedLocalSnapshot,
                    targetUserId: normalizedUserId
                })
            );
        } else if (!normalizedUserId) {
            setBaseProfile(null);
        }
    }, [isTargetCurrentUser, normalizedLocalSnapshot, normalizedUserId]);

    useEffect(() => {
        const title = normalizeUserId(
            profile?.displayName || profile?.username
        );
        if (!profile?.id || !title) {
            return;
        }
        updateEntityDialogMetadata({
            kind: 'user',
            entityId: profile.id,
            title
        });
        enrichEntityDialogHistory({
            kind: 'user',
            entityId: profile.id,
            title,
            imageUrl: profile.iconUrl
        });
    }, [
        profile?.displayName,
        profile?.iconUrl,
        profile?.id,
        profile?.username,
        updateEntityDialogMetadata
    ]);

    useEffect(() => {
        let active = true;

        if (!normalizedUserId) {
            setBaseProfile(null);
            setLoadStatus('error');
            setDetail('No user id was provided for this dialog.');
            return () => {
                active = false;
            };
        }

        const snapshot = localSnapshotRef.current;
        setBaseProfile((currentProfile) =>
            mergeSnapshotIntoCurrentProfile({
                currentProfile,
                isTargetCurrentUser,
                snapshot,
                targetUserId: normalizedUserId
            })
        );
        setLoadStatus('running');
        setDetail('');

        // 公开档案 `profile/{id}`：背景（渐变 / 贴图）与 VRC+ 装扮字段只在这里，
        // `users/{id}` 的返回体里没有。合并进资料页用的那份 profile 记录，背景解析器
        // 读的就是它；失败 / 无权限 / 字段缺失一律静默（不画背景，不报错）。
        //
        // 合并不挂在 `users/{id}` 的 promise 上：档案先到就立刻画背景，远端档案后到时
        // 再补一次（`preserve` / `retain` 会把已有的装扮字段带过去），两条时序都不丢。
        let appearanceProfile: unknown = null;
        const applyAppearanceProfile = () => {
            if (!active || !appearanceProfile) {
                return;
            }
            setBaseProfile((currentProfile) => {
                const targetProfile = previousTargetProfile(
                    currentProfile,
                    normalizedUserId
                );
                if (!targetProfile) {
                    return currentProfile;
                }
                return preserveProfileIdentity(
                    currentProfile,
                    mergeUserDialogProfileAppearance(
                        targetProfile,
                        appearanceProfile,
                        normalizedUserId
                    ),
                    normalizedUserId
                );
            });
        };

        userProfileRepository
            .getUserAppearanceProfile({
                userId: normalizedUserId,
                asSelf: isTargetCurrentUser
            })
            .catch(() => null)
            .then((resolved) => {
                appearanceProfile = resolved;
                applyAppearanceProfile();
            });

        const friendStatusRequest = isTargetCurrentUser
            ? Promise.resolve(null)
            : userProfileRepository
                  .getFriendStatus({ userId: normalizedUserId })
                  .catch(() => null);

        Promise.all([
            userProfileRepository.getUserProfile({
                userId: normalizedUserId,
                force: isTargetCurrentUser || reloadToken > 0,
                dialog: true,
                isFriend
            }),
            friendStatusRequest
        ])
            .then(([nextProfile, friendStatus]) => {
                if (!active) {
                    return;
                }
                const remoteProfile = {
                    ...stripSyntheticSnapshotDefaults(nextProfile, {}),
                    ...friendStatus
                };

                setBaseProfile((currentProfile) =>
                    preserveProfileIdentity(
                        currentProfile,
                        mergeActivityTimestampsIntoProfile(
                            (() => {
                                const previousProfile = previousTargetProfile(
                                    currentProfile,
                                    normalizedUserId
                                );
                                return isTargetCurrentUser
                                    ? retainUserDialogProfileAppearance(
                                          mergeCurrentUserAvatarFields(
                                              mergeCurrentUserPresenceFields(
                                                  remoteProfile,
                                                  previousProfile
                                              ),
                                              previousProfile
                                          ),
                                          previousProfile
                                      )
                                    : preserveUserDialogProfileAppearance(
                                          mergeLocalSnapshotIntoProfile(
                                              localSnapshotRef.current,
                                              remoteProfile
                                          ),
                                          previousProfile
                                      );
                            })(),
                            activitySnapshotRef.current
                        ),
                        normalizedUserId
                    )
                );
                setLoadStatus('ready');
                // 档案先于 `users/{id}` 到、当时又还没有可合并的目标记录 → 这里补一次。
                applyAppearanceProfile();
            })
            .catch((error: unknown) => {
                if (!active) {
                    return;
                }

                const fallbackSnapshot = localSnapshotRef.current;
                if (fallbackSnapshot) {
                    setBaseProfile((currentProfile) =>
                        mergeSnapshotIntoCurrentProfile({
                            currentProfile,
                            isTargetCurrentUser,
                            snapshot: fallbackSnapshot,
                            targetUserId: normalizedUserId
                        })
                    );
                    setLoadStatus('ready');
                    setDetail(
                        error instanceof Error
                            ? error.message
                            : 'Failed to refresh the remote user snapshot.'
                    );
                    // `users/{id}` 失败但本地快照还在：背景仍然按 `profile/{id}` 画。
                    applyAppearanceProfile();
                    return;
                }

                setBaseProfile(null);
                setLoadStatus('error');
                setDetail(
                    error instanceof Error
                        ? error.message
                        : 'Failed to load the user profile.'
                );
            });

        return () => {
            active = false;
        };
    }, [
        currentEndpoint,
        isFriend,
        isTargetCurrentUser,
        normalizedUserId,
        reloadToken
    ]);

    useEffect(() => {
        if (!isTargetCurrentUser || !currentAvatarShouldHydrate) {
            return undefined;
        }

        const hydrationKey = `${currentEndpoint || ''}\u0000${normalizedUserId || ''}\u0000${currentAvatar}\u0000${currentAvatarImageUrl}\u0000${reloadToken}`;
        if (avatarHydrationKeyRef.current === hydrationKey) {
            return undefined;
        }
        avatarHydrationKeyRef.current = hydrationKey;

        let active = true;
        getCurrentAvatarDetails({
            avatarId: currentAvatar,
            currentUserId: normalizedUserId,
            profile: profileRef.current
        })
            .then((avatar) => {
                if (!active) {
                    return;
                }
                setBaseProfile((currentProfile) =>
                    preserveProfileIdentity(
                        currentProfile,
                        mergeCurrentAvatarProfile(
                            previousTargetProfile(
                                currentProfile,
                                normalizedUserId
                            ) || profileRef.current,
                            avatar
                        ),
                        normalizedUserId
                    )
                );
            })
            .catch(() => {});

        return () => {
            active = false;
            if (avatarHydrationKeyRef.current === hydrationKey) {
                avatarHydrationKeyRef.current = '';
            }
        };
    }, [
        currentEndpoint,
        currentAvatar,
        currentAvatarImageUrl,
        currentAvatarShouldHydrate,
        isTargetCurrentUser,
        normalizedUserId,
        reloadToken
    ]);

    function refreshProfile() {
        setReloadToken((value) => value + 1);
    }

    return {
        activeUserTargetRef,
        baseProfile: activeBaseProfile,
        detail,
        loadStatus: effectiveLoadStatus,
        profile,
        refreshProfile,
        reloadToken,
        setBaseProfile
    };
}
