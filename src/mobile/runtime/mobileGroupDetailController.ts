import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { VRCHAT_API_DEFAULT_PAGE_SIZE } from '@/shared/constants/pagination';

import { commands } from '../bindings';
import {
    appendUniqueGroupRows,
    filterTransferCandidates,
    GROUP_TRANSFER_MIN_SEARCH_LENGTH,
    GROUP_TRANSFER_SEARCH_PAGE_SIZE,
    groupResponseRows,
    normalizeGroupAnnouncement,
    normalizeGroupMemberRow,
    normalizeGroupModerationRow,
    normalizeGroupPermissionDefinitions,
    normalizeGroupProfile,
    normalizeGroupRoleRow,
    parseGroupTransferRequirements,
    sortGroupRoleRows,
    type MobileGroupMemberRow,
    type MobileGroupModerationRow
} from '../components/groups/detail/groupDetailModel';
import {
    useMobileGroupDetailStore,
    type MobileGroupListState,
    type MobileGroupModerationListKey
} from '../state/mobileGroupDetailStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';

/**
 * 群组详情 / 管理页控制器：命令 + 归一化 + 把错误压成一行。
 *
 * 口径：
 * - 所有命令都走**移动命令面**（`src/mobile/bindings`），输入结构与桌面同名命令一致；
 * - 动作身份：聚焦非活跃账号时带 `actingUserId`（输入字段 / 转让命令尾参），
 *   其余情况**整个字段不存在**（主会话），与桌面 `actingIdentityService` 逐字节同口径；
 * - 读命令失败只落到自己的页签（内联错误 + 重试），不把整页打成错误页；
 * - 写命令成功之后才改 store 里的行；失败时行保持原样、错误交给界面
 *   （本地化主文案 + 可展开的原始详情），**不谎报成功**；
 * - 浏览器预览（没有 Tauri 宿主）时一条命令都不发，落到「未连接宿主」空态。
 */

const PAGE_SIZE = VRCHAT_API_DEFAULT_PAGE_SIZE;

type ListPatch<T> = Partial<MobileGroupListState<T>>;

/** 各请求的序号：换了群组 / 筛选条件后，在途的旧响应直接丢弃。 */
let profileSeq = 0;
let membersSeq = 0;
let rolesSeq = 0;
let announcementSeq = 0;
let transferSearchSeq = 0;
let transferCheckSeq = 0;
const moderationSeq: Record<MobileGroupModerationListKey, number> = {
    bans: 0,
    invites: 0,
    requests: 0
};

function store() {
    return useMobileGroupDetailStore.getState();
}

/** 只有确实要切身份时才带 `actingUserId` 字段（缺省必须整个字段不存在）。 */
function actingFields(actingUserId: string | null): { actingUserId?: string } {
    return actingUserId ? { actingUserId } : {};
}

function groupPath(groupId: string, suffix = ''): string {
    return `groups/${encodeURIComponent(groupId)}${suffix}`;
}

async function groupJson(
    response: { status: number; data: string },
    path: string
): Promise<unknown> {
    return unwrapVrchatResponse<unknown>(response, path, {
        fallbackMessage: 'VRChat group request failed'
    }).json;
}

function requireGroupId(): string {
    return store().groupId.trim();
}

function currentActingUserId(): string | null {
    return store().actingUserId;
}

/* ------------------------------------------------------------------ */
/* 群组资料                                                             */
/* ------------------------------------------------------------------ */

async function fetchProfile(
    groupId: string,
    actingUserId: string | null
): Promise<void> {
    const json = await groupJson(
        await commands.appVrchatGroupGet({
            groupId,
            includeRoles: true,
            ...actingFields(actingUserId)
        }),
        groupPath(groupId)
    );
    const group = normalizeGroupProfile(json);
    if (!group || !group.id) {
        store().setProfileError(null, 'not-found');
        return;
    }
    store().setProfile(group);
}

/**
 * 进入页面 / 换群组 / 换聚焦账号：整页重置后拉一次群组资料。
 *
 * 读的是 `app__vrchat_group_get`（带角色），动作身份 = 聚焦账号。
 */
export async function loadMobileGroupDetail(
    groupId: string,
    actingUserId: string | null
): Promise<void> {
    const normalized = groupId.trim();
    profileSeq += 1;
    membersSeq += 1;
    rolesSeq += 1;
    announcementSeq += 1;
    transferSearchSeq += 1;
    transferCheckSeq += 1;
    moderationSeq.bans += 1;
    moderationSeq.invites += 1;
    moderationSeq.requests += 1;

    store().beginLoad(normalized, actingUserId);
    if (!normalized) {
        store().setProfileError(null, 'not-found');
        return;
    }
    if (!isMobileHostAvailable()) {
        store().setProfileError(null, 'host-unavailable');
        return;
    }
    const seq = profileSeq;
    try {
        await fetchProfile(normalized, actingUserId);
    } catch (error) {
        if (seq !== profileSeq) {
            return;
        }
        store().setProfileError(describeMobileCommandError(error), 'failed');
    }
}

