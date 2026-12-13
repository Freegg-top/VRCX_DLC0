import { RefreshCwIcon, UsersIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import {
    blockMobileGroup,
    cancelMobileGroupJoinRequest,
    declineMobileGroupInvite,
    deleteMobileGroup,
    joinMobileGroup,
    leaveMobileGroup,
    setMobileGroupRepresentation,
    unblockMobileGroup
} from '../../../runtime/mobileGroupDetailController';
import type {
    MobileGroupDetailView,
    MobileGroupProfile
} from './groupDetailModel';
import {
    GroupChip,
    GroupDangerButton,
    GroupPrimaryButton,
    GroupSecondaryButton,
    useGroupConfirm,
    useGroupImageUrl
} from './GroupDetailParts';

/**
 * 群组详情头部：横幅 / 图标 / 名称 / 短码 / 隐私 / 成员数 / 简介 + 操作区。
 *
 * 操作区只画后端命令撑得起来的入口（加入 / 取消申请 / 接受·拒绝邀请 / 退出 /
 * 屏蔽·取消屏蔽 / 代表群组 / 删除群组），权限与可操作性全部来自群组资料里的
 * `myMember` / `ownerId`（桌面 `buildGroupDialogViewState` 同口径）。
 * 破坏性操作（退出 / 屏蔽 / 删除群组）必须先过二次确认。
 */

const PRIVACY_LABEL_KEYS: Record<string, string> = {
    default: 'groupdetail.privacy_default',
    private: 'groupdetail.privacy_private'
};

const JOIN_STATE_LABEL_KEYS: Record<string, string> = {
    open: 'groupdetail.join_state_open',
    request: 'groupdetail.join_state_request',
    invite: 'groupdetail.join_state_invite',
    closed: 'groupdetail.join_state_closed'
};

function membershipLabelKey(view: MobileGroupDetailView): string | null {
    if (view.isMember) {
        return 'groupdetail.membership_member';
    }
    if (view.isInvited) {
        return 'groupdetail.membership_invited';
    }
    if (view.isRequested) {
        return 'groupdetail.membership_requested';
    }
    if (view.isBlocked) {
        return 'groupdetail.membership_blocked';
    }
    if (view.memberStatus) {
        return null;
    }
    return 'groupdetail.membership_none';
}

export function GroupDetailHeader({
    group,
    view,
    actingAccountId,
    busy,
    refreshing,
    onRefresh,
    onDeleted
}: {
    group: MobileGroupProfile;
    view: MobileGroupDetailView;
    /** 执行动作的账号（聚焦账号优先）；拒绝邀请 / 取消屏蔽要它当 userId。 */
    actingAccountId: string;
    busy: boolean;
    /** 手动刷新中（整页不切加载态，只让按钮转圈）。 */
    refreshing: boolean;
    onRefresh: () => void;
    onDeleted: () => void;
}) {
    const { t } = useTranslation('mobile');
    const { request: requestConfirm } = useGroupConfirm();
    const [bannerFailed, setBannerFailed] = useState(false);
    const [descriptionExpanded, setDescriptionExpanded] = useState(false);

    const bannerUrl = useGroupImageUrl(group.bannerUrl, 1024);
    const iconUrl = useGroupImageUrl(group.iconUrl, 256);
    const groupName = group.displayName || group.name || group.id;
    const shortCode = [group.shortCode, group.discriminator]
        .filter(Boolean)
        .join('.');
    const privacyKey = PRIVACY_LABEL_KEYS[group.privacy];
    const joinStateKey = JOIN_STATE_LABEL_KEYS[group.joinState];
    const membershipKey = membershipLabelKey(view);
    const description = group.description.trim();

    const run = (action: () => Promise<boolean>, after?: () => void) => {
        void action().then((ok) => {
            if (ok) {
                after?.();
            }
        });
    };

    return (
        <header className="flex flex-col">
            <div className="bg-muted relative h-32 w-full shrink-0 overflow-hidden">
                {bannerUrl && !bannerFailed ? (
                    <img
                        src={bannerUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        decoding="async"
                        onError={() => setBannerFailed(true)}
                        className="size-full object-cover"
                    />
                ) : null}
                <button
                    type="button"
                    aria-label={t('groupdetail.refresh')}
                    disabled={busy || refreshing}
                    onClick={onRefresh}
                    className="bg-background/70 text-foreground absolute top-2 right-2 flex size-11 items-center justify-center rounded-full backdrop-blur disabled:opacity-60"
                >
                    <RefreshCwIcon
                        className={cn('size-5', refreshing && 'animate-spin')}
                    />
                </button>
            </div>

            <div className="flex flex-col gap-3 px-4 pt-3 pb-2">
                <div className="flex items-end gap-3">
                    <span className="bg-muted border-background -mt-10 size-16 shrink-0 overflow-hidden rounded-2xl border-4">
                        {iconUrl ? (
                            <img
                                src={iconUrl}
                                alt=""
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                decoding="async"
                                className="size-full object-cover"
                            />
                        ) : (
                            <span className="text-muted-foreground flex size-full items-center justify-center">
                                <UsersIcon className="size-6" />
                            </span>
                        )}
                    </span>
                    <div className="flex min-w-0 flex-col">
                        <h2 className="truncate text-lg font-semibold">
                            {groupName}
                        </h2>
                        {shortCode ? (
                            <p className="text-muted-foreground truncate text-sm">
                                {shortCode}
                            </p>
                        ) : null}
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                    {privacyKey ? <GroupChip>{t(privacyKey)}</GroupChip> : null}
                    {joinStateKey ? (
                        <GroupChip>{t(joinStateKey)}</GroupChip>
                    ) : null}
                    {group.memberCount > 0 ? (
                        <GroupChip>
                            {t('groupdetail.members_count', {
                                count: group.memberCount
                            })}
                        </GroupChip>
                    ) : null}
                    {group.onlineMemberCount > 0 ? (
                        <GroupChip>
                            {t('groupdetail.online_count', {
                                count: group.onlineMemberCount
                            })}
                        </GroupChip>
                    ) : null}
                    {membershipKey ? (
                        <GroupChip tone={view.isMember ? 'primary' : 'muted'}>
                            {t(membershipKey)}
                        </GroupChip>
                    ) : null}
                    {view.isRepresenting ? (
                        <GroupChip tone="primary">
                            {t('groupdetail.representing')}
                        </GroupChip>
                    ) : null}
                </div>

                {group.ownerDisplayName || group.ownerId ? (
                    <p className="text-muted-foreground truncate text-xs">
                        {t('groupdetail.owner')}:{' '}
                        <span className="text-foreground">
                            {group.ownerDisplayName || group.ownerId}
                        </span>
                    </p>
                ) : null}

                <div className="flex flex-col gap-1">
                    <p
                        className={cn(
                            'text-sm leading-relaxed break-words whitespace-pre-line',
                            !descriptionExpanded && 'line-clamp-3'
                        )}
                    >
                        {description || t('groupdetail.no_description')}
                    </p>
                    {description.length > 120 ? (
                        <button
                            type="button"
                            onClick={() =>
                                setDescriptionExpanded((value) => !value)
                            }
                            className="text-muted-foreground min-h-11 self-start text-xs underline"
                        >
                            {descriptionExpanded
                                ? t('common.close')
                                : t('groupdetail.description')}
                        </button>
                    ) : null}
                </div>

                {group.rules ? (
                    <p className="text-muted-foreground text-xs leading-relaxed break-words whitespace-pre-line">
                        {t('groupdetail.rules')}: {group.rules}
                    </p>
                ) : null}

                <div className="flex flex-wrap gap-2">
                    {view.isInvited ? (
                        <>
                            <GroupPrimaryButton
                                disabled={busy}
                                onClick={() => run(joinMobileGroup)}
                            >
                                {t('groupdetail.action_accept_invite')}
                            </GroupPrimaryButton>
                            <GroupSecondaryButton
                                disabled={busy || !actingAccountId}
                                onClick={() =>
                                    run(() =>
                                        declineMobileGroupInvite(
                                            actingAccountId
                                        )
                                    )
                                }
                            >
                                {t('groupdetail.action_decline_invite')}
                            </GroupSecondaryButton>
                        </>
                    ) : null}

                    {view.canJoin && !view.isInvited ? (
                        <GroupPrimaryButton
                            disabled={busy}
                            onClick={() => run(joinMobileGroup)}
                        >
                            {t('groupdetail.action_join')}
                        </GroupPrimaryButton>
                    ) : null}

                    {view.isRequested ? (
                        <GroupSecondaryButton
                            disabled={busy}
                            onClick={() => run(cancelMobileGroupJoinRequest)}
                        >
                            {t('groupdetail.action_cancel_request')}
                        </GroupSecondaryButton>
                    ) : null}

                    {view.isMember ? (
                        <GroupSecondaryButton
                            disabled={busy}
                            onClick={() =>
                                run(() =>
                                    setMobileGroupRepresentation(
                                        !view.isRepresenting
                                    )
                                )
                            }
                        >
                            {view.isRepresenting
                                ? t('groupdetail.action_represent_off')
                                : t('groupdetail.action_represent_on')}
                        </GroupSecondaryButton>
                    ) : null}

                    {view.canLeave ? (
                        <GroupDangerButton
                            disabled={busy}
                            onClick={() =>
                                requestConfirm({
                                    title: t('groupdetail.confirm_title'),
                                    description: t(
                                        'groupdetail.confirm_leave',
                                        { name: groupName }
                                    ),
                                    confirmLabel: t('groupdetail.action_leave'),
                                    destructive: true,
                                    run: () => run(leaveMobileGroup)
                                })
                            }
                        >
                            {t('groupdetail.action_leave')}
                        </GroupDangerButton>
                    ) : null}

                    {!view.isMember ? (
                        view.isBlocked ? (
                            <GroupSecondaryButton
                                disabled={busy || !actingAccountId}
                                onClick={() =>
                                    requestConfirm({
                                        title: t('groupdetail.confirm_title'),
                                        description: t(
                                            'groupdetail.confirm_unblock',
                                            { name: groupName }
                                        ),
                                        confirmLabel: t(
                                            'groupdetail.action_unblock'
                                        ),
                                        run: () =>
                                            run(() =>
                                                unblockMobileGroup(
                                                    actingAccountId
                                                )
                                            )
                                    })
                                }
                            >
                                {t('groupdetail.action_unblock')}
                            </GroupSecondaryButton>
                        ) : (
                            <GroupDangerButton
                                disabled={busy}
                                onClick={() =>
                                    requestConfirm({
                                        title: t('groupdetail.confirm_title'),
                                        description: t(
                                            'groupdetail.confirm_block',
                                            { name: groupName }
                                        ),
                                        confirmLabel: t(
                                            'groupdetail.action_block'
                                        ),
                                        destructive: true,
                                        run: () => run(blockMobileGroup)
                                    })
                                }
                            >
                                {t('groupdetail.action_block')}
                            </GroupDangerButton>
                        )
                    ) : null}

                    {view.canDelete ? (
                        <GroupDangerButton
                            disabled={busy}
                            onClick={() =>
                                requestConfirm({
                                    title: t('groupdetail.confirm_title'),
                                    description: t(
                                        'groupdetail.confirm_delete_group',
                                        { name: groupName }
                                    ),
                                    confirmLabel: t(
                                        'groupdetail.action_delete_group'
                                    ),
                                    destructive: true,
                                    run: () => run(deleteMobileGroup, onDeleted)
                                })
                            }
                        >
                            {t('groupdetail.action_delete_group')}
                        </GroupDangerButton>
                    ) : null}
                </div>
            </div>
        </header>
    );
}
