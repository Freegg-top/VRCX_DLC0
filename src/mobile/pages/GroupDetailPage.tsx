import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';

import { useMobileAccountScope } from '../components/accounts/useMobileAccountScope';
import { GroupAnnouncementTab } from '../components/groups/detail/GroupAnnouncementTab';
import { GroupBansTab } from '../components/groups/detail/GroupBansTab';
import { GroupDetailHeader } from '../components/groups/detail/GroupDetailHeader';
import {
    buildGroupDetailView,
    GROUP_PERMISSION_BANS_MANAGE,
    GROUP_PERMISSION_INVITES_MANAGE,
    hasGroupPermission,
    resolveGroupActingAccountId,
    resolveGroupActingUserId
} from '../components/groups/detail/groupDetailModel';
import {
    GroupActionStatus,
    GroupConfirmProvider,
    GroupDetailTabBar,
    GroupHostUnavailable,
    GroupLoading,
    type GroupDetailTabId
} from '../components/groups/detail/GroupDetailParts';
import { GroupInvitesTab } from '../components/groups/detail/GroupInvitesTab';
import { GroupMembersTab } from '../components/groups/detail/GroupMembersTab';
import { GroupRolesTab } from '../components/groups/detail/GroupRolesTab';
import { GroupTransferTab } from '../components/groups/detail/GroupTransferTab';
import { SettingsFailure } from '../components/settings/SettingsPrimitives';
import {
    loadMobileGroupDetail,
    reloadMobileGroupDetail
} from '../runtime/mobileGroupDetailController';
import { useMobileGroupDetailStore } from '../state/mobileGroupDetailStore';

/**
 * 群组详情 / 管理页（推入页，路由 `/groups/:groupId`）。
 *
 * - 头部：群组资料 + 操作区（加入 / 取消申请 / 接受·拒绝邀请 / 退出 / 屏蔽 / 代表群组 / 删除群组）；
 * - 页签：成员（搜索 / 角色筛选 / 踢出 / 封禁 / 改角色）、封禁（解封）、
 *   邀请（发送 / 撤回 / 收到的邀请 / 加入申请）、公告（查看 / 编辑）、
 *   角色（只读）、转让（检查 → 二次确认 → 发起 / 取消）；
 * - 整页按**聚焦账号**取数与执行动作：聚焦非活跃账号时所有命令带 `actingUserId`，
 *   否则走主会话（与桌面 `actingIdentityService` 同口径）；聚合态整页锁定（外壳已锁，
 *   这里再兜一道，不发任何命令）；
 * - 加载 / 空态 / 失败态齐全：失败给本地化主文案 + 可展开的原始详情 + 重试。
 */
