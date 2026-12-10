import {
    BanIcon,
    CheckIcon,
    RefreshCwIcon,
    UsersIcon,
    XIcon
} from 'lucide-react';
import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';
import { useTranslation } from 'react-i18next';

import {
    AccountBoundActionTooltip,
    useAccountBoundActionLock
} from '@/components/accounts/accountBoundActionLock';
import { groupIdForRow } from '@/components/dialogs/user-dialog/userDialogGroupRows';
import { EmptyState, LoadingState } from '@/components/layout/PageScaffold';
import type { LoadStatus } from '@/domain/shared/types';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import { cn } from '@/lib/utils';
import {
    commands,
    type GroupMembershipListStatus
} from '@/platform/tauri/bindings';
import groupProfileRepository, {
    type GroupProfileRecord
} from '@/repositories/groupProfileRepository';
import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import {
    actingUserIdFields,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { openGroupDialog } from '@/services/dialogService';
import { convertFileUrlToImageUrl } from '@/services/entityMediaService';
import { toast } from '@/services/toastService';
import { isRecord } from '@/shared/utils/record';
import { useModalStore } from '@/state/modalStore';
import { useOwnerDataScope } from '@/state/ownerDataScope';
import { useRuntimeStore } from '@/state/runtimeStore';
import { HintTooltip } from '@/ui/hint-tooltip';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/shadcn/tabs';

type GroupInviteTab = 'invited' | 'requested';

const listStatusByTab: Record<GroupInviteTab, GroupMembershipListStatus> = {
    invited: 'invited',
    requested: 'requested'
};

/**
 * 我收到的群组邀请 / 我发出的入群申请。
 *
 * 机制照旧版 `src/views/Tools/dialogs/GroupInvitesDialog.vue`：受邀 / 已申请两个
 * 标签、打开与切标签时取数、刷新、接受 / 拒绝 / 拉黑（受邀）、取消申请（已申请）、
 * 成功后把该行移出列表、拉黑前确认、空态。
 *
 * 命令形态与 `features/my-groups/useMyGroupMembershipLists.ts` 完全一致（复用
 * 仓储层的 join / cancel / block 封装，列表与拒绝邀请直连命令）：
 * - 列表 / 拒绝邀请的 `actingUserId` 在 **input 字段**里，缺省不带字段；
 * - 拒绝邀请必须显式带 `userId`（该账号自己的 id）。
 *
 * 多账号：视角账号 = 聚焦账号，否则会话账号；聚合态（未聚焦）下四个动作全部禁用并
 * 提示「聚焦账号后可用」，仓储层 / 动作守卫再兜一道，绝不以隐藏会话账号执行。
 */
export function GroupInvitesDialog({
    open,
    onOpenChange
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-2xl">
                {open ? <GroupInvitesDialogBody /> : null}
            </DialogContent>
        </Dialog>
    );
}

async function fetchGroupInviteRows(
    userId: string,
    status: GroupMembershipListStatus
): Promise<GroupProfileRecord[]> {
    const response = unwrapVrchatResponse<unknown>(
        await commands.appVrchatGroupMembershipListGet({
            userId,
            status,
            // 聚焦非活跃账号 → 以该账号的隔离客户端读它的受邀 / 申请列表；
            // 缺省不带字段（零回归）。
            ...actingUserIdFields(resolveActingUserId())
        }),
        `users/${encodeURIComponent(userId)}/groups/${status}`
    );
    const rows = Array.isArray(response.json) ? response.json : [];
    return rows
        .filter(isRecord)
        .map((row) => groupProfileRepository.normalize(row));
}

function useGroupInvites(tab: GroupInviteTab, currentUserId: string | null) {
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
            const nextRows = await fetchGroupInviteRows(
                currentUserId,
                listStatusByTab[tab]
            );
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
    }, [currentUserId, tab]);

    useEffect(() => {
        void load();
    }, [load]);

    function removeRow(groupId: string) {
        setRows((current) =>
            current.filter((row) => groupIdForRow(row) !== groupId)
        );
    }

    async function runAction(
        row: GroupProfileRecord,
        action: (groupId: string) => Promise<unknown>,
        successMessage?: string
    ) {
        const groupId = groupIdForRow(row);
        if (!groupId || busyGroupId) {
            return;
        }
        setBusyGroupId(groupId);
        try {
            await action(groupId);
            removeRow(groupId);
            if (successMessage) {
                toast.add({ type: 'success', title: successMessage });
            }
        } catch (actionError) {
            toast.add({
                type: 'error',
                title: userFacingErrorMessage(
                    actionError,
                    t('view.my_groups.membership_action_failed')
                )
            });
        } finally {
            setBusyGroupId('');
        }
    }

    function acceptInvite(row: GroupProfileRecord) {
        return runAction(
            row,
            (groupId) => groupProfileRepository.joinGroup({ groupId }),
            t('view.my_groups.invite_accepted')
        );
    }

    function declineInvite(row: GroupProfileRecord) {
        if (!currentUserId) {
            return Promise.resolve();
        }
        return runAction(row, async (groupId) => {
            // 聚合态只读：拒绝邀请要撤某个账号收到的邀请。
            throwIfAccountBoundActionLocked();
            unwrapVrchatResponse(
                await commands.appVrchatGroupInviteDecline({
                    groupId,
                    userId: currentUserId,
                    // 聚焦非活跃账号 → 以该账号身份拒绝；缺省不带字段（零回归）。
                    ...actingUserIdFields(resolveActingUserId())
                }),
                `groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(currentUserId)}`
            );
        });
    }

    function cancelRequest(row: GroupProfileRecord) {
        return runAction(row, (groupId) =>
            groupProfileRepository.cancelGroupRequest({ groupId })
        );
    }

    async function blockGroup(row: GroupProfileRecord) {
        const result = await confirm({
            title: t('view.my_groups.confirm_block_title'),
            description: row.name || groupIdForRow(row),
            confirmText: t('view.my_groups.block'),
            cancelText: t('common.actions.cancel'),
            destructive: true
        });
        if (!result.ok) {
            return;
        }
        await runAction(row, (groupId) =>
            groupProfileRepository.blockGroup({ groupId })
        );
    }

    return {
        acceptInvite,
        blockGroup,
        busyGroupId,
        cancelRequest,
        declineInvite,
        error,
        load,
        rows,
        status
    };
}

