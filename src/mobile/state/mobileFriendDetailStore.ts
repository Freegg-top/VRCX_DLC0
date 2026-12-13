import { create } from 'zustand';

/**
 * 好友资料页的补充数据（远端档案 + 本地简介表）。
 *
 * 名册行只带「最后已知」的事实；资料页再按桌面资料卡的口径补两路只读数据：
 * - `app__vrchat_user_get`（`userProfileRepository.getUserProfile`，带缓存与信任等级折算）；
 * - `app__friend_profile_bio_list`（本地 `{prefix}_profile_bio` 表，桌面好友列表的签名来源）。
 *
 * 两路都可能失败：失败只降级成「显示名册内已有信息」，不把资料页打成错误页。
 */
export type MobileFriendDetailEntry = {
    profileStatus: 'idle' | 'loading' | 'ready' | 'error';
    profile: Record<string, unknown> | null;
    profileFetchedAt: number;
    /** 本地简介表里的条目（没有记录时为 null）。 */
    bio: { bio: string; bioLinks: string[] } | null;
};

type MobileFriendDetailState = {
    entriesById: Record<string, MobileFriendDetailEntry>;
    /** 简介表是按账号整表读的：记下读的是哪个账号、什么时候读的。 */
    bioOwnerUserId: string;
    bioFetchedAt: number;
    setProfileLoading: (userId: string) => void;
    setProfile: (
        userId: string,
        profile: Record<string, unknown> | null
    ) => void;
    setProfileError: (userId: string) => void;
    setBios: (
        ownerUserId: string,
        biosById: Record<string, { bio: string; bioLinks: string[] }>
    ) => void;
    reset: () => void;
};

const EMPTY_ENTRY: MobileFriendDetailEntry = {
    profileStatus: 'idle',
    profile: null,
    profileFetchedAt: 0,
    bio: null
};

const initialState = {
    entriesById: {} as Record<string, MobileFriendDetailEntry>,
    bioOwnerUserId: '',
    bioFetchedAt: 0
};

function patchEntry(
    state: MobileFriendDetailState,
    userId: string,
    patch: Partial<MobileFriendDetailEntry>
): Pick<MobileFriendDetailState, 'entriesById'> {
    const current = state.entriesById[userId] ?? EMPTY_ENTRY;
    return {
        entriesById: {
            ...state.entriesById,
            [userId]: { ...current, ...patch }
        }
    };
}

export const useMobileFriendDetailStore = create<MobileFriendDetailState>(
    (set) => ({
        ...initialState,
        setProfileLoading(userId) {
            set((state) =>
                patchEntry(state, userId, { profileStatus: 'loading' })
            );
        },
        setProfile(userId, profile) {
            set((state) =>
                patchEntry(state, userId, {
                    profileStatus: profile ? 'ready' : 'error',
                    profile,
                    profileFetchedAt: Date.now()
                })
            );
        },
        setProfileError(userId) {
            set((state) =>
                patchEntry(state, userId, {
                    profileStatus: 'error',
                    profileFetchedAt: Date.now()
                })
            );
        },
        setBios(ownerUserId, biosById) {
            set((state) => {
                const entriesById = { ...state.entriesById };
                for (const [userId, bio] of Object.entries(biosById)) {
                    entriesById[userId] = {
                        ...(entriesById[userId] ?? EMPTY_ENTRY),
                        bio
                    };
                }
                return {
                    entriesById,
                    bioOwnerUserId: ownerUserId,
                    bioFetchedAt: Date.now()
                };
            });
        },
        reset() {
            set(initialState);
        }
    })
);