/**
 * 手动刷新（保留当前页签数据，只重拉资料）。
 *
 * 不把整页切到加载态：手机上整页闪一下比多等一会儿更糟（与好友名册刷新同一口径），
 * 只让刷新按钮转圈；失败时仍然落到错误态（不假装刷新成功）。
 */
export async function reloadMobileGroupDetail(): Promise<void> {
    const groupId = requireGroupId();
    if (!groupId) {
        return;
    }
    if (!isMobileHostAvailable()) {
        store().setProfileError(null, 'host-unavailable');
        return;
    }
    const seq = ++profileSeq;
    store().setProfileRefreshing(true);
    try {
        await fetchProfile(groupId, currentActingUserId());
    } catch (error) {
        if (seq !== profileSeq) {
            return;
        }
        store().setProfileError(describeMobileCommandError(error), 'failed');
    } finally {
        if (seq === profileSeq) {
            store().setProfileRefreshing(false);
        }
    }
}

/** 动作成功后重拉资料；重拉失败但命令返回了快照时用快照兜底（桌面同口径）。 */
async function refreshProfileAfterAction(
    fallbackJson?: unknown
): Promise<void> {
    const groupId = requireGroupId();
    if (!groupId) {
        return;
    }
    try {
        await fetchProfile(groupId, currentActingUserId());
    } catch (error) {
        const fallback = normalizeGroupProfile(fallbackJson);
        if (fallback?.id) {
            store().setProfile(fallback);
            return;
        }
        console.debug('[mobile-group-detail] profile refresh failed:', error);
    }
}

/* ------------------------------------------------------------------ */
/* 成员                                                                 */
/* ------------------------------------------------------------------ */

function memberRows(json: unknown, searching: boolean): MobileGroupMemberRow[] {
    return groupResponseRows(json, searching ? 'results' : 'members')
        .map(normalizeGroupMemberRow)
        .filter((row) => Boolean(row.userId));
}

/** 首屏 / 换筛选条件：成员列表（搜索 ≥ 3 字符走 `members/search`）。 */
export async function loadMobileGroupMembers(): Promise<void> {
    const groupId = requireGroupId();
    if (!groupId) {
        return;
    }
    const state = store();
    const query = state.memberQuery.trim();
    const roleId = state.memberRoleId;
    const searching = query.length >= GROUP_TRANSFER_MIN_SEARCH_LENGTH;
    const seq = ++membersSeq;

    if (query && !searching) {
        // 桌面：不足 3 个字符不搜索（清空结果，等用户继续输入）。
        state.setMembers({
            status: 'ready',
            rows: [],
            error: null,
            errorKind: 'failed',
            hasMore: false,
            loadingMore: false
        });
        return;
    }
    if (!isMobileHostAvailable()) {
        state.setMembers({
            status: 'error',
            rows: [],
            error: null,
            errorKind: 'host-unavailable',
            hasMore: false,
            loadingMore: false
        });
        return;
    }

    state.setMembers({ status: 'loading', error: null, loadingMore: false });
    const actingUserId = currentActingUserId();
    try {
        const json = searching
            ? await groupJson(
                  await commands.appVrchatGroupMembersSearch({
                      groupId,
                      n: PAGE_SIZE,
                      offset: 0,
                      query,
                      ...actingFields(actingUserId)
                  }),
                  groupPath(groupId, '/members/search')
              )
            : await groupJson(
                  await commands.appVrchatGroupMembersGet({
                      groupId,
                      n: PAGE_SIZE,
                      offset: 0,
                      sort: 'joinedAt:desc',
                      roleId,
                      ...actingFields(actingUserId)
                  }),
                  groupPath(groupId, '/members')
              );
        if (seq !== membersSeq) {
            return;
        }
        const rows = memberRows(json, searching);
        store().setMembers({
            status: 'ready',
            rows,
            error: null,
            errorKind: 'failed',
            hasMore: rows.length >= PAGE_SIZE,
            loadingMore: false
        });
    } catch (error) {
        if (seq !== membersSeq) {
            return;
        }
        store().setMembers({
            status: 'error',
            rows: [],
            error: describeMobileCommandError(error),
            errorKind: 'failed',
            hasMore: false,
            loadingMore: false
        });
    }
}

