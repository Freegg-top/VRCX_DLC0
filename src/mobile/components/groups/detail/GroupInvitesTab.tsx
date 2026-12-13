import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    declineMobileGroupInvite,
    joinMobileGroup,
    loadMobileGroupModeration,
    loadMoreMobileGroupModeration,
    respondMobileGroupJoinRequest,
    revokeMobileGroupInvite,
    sendMobileGroupInvite
} from '../../../runtime/mobileGroupDetailController';
import { useMobileGroupDetailStore } from '../../../state/mobileGroupDetailStore';
import { BottomSheet } from '../../feed/BottomSheet';
import { MobileTextField } from '../../MobileTextField';
import {
    GROUP_PERMISSION_INVITES_MANAGE,
    hasGroupPermission,
    type MobileGroupDetailView,
    type MobileGroupModerationRow,
    type MobileGroupProfile
} from './groupDetailModel';
import {
    GroupListStateView,
    GroupLoadMore,
    GroupPrimaryButton,
    GroupSecondaryButton,
    GroupSectionTitle,
    GroupSheetAction,
    GroupUserRow,
    useGroupConfirm
} from './GroupDetailParts';

/**
 * 邀请页签：收到的邀请（接受 / 拒绝）、发送邀请、撤回已发邀请、处理加入申请。
 *
 * - 收到的邀请来自群组资料里的 `myMember.membershipStatus === 'invited'`
 *   （接受 = `group/join`，拒绝 = `group/invite/decline`，桌面同口径）；
 * - 发送 / 撤回 / 审批需要后端给的 `group-invites-manage` 权限，没有就不画入口；
 * - 撤回邀请、拒绝申请、拒绝并屏蔽都是破坏性动作，先二次确认。
 */

function JoinRequestSheet({
    row,
    busy,
    onClose
}: {
    row: MobileGroupModerationRow;
    busy: boolean;
    onClose: () => void;
}) {
    const { t } = useTranslation('mobile');
    const { request: requestConfirm } = useGroupConfirm();

    const accept = () => {
        onClose();
        void respondMobileGroupJoinRequest(row.userId, 'accept', false);
    };

    const reject = (block: boolean, confirmKey: string, labelKey: string) => {
        onClose();
        requestConfirm({
            title: t('groupdetail.confirm_title'),
            description: t(confirmKey, { name: row.displayName }),
            confirmLabel: t(labelKey),
            destructive: true,
            run: () => {
                void respondMobileGroupJoinRequest(row.userId, 'reject', block);
            }
        });
    };

    return (
        <BottomSheet
            open
            title={row.displayName}
            closeLabel={t('groupdetail.action_close')}
            onClose={onClose}
        >
            <div className="flex flex-col">
                <GroupSheetAction disabled={busy} onClick={accept}>
                    {t('groupdetail.invites_request_accept')}
                </GroupSheetAction>
                <GroupSheetAction
                    destructive
                    disabled={busy}
                    onClick={() =>
                        reject(
                            false,
                            'groupdetail.confirm_reject_request',
                            'groupdetail.invites_request_reject'
                        )
                    }
                >
                    {t('groupdetail.invites_request_reject')}
                </GroupSheetAction>
                <GroupSheetAction
                    destructive
                    disabled={busy}
                    onClick={() =>
                        reject(
                            true,
                            'groupdetail.confirm_block_request',
                            'groupdetail.invites_request_block'
                        )
                    }
                >
                    {t('groupdetail.invites_request_block')}
                </GroupSheetAction>
            </div>
        </BottomSheet>
    );
}

