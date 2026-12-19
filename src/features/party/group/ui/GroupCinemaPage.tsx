// 群组频道的放映厅页面（路由 `/channel/group/:groupId/cinema`）。
//
// 界面直接复用普通频道的放映厅（`CinemaView`），只是状态与操作换成群组频道的来源
// （`groupCinemaSource.ts`），右侧聊天换成群组频道的聊天。
//
// 进入页面 = 参加这个群的放映厅，离开页面时退出（`CinemaView` 负责）；直接打开这个
// 地址而频道还没打开时，先把频道打开。会话什么时候关由 `GroupChannelSessionHost` 决定
// （还停在群组频道页 / 还停在活动里就留着），页面自己不调 `close()`。

import { useEffect, useMemo, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import { CinemaView } from '@/features/party/cinema';
import { useRuntimeStore } from '@/state/runtimeStore';

import { runGroupChannelActionDetailed, useGroupChannelStore } from './core';
import { GroupChannelChat } from './GroupChannelChat';
import { toastGroupChannelError } from './groupChannelFeedback';
import { GroupChannelBanDialog } from './GroupChannelMembers';
import {
    createGroupCinemaActions,
    useGroupCinemaView
} from './groupCinemaSource';
import { useGroupChannelModeration } from './useGroupChannelModeration';

export function GroupCinemaPage(): JSX.Element {
    const { t } = useTranslation();
    const params = useParams();
    const groupId = String(params.groupId ?? '').trim();
    const active = useGroupChannelStore((state) => state.active);
    // 会话被服务器终止（被封禁 / 已经不是成员）：不要再自动重开，重试由用户手动发起。
    const sessionError = useGroupChannelStore((state) =>
        groupId && state.sessionError?.groupId === groupId
            ? state.sessionError.code
            : null
    );
    const myUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const view = useGroupCinemaView(groupId);
    const actions = useMemo(() => createGroupCinemaActions(groupId), [groupId]);
    const open = active !== null && active.groupId === groupId;
    const myRole = open ? active.snapshot.me.role : null;
    // 禁言 / 封禁的状态与群组频道页一样统一放在页面这一层（聊天里的成员名片用）。
    const moderation = useGroupChannelModeration({ myRole, myUserId, t });

    // 直接打开放映厅地址时频道还没打开：先打开（群组频道页自己也是这么做的）。
    useEffect(() => {
        if (!groupId || open || sessionError) {
            return;
        }
        void runGroupChannelActionDetailed((controller) =>
            controller.open(groupId)
        ).then((outcome) => {
            if (!outcome.ok) {
                toastGroupChannelError(t, outcome.error);
            }
        });
    }, [groupId, open, sessionError, t]);

    return (
        <>
            <CinemaView
                view={view}
                actions={actions}
                chat={
                    open ? (
                        <div className="flex min-h-0 flex-1 flex-col">
                            <GroupChannelChat
                                active={active}
                                myUserId={myUserId}
                                memberActions={moderation.memberActions}
                                density="slim"
                            />
                        </div>
                    ) : null
                }
                // 群组频道没有频道邀请（成员身份由 VRChat 群组决定）。
                invite={null}
                guideText={t('view.channel_group.cinema_guide')}
                guideActionText={t('view.channel_group.back_to_group')}
            />
            <GroupChannelBanDialog
                request={moderation.banRequest}
                busy={moderation.banBusy}
                onConfirm={moderation.confirmBan}
                onCancel={moderation.dismissBan}
            />
        </>
    );
}