/** 翻下一页成员（追加去重；失败只显示在页脚，列表保持可看）。 */
export async function loadMoreMobileGroupMembers(): Promise<void> {
    const state = store();
    const list = state.members;
    if (list.status !== 'ready' || !list.hasMore || list.loadingMore) {
        return;
    }
    const groupId = requireGroupId();
    if (!groupId) {
        return;
    }
    const query = state.memberQuery.trim();
    const roleId = state.memberRoleId;
    const searching = query.length >= GROUP_TRANSFER_MIN_SEARCH_LENGTH;
    const offset = list.rows.length;
    const seq = membersSeq;
    const actingUserId = currentActingUserId();

    state.setMembers({ loadingMore: true, error: null });
    try {
        const json = searching
            ? await groupJson(
                  await commands.appVrchatGroupMembersSearch({
                      groupId,
                      n: PAGE_SIZE,
                      offset,
                      query,
                      ...actingFields(actingUserId)
                  }),
                  groupPath(groupId, '/members/search')
              )
            : await groupJson(
                  await commands.appVrchatGroupMembersGet({
                      groupId,
                      n: PAGE_SIZE,
                      offset,
                      sort: 'joinedAt:desc',
                      roleId,
                      ...actingFields(actingUserId)
                  }),
                  groupPath(groupId, '/members')
              );
        if (seq !== membersSeq) {
            return;
        }
        const incoming = memberRows(json, searching);
        store().setMembers({
            rows: appendUniqueGroupRows(
                store().members.rows,
                incoming,
                (row) => row.userId
            ),
            hasMore: incoming.length >= PAGE_SIZE,
            loadingMore: false
        });
    } catch (error) {
        if (seq !== membersSeq) {
            return;
        }
        store().setMembers({
            loadingMore: false,
            error: describeMobileCommandError(error)
        });
    }
}

/** 成员当前的角色 id（改角色面板用；失败由界面显示）。 */
export async function loadMobileGroupMemberRoleIds(
    userId: string
): Promise<string[]> {
    const groupId = requireGroupId();
    const normalizedUserId = userId.trim();
    if (!groupId || !normalizedUserId) {
        return [];
    }
    const roleIds = await commands.appVrchatGroupMemberRoleIdsGet({
        groupId,
        userId: normalizedUserId,
        ...actingFields(currentActingUserId())
    });
    return Array.isArray(roleIds)
        ? roleIds.map((roleId) => String(roleId ?? '').trim()).filter(Boolean)
        : [];
}

/* ------------------------------------------------------------------ */
/* 封禁 / 邀请 / 加入申请                                               */
/* ------------------------------------------------------------------ */

type ModerationLoader = {
    key: MobileGroupModerationListKey;
    path: string;
    fetch: (input: {
        groupId: string;
        n: number;
        offset: number;
        actingUserId: string | null;
    }) => Promise<{ status: number; data: string }>;
};

function moderationLoader(key: MobileGroupModerationListKey): ModerationLoader {
    if (key === 'bans') {
        return {
            key,
            path: '/bans',
            fetch: ({ groupId, n, offset, actingUserId }) =>
                commands.appVrchatGroupBansGet({
                    groupId,
                    n,
                    offset,
                    ...actingFields(actingUserId)
                })
        };
    }
    if (key === 'invites') {
        return {
            key,
            path: '/invites',
            fetch: ({ groupId, n, offset, actingUserId }) =>
                commands.appVrchatGroupInvitesGet({
                    groupId,
                    n,
                    offset,
                    ...actingFields(actingUserId)
                })
        };
    }
    return {
        key,
        path: '/requests',
        fetch: ({ groupId, n, offset, actingUserId }) =>
            commands.appVrchatGroupJoinRequestsGet({
                groupId,
                n,
                offset,
                blocked: false,
                ...actingFields(actingUserId)
            })
    };
}

function setModeration(
    key: MobileGroupModerationListKey,
    patch: ListPatch<MobileGroupModerationRow>
): void {
    const state = store();
    if (key === 'bans') {
        state.setBans(patch);
        return;
    }
    if (key === 'invites') {
        state.setInvites(patch);
        return;
    }
    state.setRequests(patch);
}

function moderationRows(
    json: unknown,
    key: MobileGroupModerationListKey
): MobileGroupModerationRow[] {
    return groupResponseRows(json, key)
        .map(normalizeGroupModerationRow)
        .filter((row) => Boolean(row.userId));
}

