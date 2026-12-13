import { useRuntimeStore } from '@/state/runtimeStore';

import {
    commands,
    type GroupMemberVisibility,
    type GroupMembershipBatchAction
} from '../bindings';
import {
    membershipListStatusOf,
    normalizeMyGroupMembershipRows,
    normalizeMyGroupRow,
    parseMyGroupResponse,
    type MobileMyGroupMembershipKind,
    type MobileMyGroupMembershipRow,
    type MobileMyGroupRow
} from '../components/groups/myGroupsModel';
import {
    useMobileMyGroupsStore,
    type MobileMyGroupsNotice
} from '../state/mobileMyGroupsStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';
import { readMobileQueryScope } from './mobileQueryScope';

/**
 * 我的群组页控制器：命令 + 归一化 + 副作用。
 *
 * 口径（照桌面 `useMyGroupsPageState` / `useMyGroupMembershipLists`）：
 *
 * - 已加入的群组：`app__vrchat_group_user_groups_get`；
 * - 受邀 / 申请中 / 已屏蔽：`app__vrchat_group_membership_list_get`
 *   （`invited` / `requested` / `userblocked`），三路并行、任一失败只降级成
 *   「成员名单加载失败」提示，不把整页打成错误态；
 * - 接受邀请 = 加入群组（`app__vrchat_group_join`）、拒绝邀请、撤回申请、
 *   屏蔽 / 解除屏蔽都走各自的单条命令；退出群组与改成员可见性走
 *   `app__group_membership_batch`（桌面列表页同一入口）。
 *
 * 多账号（用户铁律）：**聚合 = 纯只读 + 需要确定账号的页面整页禁用**（外壳已按
 * 桌面口径把 `/groups` 在聚合态整页锁定，控制器再兜一层：聚合态一个命令都不发）；
 * **聚焦 = 该账号完整的 VRCX** —— 列表取聚焦账号的群组，动作以聚焦账号身份执行：
 * 聚焦的不是当前会话账号时，命令输入里带 `actingUserId`；聚焦的就是当前会话账号
 * （或单账号）时**不传这个字段**（与桌面 `actingIdentityService` 同一收敛规则）。
 */

/** 取数与动作的身份。 */
type MyGroupsIdentity = {
    /** 取哪个账号的群组（聚焦账号 / 当前会话账号）。 */
    userId: string;
    /** 动作身份；null = 主会话（不传 `actingUserId`）。 */
    actingUserId: string | null;
    /** 当前会话账号（批量命令的 `expectedOwnerUserId` 用它，桌面同口径）。 */
    sessionUserId: string;
    /** 当前会话端点（批量命令的 `expectedEndpoint`）。 */
    endpoint: string;
};

export type MobileMyGroupsIdentity =
    | ({ ok: true } & MyGroupsIdentity)
    | { ok: false; reason: 'aggregate' | 'no-account' };

export function readMobileMyGroupsIdentity(): MobileMyGroupsIdentity {
    const scope = readMobileQueryScope();
    if (scope.mode === 'aggregate') {
        return { ok: false, reason: 'aggregate' };
    }
    const focused = (scope.focusedUserId ?? '').trim();
    const active = scope.activeUserId.trim();
    const userId = scope.mode === 'focused' && focused ? focused : active;
    if (!userId) {
        return { ok: false, reason: 'no-account' };
    }
    const actingUserId =
        scope.mode === 'focused' && focused && focused !== active
            ? focused
            : null;
    const endpoint = String(
        useRuntimeStore.getState().auth.currentUserEndpoint ?? ''
    );
    return { ok: true, userId, actingUserId, sessionUserId: active, endpoint };
}

/** 只有确实要切身份时才带 `actingUserId` 字段（缺省必须整个字段不存在）。 */
function actingFields(actingUserId: string | null): { actingUserId?: string } {
    return actingUserId ? { actingUserId } : {};
}

async function fetchMyGroups(
    identity: MyGroupsIdentity,
    endpointDomain: string | null
): Promise<MobileMyGroupRow[]> {
    const response = await commands.appVrchatGroupUserGroupsGet({
        userId: identity.userId,
        ...actingFields(identity.actingUserId)
    });
    const json = parseMyGroupResponse(response);
    const rows: MobileMyGroupRow[] = [];
    for (const entry of Array.isArray(json) ? json : []) {
        const row = normalizeMyGroupRow(entry, endpointDomain);
        if (row) {
            rows.push(row);
        }
    }
    return rows;
}

