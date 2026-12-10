import type { LoadStatus } from '../shared/types';
import type { PresenceEntry, PresenceView } from './presence';

export type FriendRosterBucket = 'online' | 'active' | 'offline';
type FriendRosterLoadStatus = LoadStatus;

export const FRIEND_PROFILE_STRING_FIELDS = [
    'ageVerificationStatus',
    'bannerColor',
    'bannerType',
    'bannerUrl',
    'discordId',
    'friendKey',
    'iconFrame',
    'iconUrl',
    'nameplateEffect',
    'profileEffect',
    'status',
    'statusDescription'
] as const;

export const FRIEND_PROFILE_BOOLEAN_FIELDS = [
    'ageVerified',
    'allowAvatarCopying'
] as const;

export type FriendProfileFields = Partial<
    Record<(typeof FRIEND_PROFILE_STRING_FIELDS)[number], string | null>
> &
    Partial<Record<(typeof FRIEND_PROFILE_BOOLEAN_FIELDS)[number], boolean>> & {
        badges?: unknown[];
    };

/**
 * 合成行标记：这条好友行由合并名册从「非活跃账号的名册」合成
 * （落库快照 / 第二通道补丁），不是活跃账号的实时名册行。
 *
 * 消费方（资料卡）据此把行里的状态 / 签名当「初始值」而不是权威值：
 * 落库快照可能比按需拉到的远端档案旧，不能让它把远端压回旧值。
 */
export const SECONDARY_ROSTER_ROW_FLAG = '$secondaryRosterRow';

/** 判定一条好友行 / 资料卡种子是否来自非活跃账号名册。 */
export function isSecondaryRosterRow(value: unknown): boolean {
    return (
        typeof value === 'object' &&
        value !== null &&
        (value as Record<string, unknown>)[SECONDARY_ROSTER_ROW_FLAG] === true
    );
}

export type FriendRecordInput = Record<string, unknown> & {
    id?: string;
    userId?: string;
    user_id?: string;
    displayName?: string;
    username?: string;
    tags?: string[];
    developerType?: string;
    platform?: string;
    last_platform?: string;
    lastPlatform?: string;
    $trustLevel?: string;
    $friendNumber?: number;
    $trustClass?: string;
    $trustSortNum?: number;
    $isModerator?: boolean;
    $isTroll?: boolean;
    $isProbableTroll?: boolean;
    $platform?: string;
    $profileSource?: string;
    $presence?: PresenceView;
};

export type FriendRecord = FriendRecordInput &
    FriendProfileFields & {
        id: string;
        displayName: string;
        tags: string[];
        $presence: PresenceView;
        $trustLevel: string;
        $friendNumber: number;
        $trustClass: string;
        $trustSortNum: number;
        $isModerator: boolean;
        $isTroll: boolean;
        $isProbableTroll: boolean;
        $platform: string;
    };

export type FriendRosterById = Record<string, FriendRecord>;
export type FriendRosterInputById = Record<string, FriendRecordInput>;

export type FriendRosterOrdering = {
    onlineIds: string[];
    activeIds: string[];
    offlineIds: string[];
    orderedFriendIds: string[];
};

type FriendRosterSnapshot = FriendRosterOrdering & {
    currentUserId: string | null;
    friendsById: FriendRosterById;
    detail?: string;
};

export type FriendPresenceById = Record<string, PresenceEntry>;

export type FriendRosterSnapshotInput = {
    currentUserId?: string | null;
    friendsById?: FriendRosterInputById | null;
    presenceById?: FriendPresenceById | null;
    generation?: number | null;
    detail?: string;
};

export type FriendPatchEntry = {
    userId?: string;
    patch?: FriendRecordInput | null;
    presence?: PresenceEntry;
    generation?: number;
};

export type FriendRosterState = FriendRosterSnapshot & {
    presenceRevById: Record<string, number>;
    presenceGeneration: number | null;
    loadStatus: FriendRosterLoadStatus;
    detail: string;
    lastLoadedAt: string | null;
};

export type FriendRosterStore = FriendRosterState & {
    setRosterLoading(currentUserId: string, detail?: string): void;
    setRosterReady(detail?: string): void;
    setRosterSnapshot(snapshot: FriendRosterSnapshotInput): void;
    setRosterError(detail: string): void;
    applyFriendPatch(entry: FriendPatchEntry & { detail?: string }): void;
    applyFriendPatches(patches?: FriendPatchEntry[], detail?: string): void;
    removeFriend(userId: string, detail?: string): void;
    resetRoster(): void;
};