/** 首屏 / 刷新：封禁、已发邀请、加入申请之一。 */
export async function loadMobileGroupModeration(
    key: MobileGroupModerationListKey
): Promise<void> {
    const groupId = requireGroupId();
    if (!groupId) {
        return;
    }
    const loader = moderationLoader(key);
    const seq = ++moderationSeq[key];
    if (!isMobileHostAvailable()) {
        setModeration(key, {
            status: 'error',
            rows: [],
            error: null,
            errorKind: 'host-unavailable',
            hasMore: false,
            loadingMore: false
        });
        return;
    }
    setModeration(key, { status: 'loading', error: null, loadingMore: false });
    try {
        const json = await groupJson(
            await loader.fetch({
                groupId,
                n: PAGE_SIZE,
                offset: 0,
                actingUserId: currentActingUserId()
            }),
            groupPath(groupId, loader.path)
        );
        if (seq !== moderationSeq[key]) {
            return;
        }
        const rows = moderationRows(json, key);
        setModeration(key, {
            status: 'ready',
            rows,
            error: null,
            errorKind: 'failed',
            hasMore: rows.length >= PAGE_SIZE,
            loadingMore: false
        });
    } catch (error) {
        if (seq !== moderationSeq[key]) {
            return;
        }
        setModeration(key, {
            status: 'error',
            rows: [],
            error: describeMobileCommandError(error),
            errorKind: 'failed',
            hasMore: false,
            loadingMore: false
        });
    }
}

/** 翻下一页（追加去重）。 */
export async function loadMoreMobileGroupModeration(
    key: MobileGroupModerationListKey
): Promise<void> {
    const list = store()[key];
    if (list.status !== 'ready' || !list.hasMore || list.loadingMore) {
        return;
    }
    const groupId = requireGroupId();
    if (!groupId) {
        return;
    }
    const loader = moderationLoader(key);
    const offset = list.rows.length;
    const seq = moderationSeq[key];

    setModeration(key, { loadingMore: true, error: null });
    try {
        const json = await groupJson(
            await loader.fetch({
                groupId,
                n: PAGE_SIZE,
                offset,
                actingUserId: currentActingUserId()
            }),
            groupPath(groupId, loader.path)
        );
        if (seq !== moderationSeq[key]) {
            return;
        }
        const incoming = moderationRows(json, key);
        setModeration(key, {
            rows: appendUniqueGroupRows(
                store()[key].rows,
                incoming,
                (row) => row.userId
            ),
            hasMore: incoming.length >= PAGE_SIZE,
            loadingMore: false
        });
    } catch (error) {
        if (seq !== moderationSeq[key]) {
            return;
        }
        setModeration(key, {
            loadingMore: false,
            error: describeMobileCommandError(error)
        });
    }
}

/* ------------------------------------------------------------------ */
/* 角色（只读）                                                          */
/* ------------------------------------------------------------------ */

export async function loadMobileGroupRoles(): Promise<void> {
    const groupId = requireGroupId();
    if (!groupId) {
        return;
    }
    const seq = ++rolesSeq;
    if (!isMobileHostAvailable()) {
        store().setRoles({
            status: 'error',
            roles: [],
            permissionCatalog: [],
            error: null,
            errorKind: 'host-unavailable'
        });
        return;
    }
    store().setRoles({ status: 'loading', error: null });
    const actingUserId = currentActingUserId();
    try {
        const [rolesResponse, permissionsResponse] = await Promise.all([
            commands.appVrchatGroupRolesGet({
                groupId,
                ...actingFields(actingUserId)
            }),
            commands.appVrchatGroupPermissionsGet({
                groupId,
                ...actingFields(actingUserId)
            })
        ]);
        const rolesJson = await groupJson(
            rolesResponse,
            groupPath(groupId, '/roles')
        );
        const permissionsJson = await groupJson(
            permissionsResponse,
            groupPath(groupId, '/permissions')
        );
        if (seq !== rolesSeq) {
            return;
        }
        store().setRoles({
            status: 'ready',
            roles: sortGroupRoleRows(
                groupResponseRows(rolesJson, 'roles')
                    .map(normalizeGroupRoleRow)
                    .filter((role) => Boolean(role.id))
            ),
            permissionCatalog:
                normalizeGroupPermissionDefinitions(permissionsJson),
            error: null,
            errorKind: 'failed'
        });
    } catch (error) {
        if (seq !== rolesSeq) {
            return;
        }
        store().setRoles({
            status: 'error',
            roles: [],
            permissionCatalog: [],
            error: describeMobileCommandError(error),
            errorKind: 'failed'
        });
    }
}

/* ------------------------------------------------------------------ */
/* 公告                                                                 */
/* ------------------------------------------------------------------ */

/**
 * 公告：桌面口径 = 群组资料里的 `announcement`，没有就读最新一条群组帖子
 * （`app__vrchat_group_posts_get`，只取 1 条，不是帖子列表）。
 */
