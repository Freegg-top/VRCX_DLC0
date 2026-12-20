// 群组频道页（路由 `/channel/group/:groupId`）。
//
// 已经在这个群的频道里 → 和普通频道一样的三栏：频道内（左）| 聊天室（中）| 成员（右），
// 顶栏只留返回、群图标、频道名与人数；
// 还没进频道 → 一张状态卡：读取频道信息 / 创建频道 / 请人核实身份 / 加入 / 出错重试。
//
// 进入页面时：
//   - 先 `lookup` 这个群有没有频道；
//   - 频道存在而我还没加入 → 直接发起加入（入口按钮写的就是「加入」）；
//   - 频道不存在 → 群主看到「创建频道」，别人看到「群主尚未创建」；
//   - 已经在频道里 → `open` 开始心跳与长轮询。
//
// 会话什么时候关由 `GroupChannelSessionHost` 决定（还停在群组频道页 / 还停在活动里就留着）：
// 页面离开时**不**自己 `close()` —— 参加一起听后要跳到网易云页面，那边还得靠这个会话同步。
//
// 任何一步失败都不许一直转圈：查询失败 / 打开失败都会落到状态卡上并给出「重试」，
// 临时性失败（网络、凭证刚被轮换、认不出的错误）还会按 2s → 5s → 15s → 60s 自动重试。
// 被群主封禁 / 已经不是成员（`sessionError`）是终态：控制器已经拆掉会话，这里只显示
// 错误卡 + 「返回频道」，不自动重试。

import { ArrowLeftIcon, UsersIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useParams } from 'react-router';

import { AccountBoundPageGate } from '@/components/accounts/AccountBoundPageGate';
import { FadeInImage } from '@/components/media/FadeInImage';
import { convertFileUrlToImageUrl } from '@/services/entityMediaService';
import { useRuntimeStore } from '@/state/runtimeStore';

import { CHANNEL_ROUTE, useChannelStore } from '../../channel/channelStore';
import { runChannelAction } from '../../shell/controller';
import {
    runGroupChannelAction,
    runGroupChannelActionDetailed,
    useGroupChannelStore
} from './core';
import { GroupChannelBackupDialog } from './GroupChannelBackupDialog';
import { GroupChannelChat } from './GroupChannelChat';
import { toastGroupChannelError } from './groupChannelFeedback';
import { readGroupChannelIdentity } from './groupChannelIdentity';
import { GroupChannelBanDialog } from './GroupChannelMembers';
import { GroupChannelMembersPanel } from './GroupChannelMembersPanel';
import { GroupChannelSettingsDialog } from './GroupChannelSettingsDialog';
import { GroupChannelSidePanel } from './GroupChannelSidePanel';
import { GroupChannelStateCard } from './GroupChannelStateCard';
import {
    groupChannelErrorCodeOf,
    groupChannelErrorKey
} from './groupChannelUiUtils';
import { useGroupChannelModeration } from './useGroupChannelModeration';
import { useGroupOwnerStates } from './useGroupOwnerStates';

const HEADER_ICON_BUTTON_CLASS_NAME =
    'relative flex size-7 items-center justify-center rounded-[6px] text-content-secondary transition-colors hover:bg-foreground/10 hover:text-foreground';

/** 临时性失败：第 1 / 2 / 3 次隔多久重试，之后固定 60 秒一次（直到成功或离开页面）。 */
const AUTO_RETRY_DELAYS_MS = [2_000, 5_000, 15_000];
const AUTO_RETRY_STEADY_MS = 60_000;
/** 这些原因是临时的（网络抖动 / 凭证刚被轮换 / 认不出）：自动重试；其余只给「重试」。 */
const AUTO_RETRY_REASONS = new Set(['network', 'unauthorized', 'unknown']);

type LookupEntryLike = {
    exists: boolean;
    joined?: boolean;
    /** 核实过期：按「还没加入」处理，重新走一遍 join。 */
    reverifyRequired?: boolean;
    title?: string;
    groupName?: string;
    groupIconUrl?: string | null;
};

/** 打开频道（lookup + open）这次尝试走到哪一步；失败时带上原因。 */
type OpenAttempt = {
    groupId: string;
    status: 'pending' | 'failed' | 'done';
    error: string | null;
};

