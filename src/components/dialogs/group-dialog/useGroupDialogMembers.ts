import {
    useEffect,
    useEffectEvent,
    useLayoutEffect,
    useRef,
    useState
} from 'react';
import { useTranslation } from 'react-i18next';

import type { GroupMemberRow } from '@/domain/entities/group';
import type { RemoteTabStatus } from '@/domain/shared/types';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import groupProfileRepository from '@/repositories/groupProfileRepository';
import { VRCHAT_API_DEFAULT_PAGE_SIZE } from '@/shared/constants/pagination';

import {
    appendUniqueMemberRows,
    groupMemberRowKey,
    useGroupMemberPages
} from './useGroupMemberPages';

const SEARCH_DEBOUNCE_MS = 300;
/** 权限角色（只有权限、不是管理角色）最多取这么多个；管理角色不设上限，全取。 */
const STAFF_ROLE_FETCH_LIMIT = 8;
/** 管理角色最多翻这么多页，避免大管理团队被截断，也别把请求打爆。 */
const STAFF_ROLE_MAX_PAGES = 5;

/** 要按角色过滤拉取的角色：管理角色全取并翻页，权限角色限量且只拉首页。 */
export type StaffRolePlan = {
    managementRoleIds: string[];
    permissionRoleIds: string[];
};

function resolveStaffRolePlan(
    value: readonly string[] | StaffRolePlan
): StaffRolePlan {
    if (Array.isArray(value)) {
        return {
            managementRoleIds: [...value],
            permissionRoleIds: []
        };
    }
    return value as StaffRolePlan;
}

/**
 * 给按 `roleId` 过滤回来的行打上该角色。
 *
 * 成员列表行本身不带角色 id（`roleIds` / `mRoleIds` 都是空数组），按角色过滤回来的行就是该角色的持有者，
 * 不补上这个标签，群主 / 管理员 / 审核都会落进「所有人」，身份组也对不上。
 */
function withStaffRoleId(row: GroupMemberRow, roleId: string): GroupMemberRow {
    const roleIds = Array.isArray(row.roleIds) ? row.roleIds : [];
    return roleIds.includes(roleId)
        ? row
        : { ...row, roleIds: [...roleIds, roleId] };
}

/** 同一成员命中多个管理角色时合并角色 id，保留首次出现的顺序。 */
function mergeStaffRows(rows: GroupMemberRow[]): GroupMemberRow[] {
    const merged: GroupMemberRow[] = [];
    const indexByKey = new Map<string, number>();
    for (const row of rows) {
        const key = groupMemberRowKey(row);
        const index = key ? indexByKey.get(key) : undefined;
        if (index === undefined) {
            if (key) {
                indexByKey.set(key, merged.length);
            }
            merged.push(row);
            continue;
        }
        const current = merged[index];
        merged[index] = {
            ...current,
            roleIds: Array.from(
                new Set([
                    ...(Array.isArray(current.roleIds) ? current.roleIds : []),
                    ...(Array.isArray(row.roleIds) ? row.roleIds : [])
                ])
            )
        };
    }
    return merged;
}

export async function fetchGroupStaffRows(
    groupId: string,
    roleIds: readonly string[],
    force: boolean
): Promise<GroupMemberRow[]> {
    const staffPages = await Promise.allSettled(
        roleIds.slice(0, STAFF_ROLE_FETCH_LIMIT).map((roleId) =>
            groupProfileRepository.getGroupMembers({
                groupId,
                n: VRCHAT_API_DEFAULT_PAGE_SIZE,
                offset: 0,
                roleId,
                force
            })
        )
    );
    let merged: GroupMemberRow[] = [];
    for (const staffPage of staffPages) {
        if (staffPage.status === 'fulfilled') {
            merged = appendUniqueMemberRows(merged, staffPage.value);
        }
    }
    return merged;
}