export async function loadMobileGroupAnnouncement(): Promise<void> {
    const groupId = requireGroupId();
    if (!groupId) {
        return;
    }
    const seq = ++announcementSeq;
    if (!isMobileHostAvailable()) {
        store().setAnnouncement({
            status: 'error',
            announcement: null,
            error: null,
            errorKind: 'host-unavailable'
        });
        return;
    }
    const fromProfile = store().group?.announcement ?? null;
    if (fromProfile) {
        store().setAnnouncement({
            status: 'ready',
            announcement: fromProfile,
            error: null,
            errorKind: 'failed'
        });
        return;
    }
    store().setAnnouncement({ status: 'loading', error: null });
    try {
        const json = await groupJson(
            await commands.appVrchatGroupPostsGet({
                groupId,
                n: 1,
                offset: 0,
                ...actingFields(currentActingUserId())
            }),
            groupPath(groupId, '/posts')
        );
        if (seq !== announcementSeq) {
            return;
        }
        const [latest] = groupResponseRows(json, 'posts');
        store().setAnnouncement({
            status: 'ready',
            announcement: normalizeGroupAnnouncement(latest ?? null),
            error: null,
            errorKind: 'failed'
        });
    } catch (error) {
        if (seq !== announcementSeq) {
            return;
        }
        store().setAnnouncement({
            status: 'error',
            announcement: null,
            error: describeMobileCommandError(error),
            errorKind: 'failed'
        });
    }
}

/* ------------------------------------------------------------------ */
/* 转让                                                                 */
/* ------------------------------------------------------------------ */

/** 转让候选搜索（≥ 3 字符；剔除群主自己）。 */
export async function searchMobileGroupTransferCandidates(
    query: string
): Promise<void> {
    const groupId = requireGroupId();
    const normalized = query.trim();
    const seq = ++transferSearchSeq;
    transferCheckSeq += 1;
    store().setTransfer({
        query,
        candidates: [],
        searchError: null,
        checkStatus: 'idle',
        checkedUserId: '',
        checkedLabel: '',
        requirements: [],
        checkError: null
    });
    if (!groupId || normalized.length < GROUP_TRANSFER_MIN_SEARCH_LENGTH) {
        store().setTransfer({ searchStatus: 'idle' });
        return;
    }
    if (!isMobileHostAvailable()) {
        store().setTransfer({ searchStatus: 'error', searchError: null });
        return;
    }
    store().setTransfer({ searchStatus: 'loading' });
    try {
        const json = await groupJson(
            await commands.appVrchatGroupMembersSearch({
                groupId,
                n: GROUP_TRANSFER_SEARCH_PAGE_SIZE,
                offset: 0,
                query: normalized,
                ...actingFields(currentActingUserId())
            }),
            groupPath(groupId, '/members/search')
        );
        if (seq !== transferSearchSeq) {
            return;
        }
        const rows = groupResponseRows(json, 'results')
            .map(normalizeGroupMemberRow)
            .filter((row) => Boolean(row.userId));
        store().setTransfer({
            searchStatus: 'ready',
            candidates: filterTransferCandidates(
                rows,
                store().group?.ownerId ?? ''
            ),
            searchError: null
        });
    } catch (error) {
        if (seq !== transferSearchSeq) {
            return;
        }
        store().setTransfer({
            searchStatus: 'error',
            candidates: [],
            searchError: describeMobileCommandError(error)
        });
    }
}

/** 选中候选 → 可行性检查（`app__vrchat_group_transfer_check`）。 */
export async function checkMobileGroupTransfer(
    targetUserId: string,
    targetLabel: string
): Promise<void> {
    const groupId = requireGroupId();
    const target = targetUserId.trim();
    const seq = ++transferCheckSeq;
    store().setTransfer({
        checkStatus: 'loading',
        checkedUserId: target,
        checkedLabel: targetLabel,
        requirements: [],
        checkError: null
    });
    if (!groupId || !target || !isMobileHostAvailable()) {
        store().setTransfer({
            checkStatus: 'error',
            checkError: null
        });
        return;
    }
    try {
        const json = await groupJson(
            await commands.appVrchatGroupTransferCheck(
                { groupId, transferTargetId: target },
                currentActingUserId()
            ),
            groupPath(groupId, '/transfer')
        );
        if (seq !== transferCheckSeq) {
            return;
        }
        const requirements = parseGroupTransferRequirements(json);
        store().setTransfer({
            checkStatus: 'ready',
            requirements,
            checkError: null
        });
    } catch (error) {
        if (seq !== transferCheckSeq) {
            return;
        }
        store().setTransfer({
            checkStatus: 'error',
            checkedUserId: '',
            checkedLabel: '',
            requirements: [],
            checkError: describeMobileCommandError(error)
        });
    }
}

