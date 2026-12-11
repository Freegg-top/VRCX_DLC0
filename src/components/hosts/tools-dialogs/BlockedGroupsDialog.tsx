import { RefreshCwIcon, UsersIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    AccountBoundActionTooltip,
    useAccountBoundActionLock
} from '@/components/accounts/accountBoundActionLock';
import { groupIdForRow } from '@/components/dialogs/user-dialog/userDialogGroupRows';
import { EmptyState } from '@/components/layout/PageScaffold';
import type { LoadStatus } from '@/domain/shared/types';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import { cn } from '@/lib/utils';
import { commands } from '@/platform/tauri/bindings';
import groupProfileRepository, {
    type GroupProfileRecord
} from '@/repositories/groupProfileRepository';
import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import {
    actingUserIdFields,
    actionErrorTitle,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { openGroupDialog } from '@/services/dialogService';
import { convertFileUrlToImageUrl } from '@/services/entityMediaService';
import { toast } from '@/services/toastService';
import { isRecord } from '@/shared/utils/record';
import { useModalStore } from '@/state/modalStore';
import { useOwnerDataScope } from '@/state/ownerDataScope';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';

/**
 * 我屏蔽的群组。
 *
 * 机制照旧版 `src/views/Tools/dialogs/BlockedGroupsDialog.vue`（逐条保留）：
 * 打开即取数、刷新按钮（加载中禁用 + 图标旋转）、行 = 头像（无图回退 Users 图标）+
 * 名称（点击打开群组对话框）+ `shortCode.discriminator · memberCount` + 「取消屏蔽」
 * 按钮、取消屏蔽前确认、成功后把该行移出列表、空态。
 *
 * 旧版没有、这里按要求补上的只有一处：取数 / 动作失败要显示后端原文（不吞错），
 * 取数失败给「重试」，动作失败弹 error toast。
 *
 * 命令形态与 `features/my-groups/useMyGroupMembershipLists.ts` 完全一致：
 * - 列表 `app__vrchat_group_membership_list_get({ userId, status: 'userblocked' })`，
 *   `actingUserId` 在 **input 字段**里，缺省不带字段；
 * - 解除屏蔽走仓储封装 `groupProfileRepository.unblockGroup({ groupId, userId })`
 *   → `app__vrchat_group_unblock({ groupId, userId })`（该账号自己的 id）。
 *
 * 多账号：视角账号 = 聚焦账号，否则会话账号；聚合态（未聚焦）下「取消屏蔽」禁用并
 * 提示「聚焦账号后可用」，仓储层 / 动作守卫再兜一道，绝不以隐藏会话账号执行。
 */
export function BlockedGroupsDialog({
    open,
    onOpenChange
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-2xl">
                {open ? <BlockedGroupsDialogBody /> : null}
            </DialogContent>
        </Dialog>
    );
}

async function fetchBlockedGroupRows(
    userId: string
): Promise<GroupProfileRecord[]> {
    const response = unwrapVrchatResponse<unknown>(
        await commands.appVrchatGroupMembershipListGet({
            userId,
            status: 'userblocked',
            // 聚焦非活跃账号 → 以该账号的隔离客户端读它的已屏蔽群组；
            // 缺省不带字段（零回归）。
            ...actingUserIdFields(resolveActingUserId())
        }),
        `users/${encodeURIComponent(userId)}/groups/userblocked`
    );
    const rows = Array.isArray(response.json) ? response.json : [];
    return rows
        .filter(isRecord)
        .map((row) => groupProfileRepository.normalize(row));
}

function useBlockedGroups(currentUserId: string | null) {
    const { t } = useTranslation();
    const confirm = useModalStore((state) => state.confirm);
    const [rows, setRows] = useState<GroupProfileRecord[]>([]);
    const [status, setStatus] = useState<LoadStatus>('idle');
    const [error, setError] = useState<unknown>(null);
    const [busyGroupId, setBusyGroupId] = useState('');
    const loadSequenceRef = useRef(0);

    const load = useCallback(async () => {
        const sequence = loadSequenceRef.current + 1;
        loadSequenceRef.current = sequence;
        setRows([]);
        setError(null);
        if (!currentUserId) {
            setStatus('idle');
            return;
        }
        setStatus('running');
        try {
            const nextRows = await fetchBlockedGroupRows(currentUserId);
            if (loadSequenceRef.current !== sequence) {
                return;
            }
            setRows(nextRows);
            setStatus('ready');
        } catch (loadError) {
            if (loadSequenceRef.current !== sequence) {
                return;
            }
            setError(loadError);
            setStatus('error');
        }
    }, [currentUserId]);

    useEffect(() => {
        void load();
    }, [load]);

    function removeRow(groupId: string) {
        setRows((current) =>
            current.filter((row) => groupIdForRow(row) !== groupId)
        );
    }

    async function unblockGroup(row: GroupProfileRecord) {
        const groupId = groupIdForRow(row);
        if (!groupId || busyGroupId || !currentUserId) {
            return;
        }
        const result = await confirm({
            title: t('confirm.title'),
            description: t('confirm.unblock_group')
        });
        if (!result.ok) {
            return;
        }
        setBusyGroupId(groupId);
        try {
            // 聚合态只读：解除屏蔽要改某个账号的拉黑名单。
            throwIfAccountBoundActionLocked();
            await groupProfileRepository.unblockGroup({
                groupId,
                userId: currentUserId
            });
            removeRow(groupId);
        } catch (actionError) {
            toast.add({
                type: 'error',
                title: actionErrorTitle(
                    actionError,
                    t('view.my_groups.membership_action_failed'),
                    // 聚焦副号：透出后端文案（凭据过期等）。
                    resolveActingUserId()
                )
            });
        } finally {
            setBusyGroupId('');
        }
    }

    return { busyGroupId, error, load, rows, status, unblockGroup };
}

function BlockedGroupsDialogBody() {
    const { t } = useTranslation();
    const authUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const ownerScope = useOwnerDataScope();
    // 视角账号：聚焦 → 聚焦账号；单账号 / 聚合 → 会话账号（聚合态动作禁用）。
    const currentUserId =
        (ownerScope?.length === 1 ? ownerScope[0] : '') || authUserId;
    const blocked = useBlockedGroups(currentUserId);
    const { locked, lockHint } = useAccountBoundActionLock();

    return (
        <>
            <DialogHeader>
                <DialogTitle>{t('dialog.blocked_groups.header')}</DialogTitle>
            </DialogHeader>
            <div className="flex items-center">
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="ml-auto"
                    disabled={blocked.status === 'running'}
                    aria-label={t('common.actions.refresh')}
                    onClick={() => void blocked.load()}
                >
                    <RefreshCwIcon
                        className={cn(
                            'size-4',
                            blocked.status === 'running' && 'animate-spin'
                        )}
                    />
                </Button>
            </div>
            <div className="max-h-[60vh] overflow-y-auto">
                {blocked.status === 'error' ? (
                    <EmptyState
                        variant="panel"
                        title={t('common.error.failed_to_load_data')}
                        description={userFacingErrorMessage(blocked.error)}
                    >
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void blocked.load()}
                        >
                            {t('common.action.retry')}
                        </Button>
                    </EmptyState>
                ) : blocked.rows.length === 0 &&
                  blocked.status !== 'running' ? (
                    <EmptyState
                        variant="panel"
                        icon={UsersIcon}
                        title={t('common.no_data')}
                    />
                ) : (
                    blocked.rows.map((row) => (
                        <BlockedGroupRow
                            key={groupIdForRow(row)}
                            row={row}
                            busy={Boolean(blocked.busyGroupId)}
                            locked={locked}
                            lockHint={lockHint}
                            onUnblock={blocked.unblockGroup}
                        />
                    ))
                )}
            </div>
        </>
    );
}

