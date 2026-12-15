import type { UserProfileEntity } from '@/domain/entities/user';
import type { InventoryItemRecord } from '@/repositories/vrchatMediaRepository';
import {
    profileBackgroundAssetUrl,
    profileBackgroundFileList
} from '@/shared/constants/profileBackgrounds';
import { isRecord } from '@/shared/utils/record';

import type {
    UserDialogProfileRecord,
    UserDialogProfileSnapshot
} from './userDialogProfileTypes';

const PROFILE_ENDPOINT_FIELDS = [
    'ageVerificationStatus',
    'ageVerified',
    'backgroundGradientBottom',
    'backgroundGradientTop',
    'backgroundTemplateId',
    'backgroundTextureId',
    'backgroundType',
    'badges',
    'bannerColor',
    'bannerCustomUrl',
    'bannerType',
    'bannerUrl',
    'bio',
    'bioLinks',
    'hasVrcPlus',
    'iconFrame',
    'iconType',
    'iconUrl',
    'isEconomyCreator',
    'nameplateEffect',
    'profileEffect',
    'pronouns',
    // 老版从公开档案（`profile/{userId}`）读这三个主题色；用户资料对象里没有，
    // 不并进来的话 `resolveProfileThemeColors` 永远拿不到值。
    'themeButtonColor',
    'themeIconColor',
    'themeId',
    'themeSubtextColor',
    'themes',
    'userIcon'
] as const satisfies readonly (keyof UserProfileEntity)[];

type ProfileEndpointField = (typeof PROFILE_ENDPOINT_FIELDS)[number];

export const PROFILE_DECORATION_SLOTS = [
    'iconFrame',
    'profileEffect',
    'nameplateEffect'
] as const;

export type ProfileDecorationSlot = (typeof PROFILE_DECORATION_SLOTS)[number];

export type UserDialogProfileAppearance = Partial<
    Record<ProfileDecorationSlot, InventoryItemRecord>
>;

export type UserDialogProfileAppearanceVisibility = {
    profileBackground: boolean;
    avatarFrame: boolean;
    profileEffect: boolean;
    nameplateEffect: boolean;
};

export type UserDialogProfileAppearanceOverride =
    | {
          action: 'equip';
          item: InventoryItemRecord;
          templateId: string;
      }
    | { action: 'unequip' };

export type UserDialogProfileAppearanceOverrides = Partial<
    Record<ProfileDecorationSlot, UserDialogProfileAppearanceOverride>
>;

type ProfileDecorationAssetUrls = {
    animatedUrl: string;
    staticUrl: string;
};

function normalizeText(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

export function mergeUserDialogProfileAppearance(
    user: UserDialogProfileSnapshot,
    appearance: unknown,
    targetUserId: string
): UserDialogProfileSnapshot {
    if (!user || !isRecord(appearance)) {
        return user;
    }

    const responseUserId = normalizeText(appearance.id);
    if (responseUserId && responseUserId !== normalizeText(targetUserId)) {
        return user;
    }

    return applyProfileEndpointFields(user, appearance, (field) =>
        Object.prototype.hasOwnProperty.call(appearance, field)
    );
}

export function preserveUserDialogProfileAppearance(
    user: UserDialogProfileSnapshot,
    previousUser: UserDialogProfileSnapshot
): UserDialogProfileSnapshot {
    if (!user || !previousUser) {
        return user;
    }

    return applyProfileEndpointFields(
        user,
        previousUser,
        (field) =>
            !Object.prototype.hasOwnProperty.call(user, field) &&
            Object.prototype.hasOwnProperty.call(previousUser, field)
    );
}

export function retainUserDialogProfileAppearance(
    user: UserDialogProfileSnapshot,
    previousUser: UserDialogProfileSnapshot
): UserDialogProfileSnapshot {
    if (!user || !previousUser) {
        return user;
    }

    return applyProfileEndpointFields(user, previousUser, (field) =>
        Object.prototype.hasOwnProperty.call(previousUser, field)
    );
}

function applyProfileEndpointFields(
    user: UserDialogProfileRecord,
    source: Record<string, unknown>,
    shouldCopy: (field: ProfileEndpointField) => boolean
): UserDialogProfileRecord {
    const patch: Record<string, unknown> = {};
    for (const field of PROFILE_ENDPOINT_FIELDS) {
        if (shouldCopy(field)) {
            patch[field] = source[field];
        }
    }
    return Object.keys(patch).length ? { ...user, ...patch } : user;
}

export function applyUserDialogProfileAppearanceOverrides(
    appearance: UserDialogProfileAppearance,
    overrides: UserDialogProfileAppearanceOverrides
): UserDialogProfileAppearance {
    let nextAppearance = appearance;
    for (const slot of PROFILE_DECORATION_SLOTS) {
        const override = overrides[slot];
        if (!override) {
            continue;
        }
        if (
            override.action === 'equip' &&
            override.templateId &&
            appearance[slot]?.id === override.templateId
        ) {
            continue;
        }
        if (nextAppearance === appearance) {
            nextAppearance = { ...appearance };
        }
        if (override.action === 'equip') {
            nextAppearance[slot] = override.item;
        } else {
            delete nextAppearance[slot];
        }
    }
    return nextAppearance;
}

export function normalizeProfileAppearanceColor(value: unknown): string {
    const color = normalizeText(value).replace(/^#/, '');
    return /^[\da-f]{6}$/i.test(color) ? `#${color.toLowerCase()}` : '';
}

export function resolveUserDialogBackgroundTextureUrl(
    profile: UserDialogProfileRecord
): string {
    const fileName =
        profileBackgroundFileList[normalizeText(profile.backgroundTextureId)];
    return fileName ? `${profileBackgroundAssetUrl}${fileName}` : '';
}

export function resolveUserDialogBannerUrl(
    profile: UserDialogProfileRecord
): string {
    const bannerType = normalizeText(profile.bannerType);
    if (bannerType === 'color') {
        return '';
    }
    if (bannerType === 'avatarBanner') {
        return (
            normalizeText(profile.bannerUrl) ||
            normalizeText(profile.currentAvatarImageUrl)
        );
    }
    return (
        normalizeText(profile.bannerUrl) ||
        normalizeText(profile.bannerCustomUrl)
    );
}

export function resolveUserDialogBannerColor(
    profile: UserDialogProfileRecord
): string {
    const color = normalizeText(profile.bannerColor);
    return normalizeText(profile.bannerType) === 'color' &&
        /^[0-9a-f]{6}$/i.test(color)
        ? `#${color}`
        : '';
}

export function resolveProfileDecorationAssetUrls(
    item: InventoryItemRecord | null | undefined
): ProfileDecorationAssetUrls {
    const assets = Array.isArray(item?.metadata?.assets)
        ? item.metadata.assets
        : [];
    const assetUrl = (type: string) =>
        normalizeText(assets.find((asset) => asset.type === type)?.url);

    return {
        animatedUrl: assetUrl('mainAnimation'),
        staticUrl: assetUrl('base')
    };
}