/* ------------------------------------------------------------------ */
/* 写操作                                                               */
/* ------------------------------------------------------------------ */

async function runGroupAction(
    key: string,
    successKey: string,
    run: () => Promise<string | void>
): Promise<boolean> {
    const state = store();
    if (state.action.running) {
        return false;
    }
    state.setAction({
        running: key,
        errorKey: null,
        error: null,
        successKey: null
    });
    try {
        const override = await run();
        store().setAction({
            running: null,
            successKey: typeof override === 'string' ? override : successKey,
            error: null
        });
        return true;
    } catch (error) {
        store().setAction({
            running: null,
            successKey: null,
            errorKey: key,
            error: describeMobileCommandError(error)
        });
        return false;
    }
}

function requireActionIds(userId?: string): {
    groupId: string;
    userId: string;
} {
    const groupId = requireGroupId();
    const normalizedUserId = (userId ?? '').trim();
    if (!groupId || !normalizedUserId) {
        throw new Error('Group action requires a group id and a user id.');
    }
    return { groupId, userId: normalizedUserId };
}

/** 加入群组（收到邀请时也是它：桌面「接受邀请」= `joinGroup`）。 */
export async function joinMobileGroup(): Promise<boolean> {
    const groupId = requireGroupId();
    if (!groupId) {
        return false;
    }
    return runGroupAction('join', 'groupdetail.joined', async () => {
        const json = await groupJson(
            await commands.appVrchatGroupJoin({
                groupId,
                ...actingFields(currentActingUserId())
            }),
            groupPath(groupId, '/join')
        );
        await refreshProfileAfterAction(json);
        // 桌面同口径：加入方式要申请时后端返回 `requested`，提示文案不同。
        return normalizeMembershipStatus(json) === 'requested'
            ? 'groupdetail.join_requested'
            : undefined;
    });
}

/** 退出群组（破坏性：调用方必须先二次确认）。 */
export async function leaveMobileGroup(): Promise<boolean> {
    const groupId = requireGroupId();
    if (!groupId) {
        return false;
    }
    return runGroupAction('leave', 'groupdetail.left', async () => {
        const json = await groupJson(
            await commands.appVrchatGroupLeave({
                groupId,
                ...actingFields(currentActingUserId())
            }),
            groupPath(groupId, '/leave')
        );
        await refreshProfileAfterAction(json);
    });
}

/** 取消入群申请。 */
export async function cancelMobileGroupJoinRequest(): Promise<boolean> {
    const groupId = requireGroupId();
    if (!groupId) {
        return false;
    }
    return runGroupAction(
        'cancel-request',
        'groupdetail.request_cancelled',
        async () => {
            await groupJson(
                await commands.appVrchatGroupRequestCancel({
                    groupId,
                    ...actingFields(currentActingUserId())
                }),
                groupPath(groupId, '/requests')
            );
            await refreshProfileAfterAction();
        }
    );
}

/** 屏蔽群组。 */
export async function blockMobileGroup(): Promise<boolean> {
    const groupId = requireGroupId();
    if (!groupId) {
        return false;
    }
    return runGroupAction('block', 'groupdetail.blocked', async () => {
        await groupJson(
            await commands.appVrchatGroupBlock({
                groupId,
                ...actingFields(currentActingUserId())
            }),
            groupPath(groupId, '/block')
        );
        await refreshProfileAfterAction();
    });
}

/** 取消屏蔽（`userId` = 执行动作的账号，桌面同口径）。 */
export async function unblockMobileGroup(userId: string): Promise<boolean> {
    return runGroupAction('unblock', 'groupdetail.unblocked', async () => {
        const { groupId, userId: target } = requireActionIds(userId);
        await groupJson(
            await commands.appVrchatGroupUnblock({
                groupId,
                userId: target,
                ...actingFields(currentActingUserId())
            }),
            groupPath(groupId, `/members/${encodeURIComponent(target)}`)
        );
        await refreshProfileAfterAction();
    });
}

/** 拒绝收到的邀请（`app__vrchat_group_invite_decline`，`userId` = 执行账号）。 */
export async function declineMobileGroupInvite(
    userId: string
): Promise<boolean> {
    return runGroupAction(
        'decline-invite',
        'groupdetail.invite_declined',
        async () => {
            const { groupId, userId: target } = requireActionIds(userId);
            await groupJson(
                await commands.appVrchatGroupInviteDecline({
                    groupId,
                    userId: target,
                    ...actingFields(currentActingUserId())
                }),
                groupPath(groupId, `/members/${encodeURIComponent(target)}`)
            );
            await refreshProfileAfterAction();
        }
    );
}

