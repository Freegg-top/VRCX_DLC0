import type { TFunction } from 'i18next';

import { userStatusDotClassName } from '@/domain/friends/presence';
import type { FriendRecord } from '@/domain/friends/types';

import type { MobileFriendDetailEntry } from '../../state/mobileFriendDetailStore';
import { resolveFriendStatusLabelKey } from '../FriendRow';
import {
    formatFriendDuration,
    formatTimestamp,
    localizePlatform,
    localizeTrustLevel,
    resolveFriendSince,
    resolveProfileStatusLabelKey
} from '../friends/friendFormatters';

/**
 * 资料摘要 + 资料页签共用的只读视图模型（纯函数）。
 *
 * 好友（名册行 + 远端档案补全）与非好友（只有远端档案）共用同一组字段，
 * 非好友没有的字段（好友编号 / 好友时长）留空串，界面据此不画那一行。
 */

export type ProfileDetailView = {
    avatarUrl: string;
    displayName: string;
    username: string;
    statusDotClassName: string;
    statusLabel: string;
    statusMessage: string;
    platform: string;
    trustLevel: string;
    friendNumber: string;
    dateJoined: string;
    lastActivity: string;
    lastLogin: string;
    lastMobile: string;
    friendDuration: string;
    ageVerified: string;
    allowAvatarCopying: string;
    bio: string;
    bioLinks: string[];
};

function textValue(value: unknown): string {
    return String(value ?? '').trim();
}

function boolText(value: unknown, t: TFunction<'mobile'>): string {
    if (typeof value !== 'boolean') {
        return '';
    }
    return t(value ? 'friends.detail_yes' : 'friends.detail_no');
}

function bioLinksOf(
    profile: Record<string, unknown> | null | undefined,
    fallback: { bioLinks: string[] } | null
): string[] {
    const source = Array.isArray(profile?.bioLinks)
        ? profile?.bioLinks
        : (fallback?.bioLinks ?? []);
    return (Array.isArray(source) ? source : [])
        .map((link) => textValue(link))
        .filter(Boolean);
}

export function buildFriendDetailView(
    friend: FriendRecord,
    detail: MobileFriendDetailEntry,
    locale: string,
    t: TFunction<'mobile'>
): ProfileDetailView {
    const profile = detail.profile;
    const friendNumber = Number(friend.$friendNumber ?? 0);
    const bioLinks = bioLinksOf(profile, detail.bio);

    return {
        avatarUrl: textValue(friend.iconUrl),
        displayName: friend.displayName,
        username: textValue(friend.username),
        statusDotClassName: userStatusDotClassName(friend),
        statusLabel: t(resolveFriendStatusLabelKey(friend)),
        statusMessage: textValue(friend.statusDescription),
        platform: localizePlatform(friend.$platform, t),
        trustLevel: localizeTrustLevel(
            profile?.$trustLevel ?? friend.$trustLevel,
            t
        ),
        friendNumber: friendNumber > 0 ? String(friendNumber) : '',
        dateJoined: formatTimestamp(
            profile?.date_joined ?? friend.date_joined,
            locale
        ),
        lastActivity: formatTimestamp(
            profile?.last_activity ?? friend.last_activity,
            locale
        ),
        lastLogin: formatTimestamp(
            profile?.last_login ?? friend.last_login,
            locale
        ),
        lastMobile: formatTimestamp(
            profile?.last_mobile ?? friend.last_mobile,
            locale
        ),
        friendDuration: formatFriendDuration(resolveFriendSince(profile), t),
        ageVerified: boolText(profile?.ageVerified ?? friend.ageVerified, t),
        allowAvatarCopying: boolText(
            profile?.allowAvatarCopying ?? friend.allowAvatarCopying,
            t
        ),
        bio: textValue(profile?.bio) || textValue(detail.bio?.bio),
        bioLinks
    };
}

export function buildProfileDetailView(
    userId: string,
    detail: MobileFriendDetailEntry,
    locale: string,
    t: TFunction<'mobile'>
): ProfileDetailView {
    const profile = detail.profile ?? {};
    const bioLinks = bioLinksOf(profile, null);

    return {
        avatarUrl:
            textValue(profile.iconUrl) ||
            textValue(profile.currentAvatarThumbnailImageUrl),
        displayName:
            textValue(profile.displayName) ||
            textValue(profile.username) ||
            userId,
        username: textValue(profile.username),
        statusDotClassName: userStatusDotClassName(profile),
        statusLabel: t(resolveProfileStatusLabelKey(profile)),
        statusMessage: textValue(profile.statusDescription),
        platform: localizePlatform(profile.$platform, t),
        trustLevel: localizeTrustLevel(profile.$trustLevel, t),
        // 非好友没有好友编号 / 好友时长：没有可执行的动作，也不显示不存在的字段。
        friendNumber: '',
        dateJoined: formatTimestamp(profile.date_joined, locale),
        lastActivity: formatTimestamp(profile.last_activity, locale),
        lastLogin: formatTimestamp(profile.last_login, locale),
        lastMobile: formatTimestamp(profile.last_mobile, locale),
        friendDuration: '',
        ageVerified: boolText(profile.ageVerified, t),
        allowAvatarCopying: boolText(profile.allowAvatarCopying, t),
        bio: textValue(profile.bio),
        bioLinks
    };
}
