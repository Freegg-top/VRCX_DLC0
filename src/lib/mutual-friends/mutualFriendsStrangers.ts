import { normalizeExcludedMutualFriendIds } from './mutualFriendsSettings';

export function mutualFriendIdsOf(
    rows: readonly { id?: unknown }[] | null | undefined
): string[] {
    return [
        ...new Set(
            normalizeExcludedMutualFriendIds((rows ?? []).map((row) => row?.id))
        )
    ];
}