/** 代表 / 取消代表群组。 */
export async function setMobileGroupRepresentation(
    isRepresenting: boolean
): Promise<boolean> {
    const groupId = requireGroupId();
    if (!groupId) {
        return false;
    }
    return runGroupAction(
        'represent',
        isRepresenting
            ? 'groupdetail.represent_on_done'
            : 'groupdetail.represent_off_done',
        async () => {
            await groupJson(
                await commands.appVrchatGroupRepresentationSet({
                    groupId,
                    isRepresenting,
                    ...actingFields(currentActingUserId())
                }),
                groupPath(groupId, '/representation')
            );
            await refreshProfileAfterAction();
        }
    );
}

/** 删除群组（破坏性：调用方必须先二次确认）。 */
export async function deleteMobileGroup(): Promise<boolean> {
    const groupId = requireGroupId();
    if (!groupId) {
        return false;
    }
    return runGroupAction('delete', 'groupdetail.group_deleted', async () => {
        await groupJson(
            await commands.appVrchatGroupDelete({
                groupId,
                ...actingFields(currentActingUserId())
            }),
            groupPath(groupId)
        );
    });
}

/** 踢出成员（破坏性：调用方必须先二次确认）。 */
export async function kickMobileGroupMember(userId: string): Promise<boolean> {
    return runGroupAction('kick', 'groupdetail.kicked', async () => {
        const { groupId, userId: target } = requireActionIds(userId);
        await groupJson(
            await commands.appVrchatGroupMemberKick({
                groupId,
                userId: target,
                ...actingFields(currentActingUserId())
            }),
            groupPath(groupId, `/members/${encodeURIComponent(target)}`)
        );
        store().removeMemberRow(target);
    });
}

/** 封禁成员（破坏性：调用方必须先二次确认）。 */
export async function banMobileGroupMember(userId: string): Promise<boolean> {
    return runGroupAction('ban', 'groupdetail.banned', async () => {
        const { groupId, userId: target } = requireActionIds(userId);
        await groupJson(
            await commands.appVrchatGroupMemberBan({
                groupId,
                userId: target,
                ...actingFields(currentActingUserId())
            }),
            groupPath(groupId, '/bans')
        );
        store().removeMemberRow(target);
    });
}

/** 解封。 */
export async function unbanMobileGroupMember(userId: string): Promise<boolean> {
    return runGroupAction('unban', 'groupdetail.unbanned', async () => {
        const { groupId, userId: target } = requireActionIds(userId);
        await groupJson(
            await commands.appVrchatGroupMemberUnban({
                groupId,
                userId: target,
                ...actingFields(currentActingUserId())
            }),
            groupPath(groupId, `/bans/${encodeURIComponent(target)}`)
        );
        store().removeModerationRow('bans', target);
    });
}

/** 发送群组邀请（`userId` = 被邀请的人）。 */
export async function sendMobileGroupInvite(userId: string): Promise<boolean> {
    return runGroupAction(
        'invite-send',
        'groupdetail.invite_sent',
        async () => {
            const { groupId, userId: target } = requireActionIds(userId);
            await groupJson(
                await commands.appVrchatGroupInviteSend({
                    groupId,
                    userId: target,
                    ...actingFields(currentActingUserId())
                }),
                groupPath(groupId, '/invites')
            );
            await loadMobileGroupModeration('invites');
        }
    );
}

/** 撤回已发出的邀请。 */
export async function revokeMobileGroupInvite(
    userId: string
): Promise<boolean> {
    return runGroupAction(
        'invite-revoke',
        'groupdetail.invite_revoked',
        async () => {
            const { groupId, userId: target } = requireActionIds(userId);
            await groupJson(
                await commands.appVrchatGroupInviteDelete({
                    groupId,
                    userId: target,
                    ...actingFields(currentActingUserId())
                }),
                groupPath(groupId, `/invites/${encodeURIComponent(target)}`)
            );
            store().removeModerationRow('invites', target);
        }
    );
}

/** 处理入群申请（接受 / 拒绝 / 拒绝并屏蔽）。 */
export async function respondMobileGroupJoinRequest(
    userId: string,
    action: 'accept' | 'reject',
    block = false
): Promise<boolean> {
    return runGroupAction(
        `request-${action}`,
        action === 'accept'
            ? 'groupdetail.request_accepted'
            : 'groupdetail.request_rejected',
        async () => {
            const { groupId, userId: target } = requireActionIds(userId);
            await groupJson(
                await commands.appVrchatGroupJoinRequestRespond({
                    groupId,
                    userId: target,
                    action,
                    block,
                    ...actingFields(currentActingUserId())
                }),
                groupPath(groupId, `/requests/${encodeURIComponent(target)}`)
            );
            store().removeModerationRow('requests', target);
        }
    );
}