async function fetchMembershipList(
    identity: MyGroupsIdentity,
    kind: MobileMyGroupMembershipKind,
    endpointDomain: string | null
): Promise<MobileMyGroupMembershipRow[]> {
    const response = await commands.appVrchatGroupMembershipListGet({
        userId: identity.userId,
        status: membershipListStatusOf(kind),
        ...actingFields(identity.actingUserId)
    });
    return normalizeMyGroupMembershipRows(
        parseMyGroupResponse(response),
        kind,
        endpointDomain
    );
}

async function fetchMembershipLists(
    identity: MyGroupsIdentity,
    endpointDomain: string | null
) {
    const [invited, requested, blocked] = await Promise.all([
        fetchMembershipList(identity, 'invited', endpointDomain),
        fetchMembershipList(identity, 'requested', endpointDomain),
        fetchMembershipList(identity, 'blocked', endpointDomain)
    ]);
    return { invited, requested, blocked };
}

let loadSequence = 0;

/**
 * 加载（或刷新）群组列表与三个成员名单。
 *
 * - 没有宿主（浏览器预览）→ 「未连接宿主」空态，不发命令、不白屏；
 * - 聚合态 / 未登录 → 不发命令；
 * - 账号变了（切换聚焦）→ 先清空旧账号的数据，绝不跨账号残留；
 * - 已有数据时刷新失败 → 保留当前列表，只把失败交给界面显示。
 */
export async function loadMobileMyGroups(): Promise<void> {
    const store = useMobileMyGroupsStore.getState();
    if (!isMobileHostAvailable()) {
        loadSequence += 1;
        store.setStatus('host-unavailable');
        return;
    }
    const identity = readMobileMyGroupsIdentity();
    if (!identity.ok) {
        loadSequence += 1;
        store.setStatus('no-account');
        return;
    }

    const sequence = loadSequence + 1;
    loadSequence = sequence;
    store.beginLoad(identity.userId, identity.actingUserId);

    const endpointDomain = identity.endpoint || null;
    const [groupsOutcome, membershipOutcome] = await Promise.allSettled([
        fetchMyGroups(identity, endpointDomain),
        fetchMembershipLists(identity, endpointDomain)
    ]);
    if (sequence !== loadSequence) {
        return;
    }
    // 请求期间账号 / 视角切走了：这份结果已经不属于当前账号。
    const latest = readMobileMyGroupsIdentity();
    if (!latest.ok || latest.userId !== identity.userId) {
        return;
    }

    const next = useMobileMyGroupsStore.getState();
    if (membershipOutcome.status === 'fulfilled') {
        next.setMembershipLists(membershipOutcome.value);
    } else {
        next.setMembershipError(
            describeMobileCommandError(membershipOutcome.reason)
        );
    }
    if (groupsOutcome.status === 'fulfilled') {
        next.setGroups(groupsOutcome.value);
        next.setStatus('ready');
    } else {
        next.setStatus(
            'error',
            describeMobileCommandError(groupsOutcome.reason)
        );
    }
}

type GroupAction = {
    groupId: string;
    notice: MobileMyGroupsNotice;
    run: (identity: MyGroupsIdentity) => Promise<void>;
    onDone: () => void;
};

/**
 * 行上动作的统一外壳：同一时间只跑一个（`busyGroupId`），失败压成一行原始错误串
 * 交给界面（本地化文案 + 可展开详情），成功给一个提示。
 */
async function runGroupAction({
    groupId,
    notice,
    run,
    onDone
}: GroupAction): Promise<boolean> {
    const id = groupId.trim();
    if (!id) {
        return false;
    }
    const store = useMobileMyGroupsStore.getState();
    if (store.busyGroupId) {
        return false;
    }
    if (!isMobileHostAvailable()) {
        return false;
    }
    const identity = readMobileMyGroupsIdentity();
    if (!identity.ok) {
        return false;
    }

    store.beginAction(id);
    try {
        await run(identity);
        onDone();
        useMobileMyGroupsStore.getState().finishAction(notice);
        return true;
    } catch (error) {
        useMobileMyGroupsStore
            .getState()
            .failAction(describeMobileCommandError(error));
        return false;
    }
}

/** 接受邀请 = 加入群组（桌面 `acceptInvite` → `joinGroup`）。 */
export async function joinMobileGroup(groupId: string): Promise<void> {
    const id = groupId.trim();
    const done = await runGroupAction({
        groupId: id,
        notice: 'joined',
        run: async (identity) => {
            parseMyGroupResponse(
                await commands.appVrchatGroupJoin({
                    groupId: id,
                    ...actingFields(identity.actingUserId)
                })
            );
        },
        onDone: () => {
            useMobileMyGroupsStore.getState().removeMembership('invited', id);
        }
    });
    if (done) {
        // 新加入的群组要出现在「我加入的群组」里（桌面：bump revision → 重取列表）。
        await loadMobileMyGroups();
    }
}