export function GroupDetailPage() {
    const { t } = useTranslation('mobile');
    const { groupId } = useParams();
    const navigate = useNavigate();
    const { mode, focusedUserId, activeUserId } = useMobileAccountScope();

    const actingUserId = useMemo(
        () => resolveGroupActingUserId({ mode, focusedUserId, activeUserId }),
        [mode, focusedUserId, activeUserId]
    );
    const actingAccountId = useMemo(
        () =>
            resolveGroupActingAccountId({
                mode,
                focusedUserId,
                activeUserId
            }),
        [mode, focusedUserId, activeUserId]
    );

    const profileStatus = useMobileGroupDetailStore(
        (state) => state.profileStatus
    );
    const profileError = useMobileGroupDetailStore(
        (state) => state.profileError
    );
    const profileErrorKind = useMobileGroupDetailStore(
        (state) => state.profileErrorKind
    );
    const group = useMobileGroupDetailStore((state) => state.group);
    const profileRefreshing = useMobileGroupDetailStore(
        (state) => state.profileRefreshing
    );
    const action = useMobileGroupDetailStore((state) => state.action);

    const [activeTab, setActiveTab] = useState<GroupDetailTabId>('members');
    const normalizedGroupId = (groupId ?? '').trim();
    const aggregateLocked = mode === 'aggregate';

    useEffect(() => {
        if (aggregateLocked) {
            return;
        }
        void loadMobileGroupDetail(normalizedGroupId, actingUserId);
    }, [aggregateLocked, normalizedGroupId, actingUserId]);

    useEffect(() => {
        setActiveTab('members');
    }, [normalizedGroupId, actingUserId]);

    if (aggregateLocked) {
        return (
            <div className="mobile-scroll flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                <h2 className="text-base font-semibold">
                    {t('groupdetail.aggregate_locked')}
                </h2>
                <p className="text-muted-foreground text-sm leading-relaxed">
                    {t('groupdetail.aggregate_locked_hint')}
                </p>
            </div>
        );
    }

    if (!normalizedGroupId) {
        return (
            <div className="mobile-scroll flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                <h2 className="text-base font-semibold">
                    {t('groupdetail.missing_group_id')}
                </h2>
                <p className="text-muted-foreground text-sm leading-relaxed">
                    {t('groupdetail.missing_group_id_hint')}
                </p>
            </div>
        );
    }

    if (profileStatus === 'idle' || profileStatus === 'loading') {
        return (
            <div className="mobile-scroll flex min-h-0 flex-1 flex-col">
                <GroupLoading />
            </div>
        );
    }

    if (profileStatus === 'error' || !group) {
        if (profileErrorKind === 'host-unavailable') {
            return (
                <div className="mobile-scroll flex min-h-0 flex-1 flex-col">
                    <GroupHostUnavailable hintKey="groupdetail.host_unavailable_hint" />
                </div>
            );
        }
        if (profileErrorKind === 'not-found') {
            return (
                <div className="mobile-scroll flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <h2 className="text-base font-semibold">
                        {t('groupdetail.not_found')}
                    </h2>
                    <p className="text-muted-foreground text-sm leading-relaxed">
                        {t('groupdetail.not_found_hint')}
                    </p>
                </div>
            );
        }
        return (
            <div className="mobile-scroll flex min-h-0 flex-1 flex-col gap-3 px-4 py-6">
                <SettingsFailure
                    message={t('groupdetail.load_failed')}
                    detail={profileError}
                />
                <button
                    type="button"
                    onClick={() => void reloadMobileGroupDetail()}
                    className="border-border min-h-11 self-start rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                >
                    {t('common.retry')}
                </button>
            </div>
        );
    }

    const view = buildGroupDetailView(group, actingAccountId);
    const canManageBans = hasGroupPermission(
        group,
        GROUP_PERMISSION_BANS_MANAGE
    );
    const canManageInvites = hasGroupPermission(
        group,
        GROUP_PERMISSION_INVITES_MANAGE
    );

    const tabs: GroupDetailTabId[] = ['members'];
    if (canManageBans) {
        tabs.push('bans');
    }
    if (canManageInvites || view.isInvited) {
        tabs.push('invites');
    }
    tabs.push('announcement', 'roles');
    if (view.isOwner || view.hasPendingTransfer) {
        tabs.push('transfer');
    }

    const currentTab = tabs.includes(activeTab) ? activeTab : tabs[0];
    const busy = action.running !== null;

    return (
        <GroupConfirmProvider>
            <div className="mobile-scroll flex min-h-0 flex-1 flex-col pb-6">
                <GroupDetailHeader
                    group={group}
                    view={view}
                    actingAccountId={actingAccountId}
                    busy={busy}
                    refreshing={profileRefreshing}
                    onRefresh={() => void reloadMobileGroupDetail()}
                    onDeleted={() => navigate('/groups', { replace: true })}
                />

                <GroupActionStatus
                    running={action.running}
                    successKey={action.successKey}
                    error={action.error}
                />

                <GroupDetailTabBar
                    tabs={tabs}
                    activeTab={currentTab}
                    onChange={setActiveTab}
                />

                <div role="tabpanel" className="flex min-h-0 flex-1 flex-col">
                    {currentTab === 'members' ? (
                        <GroupMembersTab
                            group={group}
                            groupId={normalizedGroupId}
                            busy={busy}
                        />
                    ) : null}
                    {currentTab === 'bans' ? (
                        <GroupBansTab groupId={normalizedGroupId} busy={busy} />
                    ) : null}
                    {currentTab === 'invites' ? (
                        <GroupInvitesTab
                            group={group}
                            view={view}
                            groupId={normalizedGroupId}
                            actingAccountId={actingAccountId}
                            busy={busy}
                        />
                    ) : null}
                    {currentTab === 'announcement' ? (
                        <GroupAnnouncementTab
                            group={group}
                            view={view}
                            groupId={normalizedGroupId}
                            busy={busy}
                        />
                    ) : null}
                    {currentTab === 'roles' ? (
                        <GroupRolesTab groupId={normalizedGroupId} />
                    ) : null}
                    {currentTab === 'transfer' ? (
                        <GroupTransferTab
                            group={group}
                            view={view}
                            busy={busy}
                        />
                    ) : null}
                </div>
            </div>
        </GroupConfirmProvider>
    );
}