function GroupInvitesDialogBody() {
    const { t } = useTranslation();
    const authUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const ownerScope = useOwnerDataScope();
    // 视角账号：聚焦 → 聚焦账号；单账号 / 聚合 → 会话账号（聚合态动作禁用）。
    const currentUserId =
        (ownerScope?.length === 1 ? ownerScope[0] : '') || authUserId;
    const [activeTab, setActiveTab] = useState<GroupInviteTab>('invited');
    const invites = useGroupInvites(activeTab, currentUserId);
    const { locked, lockHint } = useAccountBoundActionLock();

    return (
        <>
            <DialogHeader>
                <DialogTitle>{t('dialog.group_invites.header')}</DialogTitle>
            </DialogHeader>
            <Tabs
                value={activeTab}
                onValueChange={(value) => {
                    if (value === 'invited' || value === 'requested') {
                        setActiveTab(value);
                    }
                }}
                className="min-h-0"
            >
                <div className="flex items-center gap-2">
                    <TabsList>
                        <TabsTrigger value="invited">
                            {t('dialog.group_invites.invited')}
                        </TabsTrigger>
                        <TabsTrigger value="requested">
                            {t('dialog.group_invites.requested')}
                        </TabsTrigger>
                    </TabsList>
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="ml-auto"
                        disabled={invites.status === 'running'}
                        aria-label={t('common.actions.refresh')}
                        onClick={() => void invites.load()}
                    >
                        <RefreshCwIcon
                            className={cn(
                                'size-4',
                                invites.status === 'running' && 'animate-spin'
                            )}
                        />
                    </Button>
                </div>
                <TabsContent
                    value={activeTab}
                    className="flex min-h-0 flex-col"
                >
                    <GroupInviteList
                        activeTab={activeTab}
                        invites={invites}
                        locked={locked}
                        lockHint={lockHint}
                    />
                </TabsContent>
            </Tabs>
        </>
    );
}

