import type { PresenceView } from '@/domain/friends/presence';
import { parseLocation } from '@/shared/utils/location';

export function onlinePresence(
    tag = 'wrld_friend:123',
    platform = 'standalonewindows',
    onlineSinceMs: number | null = null,
    onlineSinceLowerBound = false
): PresenceView {
    return {
        kind: 'online',
        place: { location: parseLocation(tag), travelingTo: null },
        platform,
        onlineSinceMs,
        // 后端口径：起点确切时不输出这个字段。
        ...(onlineSinceLowerBound ? { onlineSinceLowerBound: true } : {})
    };
}

export function travelingPresence(destination = ''): PresenceView {
    return {
        kind: 'online',
        place: {
            location: parseLocation('traveling'),
            travelingTo: destination ? parseLocation(destination) : null
        },
        platform: 'standalonewindows',
        onlineSinceMs: null
    };
}

export function pendingPresence(tag = 'wrld_friend:123'): PresenceView {
    return {
        kind: 'pendingOffline',
        place: { location: parseLocation(tag), travelingTo: null },
        platform: 'standalonewindows',
        onlineSinceMs: null,
        target: 'offline',
        deadlineMs: 0
    };
}

export function activePresence(platform = 'web'): PresenceView {
    return { kind: 'active', platform };
}

export const offlinePresence: PresenceView = { kind: 'offline', sinceMs: null };
