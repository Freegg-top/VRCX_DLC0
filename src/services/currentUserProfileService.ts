import userProfileRepository from '@/repositories/userProfileRepository';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import { DEFAULT_VRCHAT_API_ENDPOINT } from '@/shared/vrchatEndpoint';

import { recordUserProfile } from './userFactAccessService';

type UpdateCurrentUserInput = Parameters<
    typeof userProfileRepository.updateCurrentUser
>[0];
type CurrentUserTagsInput = Parameters<
    typeof userProfileRepository.addCurrentUserTags
>[0];
type CurrentUserProfile = Awaited<
    ReturnType<typeof userProfileRepository.updateCurrentUser>
>;

function recordCurrentUserProfile(profile: CurrentUserProfile): void {
    recordUserProfile(profile, {
        endpoint: DEFAULT_VRCHAT_API_ENDPOINT,
        source: 'currentUser',
        isCurrentUser: true
    });
}

async function updateCurrentUser(
    input: UpdateCurrentUserInput
): Promise<CurrentUserProfile> {
    // 聚合态只读：改自己的状态 / 签名 / 资料必须以某个账号的身份执行。
    throwIfAccountBoundActionLocked();
    const profile = await userProfileRepository.updateCurrentUser(input);
    // 切身份（聚焦副号）时不写主会话的 currentUser 事实：副号资料不能被标成
    // 「当前用户」，否则好友 / Feed 的自我判定会被污染。副行由 presence 轮询刷新。
    if (!input.actingUserId) {
        recordCurrentUserProfile(profile);
    }
    return profile;
}

async function addCurrentUserTags(
    input: CurrentUserTagsInput
): Promise<CurrentUserProfile> {
    const profile = await userProfileRepository.addCurrentUserTags(input);
    recordCurrentUserProfile(profile);
    return profile;
}

async function removeCurrentUserTags(
    input: CurrentUserTagsInput
): Promise<CurrentUserProfile> {
    const profile = await userProfileRepository.removeCurrentUserTags(input);
    recordCurrentUserProfile(profile);
    return profile;
}

const currentUserProfileService = Object.freeze({
    updateCurrentUser,
    addCurrentUserTags,
    removeCurrentUserTags
});

export default currentUserProfileService;