export function GroupInvitesTab({
    group,
    view,
    groupId,
    actingAccountId,
    busy
}: {
    group: MobileGroupProfile;
    view: MobileGroupDetailView;
    groupId: string;
    actingAccountId: string;
    busy: boolean;
}) {
    const { t } = useTranslation('mobile');
    const { request: requestConfirm } = useGroupConfirm();

    const invites = useMobileGroupDetailStore((state) => state.invites);
    const requests = useMobileGroupDetailStore((state) => state.requests);

    const [inviteUserId, setInviteUserId] = useState('');
    const [inviteError, setInviteError] = useState('');
    const [requestRow, setRequestRow] =
        useState<MobileGroupModerationRow | null>(null);

    const canManage = hasGroupPermission(
        group,
        GROUP_PERMISSION_INVITES_MANAGE
    );

    useEffect(() => {
        if (!canManage || invites.status !== 'idle') {
            return;
        }
        void loadMobileGroupModeration('invites');
    }, [canManage, invites.status, groupId]);

    useEffect(() => {
        if (!canManage || requests.status !== 'idle') {
            return;
        }
        void loadMobileGroupModeration('requests');
    }, [canManage, requests.status, groupId]);

    const handleSend = () => {
        const target = inviteUserId.trim();
        if (!target) {
            setInviteError(t('groupdetail.invites_send_required'));
            return;
        }
        setInviteError('');
        void sendMobileGroupInvite(target).then((ok) => {
            if (ok) {
                setInviteUserId('');
            }
        });
    };

    return (
        <div className="flex flex-col pb-4">
            {view.isInvited ? (
                <section className="flex flex-col gap-2">
                    <GroupSectionTitle>
                        {t('groupdetail.invites_received_title')}
                    </GroupSectionTitle>
                    <p className="text-muted-foreground px-4 text-xs leading-relaxed">
                        {t('groupdetail.invites_received_hint')}
                    </p>
                    <div className="flex flex-wrap gap-2 px-4">
                        <GroupPrimaryButton
                            disabled={busy}
                            onClick={() => {
                                void joinMobileGroup();
                            }}
                        >
                            {t('groupdetail.action_accept_invite')}
                        </GroupPrimaryButton>
                        <GroupSecondaryButton
                            disabled={busy || !actingAccountId}
                            onClick={() => {
                                void declineMobileGroupInvite(actingAccountId);
                            }}
                        >
                            {t('groupdetail.action_decline_invite')}
                        </GroupSecondaryButton>
                    </div>
                </section>
            ) : null}

            {canManage ? (
                <section className="flex flex-col gap-2">
                    <GroupSectionTitle>
                        {t('groupdetail.invites_send_title')}
                    </GroupSectionTitle>
                    <div className="flex flex-col gap-2 px-4">
                        <MobileTextField
                            label={t('groupdetail.invites_send_label')}
                            value={inviteUserId}
                            hint={t('groupdetail.invites_send_hint')}
                            error={inviteError || undefined}
                            autoCapitalize="none"
                            autoCorrect="off"
                            onChange={(value) => {
                                setInviteUserId(value);
                                if (inviteError) {
                                    setInviteError('');
                                }
                            }}
                        />
                        <GroupPrimaryButton
                            disabled={busy}
                            className="self-start"
                            onClick={handleSend}
                        >
                            {t('groupdetail.invites_send_action')}
                        </GroupPrimaryButton>
                    </div>
                </section>
            ) : null}

            {canManage ? (
                <section className="flex flex-col">
                    <GroupSectionTitle>
                        {t('groupdetail.invites_requests_title')}
                    </GroupSectionTitle>
                    <GroupListStateView
                        status={requests.status}
                        error={requests.error}
                        errorKind={requests.errorKind}
                        failureKey="groupdetail.invites_requests_load_failed"
                        emptyKey="groupdetail.invites_requests_empty"
                        isEmpty={requests.rows.length === 0}
                        onRetry={() =>
                            void loadMobileGroupModeration('requests')
                        }
                    >
                        <div className="border-border bg-card mx-4 overflow-hidden rounded-xl border">
                            {requests.rows.map((row) => (
                                <GroupUserRow
                                    key={row.userId}
                                    displayName={row.displayName}
                                    iconUrl={row.iconUrl}
                                    actionLabel={t(
                                        'groupdetail.invites_requests_title'
                                    )}
                                    onClick={() => setRequestRow(row)}
                                />
                            ))}
                        </div>
                        <GroupLoadMore
                            hasMore={requests.hasMore}
                            loadingMore={requests.loadingMore}
                            error={requests.error}
                            onLoadMore={() =>
                                void loadMoreMobileGroupModeration('requests')
                            }
                        />
                    </GroupListStateView>
                </section>
            ) : null}

            {canManage ? (
                <section className="flex flex-col">
                    <GroupSectionTitle>
                        {t('groupdetail.invites_sent_title')}
                    </GroupSectionTitle>
                    <GroupListStateView
                        status={invites.status}
                        error={invites.error}
                        errorKind={invites.errorKind}
                        failureKey="groupdetail.invites_load_failed"
                        emptyKey="groupdetail.invites_sent_empty"
                        isEmpty={invites.rows.length === 0}
                        onRetry={() =>
                            void loadMobileGroupModeration('invites')
                        }
                    >
                        <div className="border-border bg-card mx-4 overflow-hidden rounded-xl border">
                            {invites.rows.map((row) => (
                                <GroupUserRow
                                    key={row.userId}
                                    displayName={row.displayName}
                                    iconUrl={row.iconUrl}
                                    trailing={
                                        <GroupSecondaryButton
                                            disabled={busy}
                                            onClick={() =>
                                                requestConfirm({
                                                    title: t(
                                                        'groupdetail.confirm_title'
                                                    ),
                                                    description: t(
                                                        'groupdetail.confirm_revoke_invite',
                                                        {
                                                            name: row.displayName
                                                        }
                                                    ),
                                                    confirmLabel: t(
                                                        'groupdetail.invites_revoke'
                                                    ),
                                                    destructive: true,
                                                    run: () => {
                                                        void revokeMobileGroupInvite(
                                                            row.userId
                                                        );
                                                    }
                                                })
                                            }
                                        >
                                            {t('groupdetail.invites_revoke')}
                                        </GroupSecondaryButton>
                                    }
                                />
                            ))}
                        </div>
                        <GroupLoadMore
                            hasMore={invites.hasMore}
                            loadingMore={invites.loadingMore}
                            error={invites.error}
                            onLoadMore={() =>
                                void loadMoreMobileGroupModeration('invites')
                            }
                        />
                    </GroupListStateView>
                </section>
            ) : null}

            {!canManage && !view.isInvited ? (
                <p className="text-muted-foreground px-4 py-10 text-center text-sm">
                    {t('groupdetail.invites_no_permission')}
                </p>
            ) : null}

            {requestRow ? (
                <JoinRequestSheet
                    row={requestRow}
                    busy={busy}
                    onClose={() => setRequestRow(null)}
                />
            ) : null}
        </div>
    );
}