export type GroupDialogMembersModel = {
    rows: GroupMemberRow[];
    staffRows: GroupMemberRow[];
    status: RemoteTabStatus;
    error: string;
    loadedCount: number;
    totalCount: number | null;
    hasMore: boolean;
    isLoadingMore: boolean;
    query: string;
    isSearching: boolean;
    searchStatus: RemoteTabStatus;
};

export function useGroupDialogMembers({
    endpoint,
    groupId,
    active,
    totalCount,
    staffRoleIds,
    seedRows
}: {
    endpoint: string;
    groupId: string;
    active: boolean;
    totalCount: number | null;
    staffRoleIds: readonly string[] | StaffRolePlan;
    seedRows: GroupMemberRow[];
}) {
    const { t } = useTranslation();
    const searchFailedMessageRef = useRef('');
    useLayoutEffect(() => {
        searchFailedMessageRef.current = t(
            'dialog.group.members.failed_to_search'
        );
    });
    const pages = useGroupMemberPages(
        (offset, force) =>
            groupProfileRepository.getGroupMembers({
                groupId,
                n: VRCHAT_API_DEFAULT_PAGE_SIZE,
                offset,
                force
            }),
        t('dialog.group.members.failed_to_load')
    );
    const { reset, loadFirstPage } = pages;
    const [staffRows, setStaffRows] = useState<GroupMemberRow[]>([]);
    const [query, setQuery] = useState('');
    const [searchRows, setSearchRows] = useState<GroupMemberRow[]>([]);
    const [searchStatus, setSearchStatus] = useState<RemoteTabStatus>('');
    const [searchError, setSearchError] = useState('');
    const loadedKeyRef = useRef('');
    const staffRequestRef = useRef(0);
    const searchRequestRef = useRef(0);
    const staffRolePlan = resolveStaffRolePlan(staffRoleIds);
    const staffRoleKey = [
        ...staffRolePlan.managementRoleIds,
        '|',
        ...staffRolePlan.permissionRoleIds
    ].join('\n');
    const loadKey = `${endpoint}\n${groupId}`;

    const trimmedQuery = query.trim();
    const isSearching = trimmedQuery.length > 0;

    async function fetchStaffRoleRows(
        roleId: string,
        force: boolean,
        maxPages: number
    ) {
        const rows: GroupMemberRow[] = [];
        for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
            const page = await groupProfileRepository.getGroupMembers({
                groupId,
                n: VRCHAT_API_DEFAULT_PAGE_SIZE,
                offset: pageIndex * VRCHAT_API_DEFAULT_PAGE_SIZE,
                roleId,
                force
            });
            rows.push(...page);
            if (page.length < VRCHAT_API_DEFAULT_PAGE_SIZE) {
                break;
            }
        }
        return rows;
    }

    async function loadStaff(force: boolean) {
        const requestId = ++staffRequestRef.current;
        const { managementRoleIds, permissionRoleIds } = staffRolePlan;
        const targets = [
            ...managementRoleIds.map((roleId) => ({
                roleId,
                maxPages: STAFF_ROLE_MAX_PAGES
            })),
            ...permissionRoleIds
                .slice(0, STAFF_ROLE_FETCH_LIMIT)
                .map((roleId) => ({ roleId, maxPages: 1 }))
        ];
        if (!targets.length) {
            setStaffRows([]);
            return;
        }
        const staffPages = await Promise.allSettled(
            targets.map(({ roleId, maxPages }) =>
                fetchStaffRoleRows(roleId, force, maxPages)
            )
        );
        if (requestId !== staffRequestRef.current) {
            return;
        }
        const tagged: GroupMemberRow[] = [];
        const failedRoleIds = new Set<string>();
        staffPages.forEach((staffPage, index) => {
            const roleId = targets[index].roleId;
            if (staffPage.status !== 'fulfilled') {
                failedRoleIds.add(roleId);
                return;
            }
            for (const row of staffPage.value) {
                tagged.push(withStaffRoleId(row, roleId));
            }
        });
        setStaffRows((current) => {
            const rows = [...tagged];
            // 某个角色的分页失败时，只保留上一轮里「这次失败的角色」标签：
            // 这次成功刷新的角色是权威结果（没回来说明已经不再持有），
            // 整行沿用会把已被撤销的角色又带回来。
            if (failedRoleIds.size) {
                for (const row of current) {
                    const rowRoleIds = Array.isArray(row.roleIds)
                        ? row.roleIds
                        : [];
                    const retainedRoleIds = rowRoleIds.filter((roleId) =>
                        failedRoleIds.has(roleId)
                    );
                    if (retainedRoleIds.length) {
                        rows.push({ ...row, roleIds: retainedRoleIds });
                    }
                }
            }
            return mergeStaffRows(rows);
        });
    }

    function refresh(force: boolean) {
        loadedKeyRef.current = loadKey;
        setSearchError('');
        void loadStaff(force);
        return loadFirstPage(force);
    }

    useEffect(() => {
        reset();
        staffRequestRef.current += 1;
        searchRequestRef.current += 1;
        setStaffRows([]);
        setQuery('');
        setSearchRows([]);
        setSearchStatus('');
        setSearchError('');
    }, [endpoint, groupId, reset]);

    const loadForActiveKey = useEffectEvent(() => {
        if (!active || !groupId) {
            return;
        }
        if (loadedKeyRef.current === loadKey && pages.status !== 'error') {
            return;
        }
        void refresh(false);
    });

    useEffect(() => {
        loadForActiveKey();
    }, [active, endpoint, groupId, staffRoleKey]);

    useEffect(() => {
        if (!active || !groupId || !isSearching) {
            searchRequestRef.current += 1;
            setSearchRows([]);
            setSearchStatus('');
            return undefined;
        }
        const requestId = ++searchRequestRef.current;
        setSearchStatus('running');
        const timer = window.setTimeout(async () => {
            try {
                const results =
                    await groupProfileRepository.getGroupMembersSearch({
                        groupId,
                        query: trimmedQuery,
                        n: VRCHAT_API_DEFAULT_PAGE_SIZE
                    });
                if (requestId !== searchRequestRef.current) {
                    return;
                }
                setSearchRows(results);
                setSearchStatus('ready');
            } catch (searchFailure) {
                if (requestId !== searchRequestRef.current) {
                    return;
                }
                setSearchRows([]);
                setSearchStatus('error');
                setSearchError(
                    userFacingErrorMessage(
                        searchFailure,
                        searchFailedMessageRef.current
                    )
                );
            }
        }, SEARCH_DEBOUNCE_MS);
        return () => {
            window.clearTimeout(timer);
        };
    }, [active, groupId, isSearching, trimmedQuery]);

    const loweredQuery = trimmedQuery.toLowerCase();
    const visibleRows = isSearching
        ? searchStatus === 'ready'
            ? appendUniqueMemberRows(
                  searchRows,
                  pages.rows.filter((row) =>
                      (row.user?.displayName ?? '')
                          .toLowerCase()
                          .includes(loweredQuery)
                  )
              )
            : searchRows
        : pages.status === 'ready' || pages.rows.length
          ? pages.rows
          : seedRows;

    const model: GroupDialogMembersModel = {
        rows: visibleRows,
        staffRows,
        status: pages.status,
        error: pages.error || searchError,
        loadedCount: pages.rows.length,
        totalCount,
        hasMore: !isSearching && pages.hasMore,
        isLoadingMore: pages.loadingMore,
        query,
        isSearching,
        searchStatus
    };

    return {
        model,
        setQuery,
        refresh: () => refresh(true),
        loadMore: pages.loadMore,
        loadAll: () =>
            pages.replaceRows(() =>
                groupProfileRepository.getAllGroupMembers({
                    groupId,
                    force: true
                })
            )
    };
}
