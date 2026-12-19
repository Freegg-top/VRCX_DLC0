// 我的 VRChat 身份（加入 / 创建群组频道时随请求上报）：用户 ID、昵称、头像。
//
// 与临时频道的 `readChannelIdentity` 同一套取法，只是群组频道自己再取一遍，
// 免得界面静态依赖频道控制器。

import { useRuntimeStore } from '@/state/runtimeStore';

export type GroupChannelIdentity = {
    userId: string;
    displayName: string;
    avatarUrl: string;
};

export function readGroupChannelIdentity(): GroupChannelIdentity | null {
    const auth = useRuntimeStore.getState().auth;
    const userId = String(auth.currentUserId || '').trim();
    if (!userId) {
        return null;
    }
    const snapshot = auth.currentUserSnapshot;
    const displayName =
        String(
            auth.currentUserDisplayName || snapshot?.displayName || ''
        ).trim() || userId;
    const avatarUrl = String(
        snapshot?.currentAvatarThumbnailImageUrl ||
            snapshot?.profilePicOverride ||
            snapshot?.iconUrl ||
            snapshot?.userIcon ||
            ''
    ).trim();
    return { userId, displayName, avatarUrl };
}