/**
 * 临时性失败的自动重试：2s → 5s → 15s → 之后每 60s，直到成功（`reason` 变回 null）或卸载。
 *
 * 重试期间 `reason` 保持不变（失败原因留在卡片上），所以退避会一级级往上走；
 * 一旦成功，`reason` 变回 null，计数归零，下次失败又从 2s 开始。
 */
function useTransientAutoRetry(reason: string | null, retry: () => void): void {
    const attemptRef = useRef(0);
    const retryRef = useRef(retry);
    const [tick, setTick] = useState(0);

    useEffect(() => {
        retryRef.current = retry;
    }, [retry]);

    useEffect(() => {
        if (!reason) {
            attemptRef.current = 0;
            return undefined;
        }
        if (!AUTO_RETRY_REASONS.has(reason)) {
            return undefined;
        }
        const attempt = attemptRef.current;
        const delayMs =
            attempt < AUTO_RETRY_DELAYS_MS.length
                ? AUTO_RETRY_DELAYS_MS[attempt]
                : AUTO_RETRY_STEADY_MS;
        const handle = window.setTimeout(() => {
            attemptRef.current = attempt + 1;
            setTick((value) => value + 1);
            retryRef.current();
        }, delayMs);
        return () => {
            window.clearTimeout(handle);
        };
    }, [reason, tick]);
}

/**
 * 群组频道页：没聚焦任何账号时整页不可用（查询 / 加入 / 打开频道都要以某个账号的身份发请求），
 * 由账号门给出「聚焦账号后可用」+ 账号快捷选择。
 */
export function GroupChannelPage() {
    return (
        <AccountBoundPageGate>
            <GroupChannelPageBody />
        </AccountBoundPageGate>
    );
}