/** 拒绝邀请。 */
export async function declineMobileGroupInvite(groupId: string): Promise<void> {
    const id = groupId.trim();
    await runGroupAction({
        groupId: id,
        notice: 'invite-declined',
        run: async (identity) => {
            parseMyGroupResponse(
                await commands.appVrchatGroupInviteDecline({
                    groupId: id,
                    userId: identity.userId,
                    ...actingFields(identity.actingUserId)
                })
            );
        },
        onDone: () => {
            useMobileMyGroupsStore.getState().removeMembership('invited', id);
        }
    });
}

/** 撤回入群申请。 */
export async function cancelMobileGroupRequest(groupId: string): Promise<void> {
    const id = groupId.trim();
    await runGroupAction({
        groupId: id,
        notice: 'request-cancelled',
        run: async (identity) => {
            parseMyGroupResponse(
                await commands.appVrchatGroupRequestCancel({
                    groupId: id,
                    ...actingFields(identity.actingUserId)
                })
            );
        },
        onDone: () => {
            useMobileMyGroupsStore.getState().removeMembership('requested', id);
        }
    });
}

/** 屏蔽群组（受邀 / 申请中的行）：从原名单挪到「已屏蔽的群组」。 */
export async function blockMobileGroup(
    row: MobileMyGroupMembershipRow
): Promise<void> {
    const id = row.groupId.trim();
    await runGroupAction({
        groupId: id,
        notice: 'blocked',
        run: async (identity) => {
            parseMyGroupResponse(
                await commands.appVrchatGroupBlock({
                    groupId: id,
                    ...actingFields(identity.actingUserId)
                })
            );
        },
        onDone: () => {
            useMobileMyGroupsStore.getState().moveMembershipToBlocked(row);
        }
    });
}

/** 解除屏蔽。 */
export async function unblockMobileGroup(groupId: string): Promise<void> {
    const id = groupId.trim();
    await runGroupAction({
        groupId: id,
        notice: 'unblocked',
        run: async (identity) => {
            parseMyGroupResponse(
                await commands.appVrchatGroupUnblock({
                    groupId: id,
                    userId: identity.userId,
                    ...actingFields(identity.actingUserId)
                })
            );
        },
        onDone: () => {
            useMobileMyGroupsStore.getState().removeMembership('blocked', id);
        }
    });
}

async function runMembershipBatch(
    identity: MyGroupsIdentity,
    groupId: string,
    action: GroupMembershipBatchAction
): Promise<void> {
    const result = await commands.appGroupMembershipBatch({
        action,
        // 桌面口径：主会话路径用当前会话账号 + 端点做「防陈旧」校验；
        // 切身份（actingUserId）时后端不校验这两个字段。
        expectedOwnerUserId: identity.sessionUserId,
        expectedEndpoint: identity.endpoint,
        groupIds: [groupId],
        ...actingFields(identity.actingUserId)
    });
    const item = result.items.find((entry) => entry.groupId === groupId);
    if (!item || item.state !== 'applied') {
        throw new Error(
            item?.message || 'Group membership batch did not apply'
        );
    }
}

/** 退出群组（桌面列表页走批量命令，单行也走它）。 */
export async function leaveMobileGroup(groupId: string): Promise<void> {
    const id = groupId.trim();
    await runGroupAction({
        groupId: id,
        notice: 'left',
        run: (identity) => runMembershipBatch(identity, id, { type: 'leave' }),
        onDone: () => {
            useMobileMyGroupsStore.getState().removeGroup(id);
        }
    });
}

/** 改我在这个群里的成员可见性（所有人 / 好友 / 隐藏）。 */
export async function setMobileGroupMemberVisibility(
    groupId: string,
    visibility: GroupMemberVisibility
): Promise<void> {
    const id = groupId.trim();
    await runGroupAction({
        groupId: id,
        notice: 'visibility-updated',
        run: (identity) =>
            runMembershipBatch(identity, id, {
                type: 'setVisibility',
                visibility
            }),
        onDone: () => {
            useMobileMyGroupsStore
                .getState()
                .setMemberVisibility(id, visibility);
        }
    });
}

/** 清掉动作的成功 / 失败提示（刷新、离开页面时）。 */
export function clearMobileMyGroupsActionFeedback(): void {
    useMobileMyGroupsStore.getState().clearActionFeedback();
}

/** 测试 / 登出时清空镜像。 */
export function resetMobileMyGroups(): void {
    loadSequence += 1;
    useMobileMyGroupsStore.getState().reset();
}
