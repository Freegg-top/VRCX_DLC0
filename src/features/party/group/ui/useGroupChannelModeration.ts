// 群组频道的成员管理状态（禁言 / 封禁）：聊天区（点头像弹出的成员名片）和右栏成员面板
// 共用同一份。
//
// 服务器不返回「谁被禁言了 / 谁被封禁了」，所以这两样只记这次会话里我做过的事；
// 请求没回来之前，对应那个人的按钮全部禁用，失败弹提示。

import { useCallback, useMemo, useState } from 'react';

import { useMinuteNowMs } from '@/lib/useMinuteNowMs';

import type { GroupChannelControllerApi } from '../groupChannelControllerApi';
import type { GroupChannelRole } from './core';
import { runGroupChannelActionDetailed } from './core';
import { toastGroupChannelError } from './groupChannelFeedback';
import type { GroupChannelMemberActions } from './GroupChannelMembers';

const MINUTE_MS = 60_000;

/** 等待确认的封禁请求。 */
export type GroupChannelBanRequest = {
    userId: string;
    displayName: string;
};

export type GroupChannelModeration = {
    memberActions: GroupChannelMemberActions;
    banRequest: GroupChannelBanRequest | null;
    /** 确认框里的「封禁」按钮：这个人正在发请求时禁用。 */
    banBusy: boolean;
    confirmBan: () => void;
    dismissBan: () => void;
};

export function useGroupChannelModeration({
    myRole,
    myUserId,
    t
}: {
    myRole: GroupChannelRole | null;
    myUserId: string | null;
    t: (key: string) => string;
}): GroupChannelModeration {
    const nowMs = useMinuteNowMs();
    const [mutedUntilById, setMutedUntilById] = useState<
        ReadonlyMap<string, number>
    >(() => new Map());
    const [bannedNamesById, setBannedNamesById] = useState<
        ReadonlyMap<string, string>
    >(() => new Map());
    const [banRequest, setBanRequest] = useState<GroupChannelBanRequest | null>(
        null
    );
    const [busyUserId, setBusyUserId] = useState<string | null>(null);

    /** 对某个成员发一次管理请求：请求期间他的按钮禁用；失败弹提示。 */
    const runMemberAction = useCallback(
        async (
            userId: string,
            action: (controller: GroupChannelControllerApi) => Promise<void>
        ): Promise<boolean> => {
            setBusyUserId(userId);
            const outcome = await runGroupChannelActionDetailed(action);
            setBusyUserId((current) => (current === userId ? null : current));
            if (!outcome.ok) {
                toastGroupChannelError(t, outcome.error);
                return false;
            }
            return true;
        },
        [t]
    );

    const handleMute = useCallback(
        (userId: string, minutes: number) => {
            void runMemberAction(userId, (controller) =>
                controller.mute(userId, minutes)
            ).then((ok) => {
                if (!ok) {
                    return;
                }
                setMutedUntilById((current) => {
                    const next = new Map(current);
                    next.set(userId, Date.now() + minutes * MINUTE_MS);
                    return next;
                });
            });
        },
        [runMemberAction]
    );

    const handleUnmute = useCallback(
        (userId: string) => {
            void runMemberAction(userId, (controller) =>
                controller.unmute(userId)
            ).then((ok) => {
                if (!ok) {
                    return;
                }
                setMutedUntilById((current) => {
                    if (!current.has(userId)) {
                        return current;
                    }
                    const next = new Map(current);
                    next.delete(userId);
                    return next;
                });
            });
        },
        [runMemberAction]
    );

    const handleRequestBan = useCallback(
        (userId: string, displayName: string) => {
            setBanRequest({ userId, displayName });
        },
        []
    );

    const handleConfirmBan = useCallback(() => {
        const request = banRequest;
        if (!request) {
            return;
        }
        void runMemberAction(request.userId, (controller) =>
            controller.ban(request.userId)
        ).then((ok) => {
            if (!ok) {
                return;
            }
            setBannedNamesById((current) => {
                const next = new Map(current);
                next.set(request.userId, request.displayName);
                return next;
            });
            setMutedUntilById((current) => {
                if (!current.has(request.userId)) {
                    return current;
                }
                const next = new Map(current);
                next.delete(request.userId);
                return next;
            });
            setBanRequest(null);
        });
    }, [banRequest, runMemberAction]);

    const handleUnban = useCallback(
        (userId: string) => {
            void runMemberAction(userId, (controller) =>
                controller.unban(userId)
            ).then((ok) => {
                if (!ok) {
                    return;
                }
                setBannedNamesById((current) => {
                    if (!current.has(userId)) {
                        return current;
                    }
                    const next = new Map(current);
                    next.delete(userId);
                    return next;
                });
            });
        },
        [runMemberAction]
    );

    const memberActions = useMemo<GroupChannelMemberActions>(
        () => ({
            myRole,
            myUserId,
            mutedUntilById,
            bannedNamesById,
            busyUserId,
            nowMs,
            onMute: handleMute,
            onUnmute: handleUnmute,
            onRequestBan: handleRequestBan,
            onUnban: handleUnban
        }),
        [
            myRole,
            myUserId,
            mutedUntilById,
            bannedNamesById,
            busyUserId,
            nowMs,
            handleMute,
            handleUnmute,
            handleRequestBan,
            handleUnban
        ]
    );

    const dismissBan = useCallback(() => setBanRequest(null), []);

    return {
        memberActions,
        banRequest,
        banBusy: banRequest !== null && busyUserId === banRequest.userId,
        confirmBan: handleConfirmBan,
        dismissBan
    };
}