function GroupInviteList({
    activeTab,
    invites,
    locked,
    lockHint
}: {
    activeTab: GroupInviteTab;
    invites: ReturnType<typeof useGroupInvites>;
    locked: boolean;
    lockHint: string;
}) {
    const { t } = useTranslation();

    if (invites.status === 'running') {
        return <LoadingState variant="panel" />;
    }
    if (invites.status === 'error') {
        return (
            <EmptyState
                variant="panel"
                title={t('dialog.group_invites.failed_to_load')}
                description={userFacingErrorMessage(invites.error)}
            >
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void invites.load()}
                >
                    {t('common.action.retry')}
                </Button>
            </EmptyState>
        );
    }
    if (invites.rows.length === 0) {
        return (
            <EmptyState
                variant="panel"
                icon={UsersIcon}
                title={t('common.no_data')}
            />
        );
    }

    return (
        <div className="min-h-0 overflow-y-auto">
            {invites.rows.map((row) => (
                <GroupInviteRow
                    key={groupIdForRow(row)}
                    row={row}
                    activeTab={activeTab}
                    busy={Boolean(invites.busyGroupId)}
                    locked={locked}
                    lockHint={lockHint}
                    onAccept={invites.acceptInvite}
                    onDecline={invites.declineInvite}
                    onCancel={invites.cancelRequest}
                    onBlock={invites.blockGroup}
                />
            ))}
        </div>
    );
}

function GroupInviteRow({
    row,
    activeTab,
    busy,
    locked,
    lockHint,
    onAccept,
    onDecline,
    onCancel,
    onBlock
}: {
    row: GroupProfileRecord;
    activeTab: GroupInviteTab;
    busy: boolean;
    locked: boolean;
    lockHint: string;
    onAccept: (row: GroupProfileRecord) => void;
    onDecline: (row: GroupProfileRecord) => void;
    onCancel: (row: GroupProfileRecord) => void;
    onBlock: (row: GroupProfileRecord) => void;
}) {
    const { t } = useTranslation();
    const groupId = groupIdForRow(row);
    const iconUrl = row.iconUrl
        ? convertFileUrlToImageUrl(row.iconUrl, 128)
        : '';

    return (
        <div className="flex items-center gap-3 border-b py-2 last:border-b-0">
            <Avatar className="size-9">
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
            {activeTab === 'requested' ? (
                <GroupInviteActionButton
                    label={t('view.my_groups.cancel_request')}
                    locked={locked}
                    lockHint={lockHint}
                    disabled={busy}
                    onClick={() => onCancel(row)}
                >
                    <XIcon className="size-4" />
                </GroupInviteActionButton>
            ) : (
                <>
                    <GroupInviteActionButton
                        label={t('view.my_groups.accept_invite')}
                        locked={locked}
                        lockHint={lockHint}
                        disabled={busy}
                        onClick={() => onAccept(row)}
                    >
                        <CheckIcon className="size-4" />
                    </GroupInviteActionButton>
                    <GroupInviteActionButton
                        label={t('view.my_groups.decline_invite')}
                        locked={locked}
                        lockHint={lockHint}
                        disabled={busy}
                        onClick={() => onDecline(row)}
                    >
                        <XIcon className="size-4" />
                    </GroupInviteActionButton>
                    <GroupInviteActionButton
                        label={t('view.my_groups.block')}
                        locked={locked}
                        lockHint={lockHint}
                        disabled={busy}
                        destructive
                        onClick={() => onBlock(row)}
                    >
                        <BanIcon className="size-4" />
                    </GroupInviteActionButton>
                </>
            )}
        </div>
    );
}

function GroupInviteActionButton({
    label,
    locked,
    lockHint,
    disabled,
    destructive = false,
    onClick,
    children
}: {
    label: string;
    locked: boolean;
    lockHint: string;
    disabled: boolean;
    destructive?: boolean;
    onClick: () => void;
    children: ReactNode;
}) {
    const button = (
        <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className={cn(destructive && 'text-destructive')}
            aria-label={label}
            title={lockHint || undefined}
            disabled={disabled || locked}
            onClick={onClick}
        >
            {children}
        </Button>
    );

    if (locked) {
        return (
            <AccountBoundActionTooltip locked>
                {button}
            </AccountBoundActionTooltip>
        );
    }
    return <HintTooltip label={label}>{button}</HintTooltip>;
}
