import { resolveActingUserId } from '@/services/actingIdentityService';
import { useRuntimeStore } from '@/state/runtimeStore';

import type { GalleryAuthTarget } from './galleryTypes';

/**
 * 当前请求归属的账号身份。
 *
 * 除了会话账号（userId / endpoint）还带动作身份：聚焦副号时读命令是以副号发出的，
 * 聚焦切换后飞行中的旧响应不能再落到当前视图上，所以新旧目标必须一起比对。
 */
export function getRuntimeAuthTarget(): GalleryAuthTarget {
    const runtimeAuth = useRuntimeStore.getState().auth;
    return {
        userId: runtimeAuth.currentUserId || '',
        endpoint: runtimeAuth.currentUserEndpoint || '',
        actingUserId: resolveActingUserId()
    };
}

export function isRuntimeAuthTarget(authTarget: GalleryAuthTarget) {
    const runtimeAuth = getRuntimeAuthTarget();
    return (
        runtimeAuth.userId === authTarget.userId &&
        runtimeAuth.endpoint === authTarget.endpoint &&
        runtimeAuth.actingUserId === authTarget.actingUserId
    );
}
