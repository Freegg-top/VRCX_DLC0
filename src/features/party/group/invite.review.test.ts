// 发版审查复现用例（已修复，全部为普通 `it`，回归套件持续把关）：
// 去重上限与服务器对齐且不淘汰未过期的记录、切换账号时清空去重记录。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GroupChannelApi } from './groupChannelApi';
import {
    createGroupChannelController,
    type GroupChannelNotifyPayload
} from './groupChannelController';
import type { GroupChannelControllerApi } from './groupChannelControllerApi';
import type {
    GroupChannelIdentity,
    GroupChannelInviteInboxItem
} from './groupChannelProtocol';
import {
    resetGroupChannelStoreForTests,
    useGroupChannelStore
} from './groupChannelStore';

const ME = 'usr_me';
const OTHER = 'usr_other';
const NOW_MS = 1_000_000;

function inviteItem(
    id: string,
    overrides: Partial<GroupChannelInviteInboxItem> = {}
): GroupChannelInviteInboxItem {
    return {
        id,
        kind: 'group_channel_invite',
        group_id: 'grp_1',
        group_name: 'Group',
        group_icon_url: null,
        channel_title: 'Channel',
        from_user_id: OTHER,
        from_display_name: 'Other',
        from_avatar_url: null,
        to_user_id: ME,
        created_at: 1_000,
        expires_at: 1_300,
        ...overrides
    };
}

const liveControllers: GroupChannelControllerApi[] = [];

function createInboxHarness() {
    let identity: GroupChannelIdentity | null = {
        userId: ME,
        displayName: 'Me',
        avatarUrl: ''
    };
    let listener: ((items: readonly unknown[]) => void) | null = null;
    const notify = vi.fn<(payload: GroupChannelNotifyPayload) => void>();
    const controller = createGroupChannelController({
        // 这些用例只走收件箱与身份生命周期，不会调用 API / VRChat 命令。
        api: {} as GroupChannelApi,
        store: useGroupChannelStore,
        clock: {
            now: () => NOW_MS,
            setTimeout: () => 1,
            clearTimeout: () => undefined,
            isHidden: () => false
        },
        getIdentity: () => identity,
        hasLicense: () => true,
        vrchat: {
            groupGet: vi.fn(),
            groupMemberRoleIdsGet: vi.fn(),
            groupRolesGet: vi.fn()
        },
        subscribeInbox: (next) => {
            listener = next;
            return () => {
                listener = null;
            };
        },
        subscribeChannelStage: () => () => undefined,
        notify,
        navigateTo: vi.fn(),
        translate: (key) => key
    });
    liveControllers.push(controller);
    controller.init();

    return {
        controller,
        notify,
        emit(items: readonly unknown[]) {
            listener?.(items);
        },
        setIdentity(userId: string) {
            identity = {
                userId,
                displayName: userId,
                avatarUrl: ''
            };
            controller.handleIdentityChange();
        }
    };
}

beforeEach(() => {
    resetGroupChannelStoreForTests();
});

afterEach(() => {
    for (const controller of liveControllers.splice(0)) {
        controller.dispose();
    }
    resetGroupChannelStoreForTests();
});

describe('群组频道邀请收件箱审查', () => {
    it('容量内：同一个仍在有效期内的邀请不会重复提示', () => {
        const h = createInboxHarness();
        h.emit([inviteItem('gci_1')]);
        h.emit([inviteItem('gci_1')]);

        expect(h.notify).toHaveBeenCalledTimes(1);
    });

    it('第 301 条未过期邀请淘汰去重记录后，下一次完整长轮询不应重复提示', () => {
        const h = createInboxHarness();
        const invites = Array.from({ length: 301 }, (_, index) =>
            inviteItem(`gci_${index}`)
        );
        h.emit(invites);
        expect(h.notify).toHaveBeenCalledTimes(301);

        h.notify.mockClear();
        h.emit(invites);

        expect(h.notify).toHaveBeenCalledTimes(0);
    });

    it('账号 A → B → A 后，A 的未处理邀请应能按新账号会话重新提示', () => {
        const h = createInboxHarness();
        h.emit([inviteItem('gci_1')]);
        expect(h.notify).toHaveBeenCalledTimes(1);

        h.setIdentity(OTHER);
        h.setIdentity(ME);
        h.notify.mockClear();
        h.emit([inviteItem('gci_1')]);

        expect(h.notify).toHaveBeenCalledTimes(1);
    });
});