function GroupChannelPageBody() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const params = useParams();
    const groupId = String(params.groupId ?? '').trim();
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const active = useGroupChannelStore((state) => state.active);
    const joining = useGroupChannelStore((state) => state.joining);
    // 会话被服务器终止的原因（被群主封禁 / 已经不是成员）：控制器已经拆掉会话，
    // 这里只显示错误卡，不再自动重试。
    const sessionError = useGroupChannelStore((state) =>
        groupId && state.sessionError?.groupId === groupId
            ? state.sessionError.code
            : null
    );
    const lookupEntry = useGroupChannelStore((state) =>
        groupId ? state.lookup[groupId] : undefined
    );
    // 查询失败的原因（没失败为 null）：控制器把「没发请求 / 请求失败」的原因写在这里。
    const lookupFailure = useGroupChannelStore((state) =>
        groupId ? (state.lookupError?.[groupId] ?? null) : null
    );
    // 群组频道的请求要带频道登录凭证，而凭证只在「允许好友找到我」打开时才有。
    const presenceEnabled = useChannelStore((state) => state.enabled);
    const [backupOpen, setBackupOpen] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [openAttempt, setOpenAttempt] = useState<OpenAttempt | null>(null);
    const joinAttemptRef = useRef<string | null>(null);
    const openAttemptRef = useRef<string | null>(null);
    // 收件箱提示里点了「加入频道」：路由状态 `{ groupChannelInvite: true }`。
    // 「处理过」按 `location.key` 记（同一次挂载里再次带新的邀请状态进来仍会处理），
    // 处理完就把状态清掉，刷新 / 重进页面不会又自动加入。
    const inviteRequested =
        (location.state as { groupChannelInvite?: unknown } | null)
            ?.groupChannelInvite === true;
    const inviteJoinRef = useRef(new Set<string>());

    const entry = lookupEntry as LookupEntryLike | undefined;
    const joined = Boolean(active && active.groupId === groupId);
    const joiningThis = joining && joining.groupId === groupId ? joining : null;
    const busyStatus =
        joiningThis && joiningThis.status !== 'idle'
            ? joiningThis.status
            : null;
    const errorCode = joiningThis?.error ?? null;
    const openPending =
        openAttempt?.groupId === groupId && openAttempt.status === 'pending';
    const openFailure =
        openAttempt?.groupId === groupId && openAttempt.error
            ? openAttempt.error
            : null;
    const openFinished =
        openAttempt?.groupId === groupId && openAttempt.status === 'done';

    // 只在「还没有频道」时查群主（用来决定谁能创建）。
    const groupsWithoutChannel = useMemo(
        () => (entry && entry.exists === false ? [groupId] : []),
        [entry, groupId]
    );
    const ownerLookup = useGroupOwnerStates(
        groupsWithoutChannel,
        currentUserId,
        () => []
    );
    const ownerState = ownerLookup.states[groupId];
    const ownerProfile = ownerLookup.profiles[groupId];

    // 1) 这个群有没有频道（没开「允许好友找到我」时没有凭证，查了也查不到）。
    // 聚焦账号变化时重新查一次（聚合态下这个页面不渲染，聚焦后才会挂载）。
    useEffect(() => {
        if (!groupId || !presenceEnabled) {
            return;
        }
        void runGroupChannelAction((controller) =>
            controller.lookup([groupId])
        );
    }, [groupId, presenceEnabled, currentUserId]);

    // 2) 已经在频道里：开始心跳与长轮询（关闭由 `GroupChannelSessionHost` 负责）。
    useEffect(() => {
        if (!groupId || !joined) {
            return;
        }
        setOpenAttempt((current) => ({
            groupId,
            status: 'pending',
            error: current?.groupId === groupId ? current.error : null
        }));
        void runGroupChannelActionDetailed((controller) =>
            controller.open(groupId)
        ).then((outcome) => {
            if (!outcome.ok) {
                setOpenAttempt({
                    groupId,
                    status: 'failed',
                    error: groupChannelErrorCodeOf(outcome.error) ?? 'unknown'
                });
                toastGroupChannelError(t, outcome.error);
                return;
            }
            setOpenAttempt({ groupId, status: 'done', error: null });
        });
    }, [groupId, joined, t]);

    // 创建 / 加入成功后控制器不会自己打开频道：这里刷新这个群的频道信息，再进入频道。
    const enterChannel = useCallback(() => {
        if (!groupId) {
            return;
        }
        // 手动重试也是一次尝试：记下来，免得自动打开的那个 effect 再补发一次
        openAttemptRef.current = groupId;
        setOpenAttempt((current) => ({
            groupId,
            status: 'pending',
            // 重试期间保留上一次的失败原因：卡片上仍然看得到出了什么事
            error: current?.groupId === groupId ? current.error : null
        }));
        void runGroupChannelActionDetailed(async (controller) => {
            await controller.lookup([groupId]);
            await controller.open(groupId);
        }).then((outcome) => {
            if (!outcome.ok) {
                setOpenAttempt({
                    groupId,
                    status: 'failed',
                    error: groupChannelErrorCodeOf(outcome.error) ?? 'unknown'
                });
                toastGroupChannelError(t, outcome.error);
                return;
            }
            setOpenAttempt({ groupId, status: 'done', error: null });
        });
    }, [groupId, t]);

    const handleJoin = useCallback(() => {
        const identity = readGroupChannelIdentity();
        if (!groupId || !identity) {
            return;
        }
        // 同上：手动重试不再被自动加入的 effect 补发一次
        joinAttemptRef.current = groupId;
        void runGroupChannelActionDetailed((controller) =>
            controller.join(groupId, {
                displayName: identity.displayName,
                avatarUrl: identity.avatarUrl
            })
        ).then((outcome) => {
            if (!outcome.ok) {
                toastGroupChannelError(t, outcome.error);
                return;
            }
            enterChannel();
        });
    }, [groupId, t, enterChannel]);

    const handleCreate = useCallback(() => {
        const identity = readGroupChannelIdentity();
        if (!groupId || !identity) {
            return;
        }
        void runGroupChannelActionDetailed((controller) =>
            controller.create(groupId, {
                displayName: identity.displayName,
                avatarUrl: identity.avatarUrl,
                groupName: ownerProfile?.name ?? '',
                groupIconUrl: ownerProfile?.iconUrl ?? null
            })
        ).then((outcome) => {
            if (!outcome.ok) {
                // 频道其实已经建好（上次创建成功但页面没刷新）：不用再建，直接走加入。
                if (
                    groupChannelErrorCodeOf(outcome.error) === 'already_exists'
                ) {
                    handleJoin();
                    return;
                }
                toastGroupChannelError(t, outcome.error);
                return;
            }
            enterChannel();
        });
    }, [groupId, ownerProfile, t, enterChannel, handleJoin]);

    // 3a) 收件箱提示里点了「加入频道」：带着 `groupChannelInvite` 路由状态进来时，
    //     等到能下结论（身份就绪、频道信息查回来了、不在忙）就处理这一次邀请：
    //     不需要 / 不能加入（已经是成员、频道不存在、会话被终止）→ 只把路由状态清掉；
    //     该加入 → 走 `handleJoin`，和点「加入频道」按钮完全一样。
    //     必须排在下面「进页面自动加入」的 effect 前面：它先发请求并占住 `joinAttemptRef`，
    //     免得同一个挂载里两边各发一次。
    useEffect(() => {
        if (!inviteRequested || !groupId) {
            return;
        }
        const inviteKey = `${groupId}::${location.key}`;
        if (inviteJoinRef.current.has(inviteKey)) {
            return;
        }
        if (!readGroupChannelIdentity() || !entry || busyStatus) {
            // 身份还没就绪 / 频道信息还没查回来 / 正在忙：等条件具备再决定。
            return;
        }
        const noJoinNeeded =
            joined ||
            !entry.exists ||
            Boolean(entry.joined && !entry.reverifyRequired) ||
            Boolean(sessionError);
        if (!noJoinNeeded && !presenceEnabled) {
            // 没开「允许好友找到我」：没有凭证加入不了，等开关打开再处理。
            return;
        }
        inviteJoinRef.current.add(inviteKey);
        // 状态清掉：之后刷新 / 重进页面都不会再自动加入。
        navigate(`${location.pathname}${location.search}`, {
            replace: true,
            state: null
        });
        if (noJoinNeeded) {
            return;
        }
        joinAttemptRef.current = groupId;
        handleJoin();
    }, [
        inviteRequested,
        groupId,
        presenceEnabled,
        joined,
        sessionError,
        busyStatus,
        entry,
        handleJoin,
        navigate,
        location.key,
        location.pathname,
        location.search
    ]);

    // 3) 频道存在而我还没加入：进页面就直接申请加入（入口按钮写的就是「加入」）。
    useEffect(() => {
        if (
            !groupId ||
            !presenceEnabled ||
            joined ||
            sessionError ||
            !entry ||
            !entry.exists ||
            (entry.joined && !entry.reverifyRequired)
        ) {
            return;
        }
        if (busyStatus) {
            return;
        }
        if (joinAttemptRef.current === groupId) {
            return;
        }
        joinAttemptRef.current = groupId;
        handleJoin();
    }, [
        groupId,
        presenceEnabled,
        joined,
        sessionError,
        entry,
        busyStatus,
        handleJoin
    ]);

    // 3b) 频道存在、我以前加入过（上次已经核实）：进页面直接打开频道。
    // 控制器打开频道后才会把会话写进 store，所以这里必须主动调一次，不能等 `joined`。
    useEffect(() => {
        if (
            !groupId ||
            !presenceEnabled ||
            joined ||
            busyStatus ||
            sessionError
        ) {
            return;
        }
        if (
            !entry ||
            !entry.exists ||
            !entry.joined ||
            entry.reverifyRequired ||
            openAttemptRef.current === groupId
        ) {
            return;
        }
        openAttemptRef.current = groupId;
        enterChannel();
    }, [
        groupId,
        presenceEnabled,
        joined,
        busyStatus,
        sessionError,
        entry,
        enterChannel
    ]);

    // 查询失败 / 打开失败：重新查一遍（原来查到的结果可能已经过期）。
    const retryLookup = useCallback(() => {
        joinAttemptRef.current = null;
        openAttemptRef.current = null;
        if (!groupId) {
            return;
        }
        void runGroupChannelAction((controller) =>
            controller.lookup([groupId])
        );
    }, [groupId]);

    const handleRetry = useCallback(() => {
        joinAttemptRef.current = null;
        openAttemptRef.current = null;
        if (!groupId) {
            return;
        }
        if (!entry) {
            retryLookup();
            return;
        }
        if (entry.exists === false) {
            handleCreate();
            return;
        }
        if (entry.joined && !entry.reverifyRequired) {
            // 服务端说我已经加入：重新打开频道（而不是再走一遍加入）。
            enterChannel();
            return;
        }
        handleJoin();
    }, [groupId, entry, retryLookup, handleCreate, enterChannel, handleJoin]);

    // 「允许好友找到我」没打开：先开开关，开关打开后上面的 effect 会重新查、重新加入。
    const handleEnablePresence = useCallback(() => {
        joinAttemptRef.current = null;
        openAttemptRef.current = null;
        void runChannelAction((controller) => controller.setEnabled(true));
    }, []);

    // 临时性失败自动重试：查询失败重查、打开失败重开。
    useTransientAutoRetry(lookupFailure, retryLookup);
    useTransientAutoRetry(openFailure, handleRetry);

    const channel = joined && active ? active.snapshot.channel : null;
    const myRole = joined && active ? active.snapshot.me.role : null;
    // 禁言 / 封禁的状态统一放在页面这一层：聊天区的成员名片和右栏成员面板共用一份。
    const moderation = useGroupChannelModeration({
        myRole,
        myUserId: currentUserId,
        t
    });
    const title =
        channel?.title ||
        (entry?.exists ? entry.title || entry.groupName : '') ||
        ownerProfile?.name ||
        t('view.channel_group.title');
    const iconUrl = channel?.groupIconUrl ?? entry?.groupIconUrl ?? null;

    if (joined && active) {
        return (
            <div
                className="bg-background text-foreground flex h-full min-h-0 min-w-0 flex-col"
                data-testid="group-channel-page"
            >
                <header className="border-stroke-subtle flex h-11 shrink-0 items-center gap-2 border-b px-4">
                    <button
                        type="button"
                        data-testid="group-channel-header-back"
                        aria-label={t('view.channel_group.header.back')}
                        title={t('view.channel_group.header.back')}
                        onClick={() => navigate(CHANNEL_ROUTE)}
                        className={HEADER_ICON_BUTTON_CLASS_NAME}
                    >
                        <ArrowLeftIcon className="size-4" />
                    </button>
                    <span className="bg-foreground/[.06] flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-[6px]">
                        {iconUrl ? (
                            <FadeInImage
                                src={convertFileUrlToImageUrl(iconUrl, 128)}
                                alt=""
                                className="size-full object-cover"
                                fallback={
                                    <UsersIcon className="text-content-tertiary size-3.5" />
                                }
                            />
                        ) : (
                            <UsersIcon className="text-content-tertiary size-3.5" />
                        )}
                    </span>
                    <span className="text-foreground truncate text-[14px] font-semibold">
                        {title}
                    </span>
                    <span
                        className="text-content-tertiary shrink-0 text-[12px]"
                        data-testid="group-channel-header-meta"
                    >
                        {t('view.channel_group.header.meta', {
                            members: active.snapshot.channel.memberCount,
                            online: active.present.length
                        })}
                    </span>
                </header>
                <div
                    className="flex min-h-0 min-w-0 flex-1 overflow-hidden"
                    data-testid="group-channel-room"
                >
                    <GroupChannelSidePanel
                        active={active}
                        onOpenSettings={() => setSettingsOpen(true)}
                        onOpenBackup={() => setBackupOpen(true)}
                    />
                    <div
                        className="flex min-h-0 min-w-0 flex-1 flex-col"
                        data-testid="group-channel-chat-slot"
                    >
                        <GroupChannelChat
                            active={active}
                            myUserId={currentUserId}
                            memberActions={moderation.memberActions}
                        />
                    </div>
                    <GroupChannelMembersPanel
                        active={active}
                        actions={moderation.memberActions}
                    />
                </div>
                <GroupChannelBanDialog
                    request={moderation.banRequest}
                    busy={moderation.banBusy}
                    onConfirm={moderation.confirmBan}
                    onCancel={moderation.dismissBan}
                />
                {backupOpen ? (
                    <GroupChannelBackupDialog
                        open={backupOpen}
                        onOpenChange={setBackupOpen}
                        channel={active.snapshot.channel}
                    />
                ) : null}
                {settingsOpen ? (
                    <GroupChannelSettingsDialog
                        open={settingsOpen}
                        onOpenChange={setSettingsOpen}
                        channel={active.snapshot.channel}
                    />
                ) : null}
            </div>
        );
    }

    // 还没进频道：算状态卡要显示什么。
    let message: string | null = null;
    let busyLabel: string | null = null;
    let primaryLabel: string | null = null;
    let onPrimary: (() => void) | null = null;
    let errorText: string | null = null;

    if (busyStatus === 'creating') {
        busyLabel = t('view.channel_group.state.creating');
    } else if (busyStatus === 'verifying') {
        busyLabel = t('view.channel_group.state.verifying');
    } else if (busyStatus === 'joining') {
        busyLabel = t('view.channel_group.state.joining');
    }

    /** 临时性失败：说明会自动重试。 */
    const autoRetryHint = (reason: string | null): string | null =>
        reason && AUTO_RETRY_REASONS.has(reason)
            ? t('view.channel_group.state.auto_retry')
            : null;

    if (sessionError) {
        // 会话被服务器终止（被群主封禁 / 已经不是成员）：控制器已经拆掉会话，
        // 房间里的东西都不再更新了 —— 只给原因与「返回频道」，不自动重试；
        // 「重试」是手动的：控制器重新 join / open 时会清掉这条终止原因。
        message = null;
        errorText = t(groupChannelErrorKey(sessionError));
        primaryLabel = t('view.channel_group.state.retry');
        onPrimary = handleRetry;
    } else if (!presenceEnabled && !joined) {
        // 没开「允许好友找到我」：请求带不了频道登录凭证，什么都做不了。
        message = t('view.channel_group.errors.presence_disabled');
        primaryLabel = t('view.channel_group.state.enable_presence');
        onPrimary = handleEnablePresence;
    } else if (errorCode === 'presence_disabled') {
        message = null;
        primaryLabel = t('view.channel_group.state.enable_presence');
        onPrimary = handleEnablePresence;
    } else if (errorCode) {
        message = null;
        primaryLabel = t('view.channel_group.state.retry');
        onPrimary = handleRetry;
    } else if (openFailure) {
        // 打开频道失败（网络 / 凭证 / 群主核对 …）：不能再停在「正在读取频道信息…」。
        if (openFailure === 'presence_disabled') {
            message = t('view.channel_group.errors.presence_disabled');
            primaryLabel = t('view.channel_group.state.enable_presence');
            onPrimary = handleEnablePresence;
        } else {
            message = autoRetryHint(openFailure);
            primaryLabel = t('view.channel_group.state.retry');
            onPrimary = handleRetry;
            errorText = t(groupChannelErrorKey(openFailure));
        }
        if (openPending) {
            busyLabel = busyLabel ?? t('view.channel_group.state.loading');
        }
    } else if (lookupFailure) {
        // 查询失败：以前只会一直转圈，现在给出原因与「重试」。
        if (lookupFailure === 'presence_disabled') {
            message = t('view.channel_group.errors.presence_disabled');
            primaryLabel = t('view.channel_group.state.enable_presence');
            onPrimary = handleEnablePresence;
        } else {
            message = autoRetryHint(lookupFailure);
            primaryLabel = t('view.channel_group.state.retry');
            onPrimary = retryLookup;
            errorText =
                lookupFailure === 'no_account'
                    ? t('view.channel_group.errors.not_logged_in')
                    : t(groupChannelErrorKey(lookupFailure));
        }
    } else if (!entry) {
        busyLabel = busyLabel ?? t('view.channel_group.state.loading');
    } else if (!entry.exists) {
        if (!busyLabel) {
            if (ownerState === undefined) {
                busyLabel = t('view.channel_group.state.checking_owner');
            } else if (ownerState === 'not_owner') {
                message = t('view.channel_group.state.not_owner_description');
            } else {
                message = t('view.channel_group.state.not_created_description');
                primaryLabel = t('view.channel_group.state.create');
                onPrimary = handleCreate;
            }
        }
    } else if (!entry.joined || entry.reverifyRequired) {
        if (!busyLabel) {
            message = t('view.channel_group.state.join_description');
            primaryLabel = t('view.channel_group.state.join');
            onPrimary = handleJoin;
        }
    } else if (openPending || !openFinished) {
        // 服务端说我已经加入、正在打开频道：显示进度。
        busyLabel = busyLabel ?? t('view.channel_group.state.loading');
    } else {
        // 打开已经结束却还没进频道（会话被别处顶掉等）：不许一直转圈，给出「重试」。
        errorText = t('view.channel_group.errors.unknown');
        primaryLabel = t('view.channel_group.state.retry');
        onPrimary = handleRetry;
    }

    return (
        <div
            className="bg-background text-foreground flex h-full min-h-0 min-w-0 flex-col"
            data-testid="group-channel-page"
        >
            <GroupChannelStateCard
                title={title}
                iconUrl={
                    iconUrl ? convertFileUrlToImageUrl(iconUrl, 128) : null
                }
                message={message}
                busyLabel={busyLabel}
                error={
                    errorText ??
                    (errorCode ? t(groupChannelErrorKey(errorCode)) : null)
                }
                primaryLabel={primaryLabel}
                onPrimary={onPrimary}
                onBack={() => navigate(CHANNEL_ROUTE)}
            />
        </div>
    );
}
