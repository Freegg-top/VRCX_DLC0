/**
 * 成员实际持有的角色 id：`roleIds` ∪ `mRoleIds`（去重）。
 *
 * 非群主 / 没有「查看角色」权限时 VRChat 只回 `mRoleIds`（管理角色），`roleIds` 可能为空甚至缺失；
 * 只读 `roleIds` 会让管理角色成员落进「所有人」、身份组标签也对不上。
 *
 * 放在独立模块里：成员列表行与资料页信息卡的 `myMember` 都要用同一套合并规则，
 * 而信息卡不该为了一个纯函数把整个成员面板拉进来。
 */
export type MemberRoleSource =
    | {
          roleIds?: unknown;
          mRoleIds?: unknown;
          // 成员行 / myMember 还带着一堆别的字段，别因为多出来的字段不让传。
          [key: string]: unknown;
      }
    | null
    | undefined;

export function memberRoleIds(row: MemberRoleSource): string[] {
    const roleIds = Array.isArray(row?.roleIds) ? row.roleIds : [];
    const managementRoleIds = Array.isArray(row?.mRoleIds) ? row.mRoleIds : [];
    const ids = new Set<string>();
    for (const roleId of [...roleIds, ...managementRoleIds]) {
        if (typeof roleId === 'string' && roleId) {
            ids.add(roleId);
        }
    }
    return Array.from(ids);
}
