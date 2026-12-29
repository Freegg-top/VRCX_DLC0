import type { PresenceEntry, PresenceView } from '@/domain/friends/presence';
import type { FriendRosterInputById } from '@/domain/friends/types';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import { useMobileAuthStore } from '../state/mobileAuthStore';

/**
 * 预览用假数据。
 *
 * 只在 `VRCX_0_MOBILE_PREVIEW_MOCK=1` 构建 + URL 带 `?mock` 时生效：
 * 不连后端，直接往渲染镜像里灌一份 1500 行的好友名册，用来在本地浏览器里
 * 核对虚拟滚动、分组与触控尺寸。正式 APK 的构建不带这个开关，这段代码会被摇掉。
 */

const MOCK_FRIEND_COUNT = 1500;
const MOCK_CURRENT_USER_ID = 'usr_preview_self';

function mockAvatarDataUri(index: number): string {
    const hue = (index * 37) % 360;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="88" height="88"><rect width="88" height="88" fill="hsl(${hue} 60% 55%)"/><text x="50%" y="54%" font-size="40" font-family="sans-serif" fill="#fff" text-anchor="middle" dominant-baseline="middle">${String.fromCharCode(65 + (index % 26))}</text></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function mockPresence(index: number): PresenceView {
    if (index % 5 === 4) {
        return { kind: 'offline', sinceMs: null };
    }
    if (index % 5 === 3) {
        return { kind: 'active', platform: 'web' };
    }
    return {
        kind: 'online',
        place: {
            location: {
                tag: `wrld_mock_${index % 40}:${10000 + index}~region(us)`,
                isOffline: false,
                isPrivate: index % 7 === 0,
                isTraveling: false,
                isRealInstance: index % 7 !== 0,
                worldId: `wrld_mock_${index % 40}`,
                instanceId: String(10000 + index),
                instanceName: '',
                accessType: 'public',
                accessTypeName: 'Public',
                region: 'us',
                shortName: '',
                userId: null,
                hiddenId: null,
                privateId: null,
                friendsId: null,
                groupId: null,
                groupAccessType: null,
                canRequestInvite: false,
                strict: false,
                ageGate: false
            },
            travelingTo: null
        },
        platform: index % 2 === 0 ? 'standalonewindows' : 'android',
        onlineSinceMs: null
    };
}

export function installMobilePreviewMock(): void {
    const mode = new URLSearchParams(window.location.search).get('mock') ?? '';
    if (!mode) {
        return;
    }

    const authStore = useMobileAuthStore.getState();

    if (mode === 'twofactor') {
        authStore.setChallenge({
            attemptId: 'mock-attempt',
            methods: ['totp', 'otp', 'emailOtp'],
            mode: 'totp',
            error: null
        });
        authStore.setPreviewMock(true);
        authStore.setBooting(false, null);
        return;
    }

    if (mode === 'device') {
        authStore.setDeviceApproval({
            attemptId: 'mock-attempt',
            verificationUrl: 'https://vrchat.com/login/device?code=ABCD-EFGH',
            expiresAt: Date.now() + 10 * 60 * 1000
        });
        authStore.setPreviewMock(true);
        authStore.setBooting(false, null);
        return;
    }

    const friendsById: FriendRosterInputById = {};
    const presenceById: Record<string, PresenceEntry> = {};
    for (let index = 0; index < MOCK_FRIEND_COUNT; index += 1) {
        const id = `usr_mock_${String(index).padStart(4, '0')}`;
        const presence = mockPresence(index);
        friendsById[id] = {
            id,
            displayName: `Mock Friend ${index}`,
            username: `mock_friend_${index}`,
            status:
                presence.kind === 'offline'
                    ? 'offline'
                    : index % 3 === 0
                      ? 'busy'
                      : 'active',
            statusDescription: index % 4 === 0 ? `状态签名 ${index}` : '',
            iconUrl: index % 6 === 0 ? '' : mockAvatarDataUri(index),
            tags: ['system_trust_basic'],
            last_platform: 'standalonewindows'
        };
        presenceById[id] = { rev: 1, view: presence };
    }

    useRuntimeStore.getState().setAuthBootstrap({
        currentUserId: MOCK_CURRENT_USER_ID,
        currentUserDisplayName: 'Preview User'
    });
    useSessionStore.getState().setSessionState({
        isLoggedIn: true,
        sessionPhase: 'ready',
        isFriendsLoaded: true,
        transportStatus: 'pipeline-connected'
    });
    useFriendRosterStore.getState().setRosterSnapshot({
        currentUserId: MOCK_CURRENT_USER_ID,
        friendsById,
        presenceById,
        generation: 1,
        detail: 'preview mock'
    });
    useFriendRosterStore.getState().setRosterReady('preview mock');
    useMobileAuthStore.getState().setPreviewMock(true);
    useMobileAuthStore.getState().setBooting(false, null);
}