function BlockedGroupRow({
    row,
    busy,
    locked,
    lockHint,
    onUnblock
}: {
    row: GroupProfileRecord;
    busy: boolean;
    locked: boolean;
    lockHint: string;
    onUnblock: (row: GroupProfileRecord) => void;
}) {
    const { t } = useTranslation();
    const groupId = groupIdForRow(row);
    const iconUrl = row.iconUrl
        ? convertFileUrlToImageUrl(row.iconUrl, 128)
        : '';

    const unblockButton = (
        <Button
            type="button"
            size="sm"
            variant="outline"
            title={lockHint || undefined}
            disabled={busy || locked}
            onClick={() => onUnblock(row)}
        >
            {t('dialog.blocked_groups.unblock')}
        </Button>
    );

    return (
        <div className="flex items-center gap-3 border-b py-2 last:border-b-0">
            <Avatar className="size-9 flex-none">
                {iconUrl ? (
                    <AvatarImage
                        src={iconUrl}
                        alt={row.name || ''}
                        loading="lazy"
                        className="object-cover"
                    />
                ) : null}
                <AvatarFallback>
                    <UsersIcon className="text-muted-foreground size-4" />
                </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1 text-sm">
                <button
                    type="button"
                    className="block max-w-full cursor-pointer truncate font-medium hover:underline"
                    onClick={() =>
                        openGroupDialog({
                            groupId,
                            title: row.name || undefined
                        })
                    }
                >
                    {row.name}
                </button>
                <div className="text-muted-foreground truncate text-xs">
                    {row.shortCode}.{row.discriminator} · {row.memberCount}
                </div>
            </div>
            {locked ? (
                <AccountBoundActionTooltip locked>
                    {unblockButton}
                </AccountBoundActionTooltip>
            ) : (
                unblockButton
            )}
        </div>
    );
}
