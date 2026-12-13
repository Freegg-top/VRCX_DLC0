import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import { loadMobileGroupRoles } from '../../../runtime/mobileGroupDetailController';
import { useMobileGroupDetailStore } from '../../../state/mobileGroupDetailStore';
import type { MobileGroupRoleRow } from './groupDetailModel';
import { GroupChip, GroupListStateView } from './GroupDetailParts';

/**
 * 角色页签（只读）。
 *
 * 数据来自 `app__vrchat_group_roles_get` + `app__vrchat_group_permissions_get`；
 * 手机端不做角色增删改（桌面在角色对话框里做），这里只把角色与权限列出来。
 * 权限名优先用后端权限目录里的 `displayName`，目录里没有就显示原始键。
 */

function RoleCard({
    role,
    permissionLabels
}: {
    role: MobileGroupRoleRow;
    permissionLabels: Map<string, string>;
}) {
    const { t } = useTranslation('mobile');
    const [expanded, setExpanded] = useState(false);
    const permissions = role.permissions.filter(
        (permission) => permission !== '*'
    );

    return (
        <div className="border-border bg-card flex flex-col gap-2 rounded-xl border px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">
                    {role.name || role.id}
                </span>
                {role.isManagementRole ? (
                    <GroupChip tone="primary">
                        {t('groupdetail.roles_management')}
                    </GroupChip>
                ) : null}
                {role.defaultRole ? (
                    <GroupChip>{t('groupdetail.roles_default')}</GroupChip>
                ) : null}
                {role.isSelfAssignable ? (
                    <GroupChip>
                        {t('groupdetail.roles_self_assignable')}
                    </GroupChip>
                ) : null}
            </div>
            {role.description ? (
                <p className="text-muted-foreground text-xs leading-relaxed break-words">
                    {role.description}
                </p>
            ) : null}
            {permissions.length > 0 ? (
                <>
                    <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => setExpanded((value) => !value)}
                        className="text-muted-foreground min-h-11 self-start text-xs underline"
                    >
                        {t('groupdetail.roles_permissions_count', {
                            count: permissions.length
                        })}
                    </button>
                    {expanded ? (
                        <ul className="flex flex-col gap-1">
                            {permissions.map((permission) => (
                                <li
                                    key={permission}
                                    className="text-xs leading-relaxed break-words"
                                >
                                    {permissionLabels.get(permission) ||
                                        permission}
                                </li>
                            ))}
                        </ul>
                    ) : null}
                </>
            ) : (
                <p className="text-muted-foreground text-xs">
                    {t('groupdetail.roles_no_permissions')}
                </p>
            )}
        </div>
    );
}

export function GroupRolesTab({ groupId }: { groupId: string }) {
    const roles = useMobileGroupDetailStore((state) => state.roles);

    useEffect(() => {
        if (roles.status !== 'idle') {
            return;
        }
        void loadMobileGroupRoles();
    }, [roles.status, groupId]);

    const permissionLabels = new Map(
        roles.permissionCatalog.map((permission) => [
            permission.name,
            permission.displayName || permission.name
        ])
    );

    return (
        <div className="flex flex-col pb-4">
            <GroupListStateView
                status={roles.status}
                error={roles.error}
                errorKind={roles.errorKind}
                failureKey="groupdetail.roles_load_failed"
                emptyKey="groupdetail.roles_empty"
                isEmpty={roles.roles.length === 0}
                onRetry={() => void loadMobileGroupRoles()}
            >
                <div className={cn('mx-4 mt-3 flex flex-col gap-2')}>
                    {roles.roles.map((role) => (
                        <RoleCard
                            key={role.id}
                            role={role}
                            permissionLabels={permissionLabels}
                        />
                    ))}
                </div>
            </GroupListStateView>
        </div>
    );
}