/** 给成员加 / 删角色；`nextRoleIds` 只在成功后写回成员行。 */
export async function setMobileGroupMemberRole(
    userId: string,
    roleId: string,
    assigned: boolean,
    nextRoleIds: readonly string[]
): Promise<boolean> {
    return runGroupAction(
        assigned ? 'role-add' : 'role-remove',
        assigned ? 'groupdetail.role_added' : 'groupdetail.role_removed',
        async () => {
            const { groupId, userId: target } = requireActionIds(userId);
            const normalizedRoleId = roleId.trim();
            if (!normalizedRoleId) {
                throw new Error('Group role action requires a role id.');
            }
            const input = {
                groupId,
                userId: target,
                roleId: normalizedRoleId,
                ...actingFields(currentActingUserId())
            };
            const path = groupPath(
                groupId,
                `/members/${encodeURIComponent(target)}/roles/${encodeURIComponent(normalizedRoleId)}`
            );
            await groupJson(
                assigned
                    ? await commands.appVrchatGroupMemberRoleAdd(input)
                    : await commands.appVrchatGroupMemberRoleRemove(input),
                path
            );
            store().patchMemberRow(target, { roleIds: [...nextRoleIds] });
        }
    );
}

/** 保存公告（桌面口径：公告 = 最新一条群组帖子，编辑走 `post/edit`）。 */
export async function saveMobileGroupAnnouncement(input: {
    postId: string;
    title: string;
    text: string;
    visibility: string;
    roleIds: readonly string[];
    sendNotification: boolean;
    imageId: string | null;
}): Promise<boolean> {
    return runGroupAction(
        'announcement',
        'groupdetail.announcement_saved',
        async () => {
            const groupId = requireGroupId();
            const postId = input.postId.trim();
            if (!groupId || !postId) {
                throw new Error('Announcement edit requires a post id.');
            }
            await groupJson(
                await commands.appVrchatGroupPostEdit({
                    groupId,
                    postId,
                    params: {
                        title: input.title.trim(),
                        text: input.text.trim(),
                        sendNotification: input.sendNotification,
                        visibility:
                            input.visibility === 'public' ? 'public' : 'group',
                        roleIds: [...input.roleIds],
                        imageId: input.imageId
                    },
                    ...actingFields(currentActingUserId())
                }),
                groupPath(groupId, `/posts/${encodeURIComponent(postId)}`)
            );
            // 先刷群组资料（资料里可能带着 `announcement`），再重读公告，
            // 否则会拿刷新前的旧公告盖掉刚保存的内容。
            await refreshProfileAfterAction();
            await loadMobileGroupAnnouncement();
        }
    );
}

/** 发起转让（不可逆：调用方必须先二次确认）。 */
export async function requestMobileGroupTransfer(
    targetUserId: string
): Promise<boolean> {
    return runGroupAction(
        'transfer',
        'groupdetail.transfer_submitted',
        async () => {
            const groupId = requireGroupId();
            const target = targetUserId.trim();
            if (!groupId || !target) {
                throw new Error('Group transfer requires a target user id.');
            }
            await groupJson(
                await commands.appVrchatGroupTransfer(
                    { groupId, transferTargetId: target },
                    currentActingUserId()
                ),
                groupPath(groupId, '/transfer')
            );
            store().setTransfer({
                query: '',
                searchStatus: 'idle',
                candidates: [],
                searchError: null,
                checkStatus: 'idle',
                checkedUserId: '',
                checkedLabel: '',
                requirements: [],
                checkError: null
            });
            await refreshProfileAfterAction();
        }
    );
}

/** 取消进行中的转让。 */
export async function cancelMobileGroupTransfer(): Promise<boolean> {
    return runGroupAction(
        'transfer-cancel',
        'groupdetail.transfer_cancelled',
        async () => {
            const groupId = requireGroupId();
            if (!groupId) {
                throw new Error('Group transfer cancel requires a group id.');
            }
            await groupJson(
                await commands.appVrchatGroupTransferCancel(
                    { groupId },
                    currentActingUserId()
                ),
                groupPath(groupId, '/transfer')
            );
            await refreshProfileAfterAction();
        }
    );
}

function normalizeMembershipStatus(json: unknown): string {
    if (!json || typeof json !== 'object') {
        return '';
    }
    const value = (json as Record<string, unknown>).membershipStatus;
    return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

/** 测试 / 离开页面时清空镜像。 */
export function resetMobileGroupDetail(): void {
    useMobileGroupDetailStore.getState().reset();
}
