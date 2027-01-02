import { ChevronDownIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAccountBoundActionLock } from '@/components/accounts/accountBoundActionLock';
import { accountSyncStatusText } from '@/components/accounts/accountSyncStatus';
import { useAccountPresences } from '@/components/accounts/useAccountPresences';
import { useAccounts } from '@/components/accounts/useAccounts';
import { useMultiAccountUi } from '@/components/accounts/useMultiAccountMode';
import { CurrentUserSocialStatusDialog } from '@/components/dialogs/user-dialog/UserSelfEditDialogs';
import {
    resolveSidebarStatusDotClassName,
    type SidebarFriendRecord
} from '@/components/friends/friendStatusModel';
import { useGameIsolationCardStore } from '@/components/layout/status-bar/gameIsolationCardStore';
import { useLocationMetadata } from '@/components/location/useLocationMetadata';
import {
    ProfileAvatarFrame,
    ProfileNameplate,
    useDecorationHover
} from '@/components/ProfileDecorations';
import {
    CurrentUserActionItems,
    resolveCurrentUserStatusLabelKey
} from '@/components/sidebar/friends-sidebar/FriendsSidebarActionItems';
import { resolveFriendRowDisplay } from '@/components/sidebar/friends-sidebar/FriendsSidebarFriendRow';
import {
    resolveFriendRowLocationState,
    StaticSidebarLocation
} from '@/components/sidebar/friends-sidebar/FriendsSidebarLocation';
import { useFriendsSidebarActions } from '@/components/sidebar/friends-sidebar/useFriendsSidebarActions';
import { useFriendsSidebarPreferences } from '@/components/sidebar/friends-sidebar/useFriendsSidebarPreferences';
import { AggregateSelfCard } from '@/components/sidebar/side-panel/AggregateSelfCard';
import { useFriendsSidebarDisplayPreferences } from '@/components/sidebar/useFriendsSidebarDisplayPreferences';
import { useFriendsSidebarRuntimeSnapshot } from '@/components/sidebar/useFriendsSidebarRuntimeSnapshot';
import { UserStatusAvatar } from '@/components/UserStatusAvatar';
import { presenceLocationTag, presenceOf } from '@/domain/friends/presence';
import { useNowMs } from '@/lib/useNowMs';
import { cn } from '@/lib/utils';
import { userImage } from '@/services/entityMediaService';
import { isDemoAccountUserId } from '@/shared/accounts/demoAccount';
import {
    isAccountOnline,
    isAccountPresenceOnline
} from '@/shared/accounts/multiAccountMode';
import { MINUTE_MS } from '@/shared/constants/time';
import { isRealInstance } from '@/shared/utils/location';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    ContextMenu,
    ContextMenuCheckboxItem,
    ContextMenuContent,
    ContextMenuGroup,
    ContextMenuItem,
    ContextMenuSeparator,
    ContextMenuSub,
    ContextMenuSubContent,
    ContextMenuSubTrigger,
    ContextMenuTrigger
} from '@/ui/shadcn/context-menu';
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuSub,
    DropdownMenuSubContent,
    DropdownMenuSubTrigger,
    DropdownMenuTrigger
} from '@/ui/shadcn/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

const STATUS_DESCRIPTION_MAX_LENGTH = 32;

const CONTEXT_MENU_SLOTS = {
    MenuItem: ContextMenuItem,
    CheckboxItem: ContextMenuCheckboxItem,
    Group: ContextMenuGroup,
    Separator: ContextMenuSeparator,
    Sub: ContextMenuSub,
    SubTrigger: ContextMenuSubTrigger,
    SubContent: ContextMenuSubContent
};

const DROPDOWN_MENU_SLOTS = {
    MenuItem: DropdownMenuItem,
    CheckboxItem: DropdownMenuCheckboxItem,
    Group: DropdownMenuGroup,
    Separator: DropdownMenuSeparator,
    Sub: DropdownMenuSub,
    SubTrigger: DropdownMenuSubTrigger,
    SubContent: DropdownMenuSubContent
};

export function SidePanelSelfHeader() {
    const { t } = useTranslation();
    // 签名副行按钮的无障碍名：聚焦卡与普通自卡共用同一句。
    const editDescriptionLabel = t(
        'component.friends_sidebar.modal.edit_status_description'
    );
    const [isEditingDescription, setIsEditingDescription] = useState(false);
    const [descriptionDraft, setDescriptionDraft] = useState('');
    const decorationHover = useDecorationHover();
    const descriptionInputRef = useRef<HTMLInputElement | null>(null);
    const {
        currentEndpoint,
        currentUser,
        currentUserId,
        gameState,
        isDarkMode
    } = useFriendsSidebarRuntimeSnapshot();
    const {
        ageGatedInstancesVisible,
        randomUserColours,
        randomUserColourStyle,
        showInstanceIdInLocation,
        showSidebarAvatarFrame,
        showSidebarNameplate,
        simpleMode,
        trustColor
    } = useFriendsSidebarDisplayPreferences();
    const { statusPresets } = useFriendsSidebarPreferences();
    const confirm = useModalStore((state) => state.confirm);
    const gameIsolationAvailable = useRuntimeStore(
        (state) =>
            state.hostCapabilities.gameProcessMonitor.state === 'available'
    );
    const gameIsolationEnabled = useRuntimeStore(
        (state) => state.gameIsolation.enabled
    );
    // —— 多账号：合流态聚合卡 + 聚焦态自账号卡 ——
    // 多账号 UI 不可见（单账号 / 总开关关）时一律走下方原有自账号卡路径。
    // 聚合态只读：自卡的状态 / 签名编辑必须绑定账号身份。
    const { locked: accountActionsLocked, lockHint: accountActionsLockHint } =
        useAccountBoundActionLock();
    const multiAccountUi = useMultiAccountUi();
    const scopeFocusedUserId = useAccountScopeStore(
        (state) => state.focusedUserId
    );
    const focusedUserId = multiAccountUi ? scopeFocusedUserId : null;
    const focusedAccount = useAccountRegistryStore((state) =>
        focusedUserId ? (state.accountsById[focusedUserId] ?? null) : null
    );
    // 注册表由本组件自己水合：账号区（SidePanelAccountArea）已随侧栏常驻挂载，
    // 两种窗口模式下都在，不需要再依赖标题栏（标题栏账号区已迁到侧栏）。
    const { accounts, identitiesById } = useAccounts();
    // B 线在场契约（未就绪时为空对象 → 副行回退同步状态文案）。
    const presences = useAccountPresences();
    // 合流态聚合卡：≥2 个在线账号才出卡。
    // 在线 = 注册表（active / realtime / warm）或实时在场（通道确实连上），
    // 后者兜住「通道已连上但注册表 syncStatus 还没被轮询刷新」的启动窗口。
    const onlineAccounts = useMemo(
        () =>
            multiAccountUi && !focusedUserId
                ? accounts.filter(
                      (account) =>
                          isAccountOnline(account) ||
                          isAccountPresenceOnline(presences[account.userId])
                  )
                : [],
        [accounts, focusedUserId, multiAccountUi, presences]
    );
    // 聚焦非活跃账号时开启分钟级定时器，驱动「同步于 N 分钟前」的副行文案。
    // 聚合卡不显示带相对时间的文案，合流态不需要这个定时器。
    const nowMs = useNowMs({
        active: Boolean(focusedAccount && focusedUserId !== currentUserId),
        intervalMs: MINUTE_MS
    });
    // 聚焦非活跃账号时的「自账号行」：注册表记录 + presence 快照。
    // presence 契约只给 online/idle/offline，不带 VRChat 状态（active/busy…），
    // 因此 status 留空：菜单里不预选任何状态项，签名 / 位置用 presence 的真实值。
    // 档案装扮（头像框 / 铭牌 / 横幅 / 资料特效 / 徽章）同样取自 presence：
    // 字段名与活跃自卡（currentUser 快照）、好友行完全同款，自卡与资料卡种子直接消费。
    const focusedSelfRow = useMemo<SidebarFriendRecord | null>(() => {
        if (
            !focusedAccount ||
            !focusedUserId ||
            focusedUserId === currentUserId
        ) {
            return null;
        }
        const presence = presences[focusedAccount.userId] ?? null;
        // 信任字段：presence 契约带 `trustLevel`（如 `Trusted User`）与 `tags`。
        // 有非空 tags 才铺 tags；只有等级时保持 undefined，让 trustColors 的等级兜底
        // 生效（空数组会被 resolveTrustNameColour 当成「按 tags 现算」而挡掉兜底）。
        const trustLevel = presence?.trustLevel?.trim() ?? '';
        const tags =
            presence?.tags && presence.tags.length > 0
                ? presence.tags
                : undefined;
        return {
            id: focusedAccount.userId,
            displayName:
                focusedAccount.displayName ||
                focusedAccount.username ||
                focusedAccount.userId,
            username: focusedAccount.username,
            // 头像优先用 presence 的 iconUrl（第二通道自身事件，比注册表概览新），
            // 缺失时回退注册表头像。
            iconUrl: presence?.iconUrl || focusedAccount.avatarUrl || undefined,
            status: '',
            statusDescription: presence?.statusDescription ?? '',
            // 「字段存在则用」：presence 没带的装扮不填（undefined），
            // 显式 null 也按空处理（后端 None 时直接省略键）。
            iconFrame: presence?.iconFrame ?? undefined,
            nameplateEffect: presence?.nameplateEffect ?? undefined,
            profileEffect: presence?.profileEffect ?? undefined,
            bannerUrl: presence?.bannerUrl ?? undefined,
            bannerType: presence?.bannerType ?? undefined,
            bannerColor: presence?.bannerColor ?? undefined,
            badges: presence?.badges ?? undefined,
            // 信任色：名字颜色走 resolveFriendRowDisplay → resolveTrustNameColour。
            // 有 tags 按 tags 推导；只有 trustLevel 时 tags 保持 undefined，
            // 让 trustColors 的 trustLevel 兜底生效（空数组会把兜底挡掉）。
            tags,
            trustLevel,
            $trustLevel: trustLevel
        };
    }, [currentUserId, focusedAccount, focusedUserId, presences]);
    // 自账号动作：聚焦非活跃账号时整组动作切到该账号身份（带 actingUserId）；
    // 合流态 / 聚焦活跃账号时入参与今天完全一致（主会话，零回归）。
    const {
        applyCurrentUserStatusPreset,
        changeCurrentUserStatus,
        editCurrentUserSocialStatus,
        openFriend,
        setCurrentUserStatusDescription,
        socialStatusDialog
    } = useFriendsSidebarActions(
        focusedSelfRow
            ? {
                  confirm,
                  currentUser: focusedSelfRow,
                  currentUserId: focusedSelfRow.id ?? null,
                  actingUserId: focusedSelfRow.id
              }
            : { confirm, currentUser, currentUserId }
    );

    const selfRow = useMemo<SidebarFriendRecord | null>(
        () => (currentUser ? { ...currentUser } : null),
        [currentUser]
    );
    const { displaySource, imageUrl, displayName, nameStyle } =
        resolveFriendRowDisplay(selfRow, {
            randomUserColours,
            randomUserColourStyle,
            isDarkMode,
            trustColor
        });
    const selfPresence = presenceOf(selfRow);
    const locationMetadata = useLocationMetadata({
        locationInfo: selfPresence
            ? presenceLocationTag(selfPresence, { preferTraveling: true })
            : '',
        currentLocation: gameState?.currentLocation || '',
        endpoint: currentEndpoint || ''
    });

    useEffect(() => {
        if (!isEditingDescription) {
            return;
        }
        const input = descriptionInputRef.current;
        input?.focus();
        input?.select();
    }, [isEditingDescription]);

    // —— 合流态 + ≥2 在线账号：单张聚合卡（与聚焦卡同构，内容是聚合视觉）——
    // onlineAccounts 只在「多账号 UI 可见 + 未聚焦」时非空，因此不会与聚焦分支撞车。
    // 头像 / 标题点开「聚合身份」面板（面板本体是全局 host，不随卡片挂载）；
    // 聚焦与回到聚合走侧栏 rail 的账号簇。
    if (onlineAccounts.length >= 2) {
        return (
            <AggregateSelfCard
                accounts={onlineAccounts}
                identitiesById={identitiesById}
                showAvatarFrame={showSidebarAvatarFrame}
                showNameplate={showSidebarNameplate}
                showBackdrop={!simpleMode}
            />
        );
    }

    // —— 聚焦非活跃账号：以聚焦账号视角渲染自账号卡（任务 4）——
    // 聚焦账号不在注册表（未水合）或聚焦的是活跃账号自己时，走下方原有渲染，零回归。
    // 副行与普通自卡同构：在线时是「签名（空 → 编辑占位）+ 位置行」，
    // 离线时回退「用户名 · 同步状态」。
    // 动作身份：聚焦非活跃账号时所有自账号动作带 `actingUserId = focusedUserId`，
    // 合流态 / 聚焦活跃账号不带该字段（主会话原路径）。
    if (focusedAccount && focusedUserId !== currentUserId && focusedSelfRow) {
        // 显示名兜底顺序：displayName → username → userId。
        const focusedName =
            focusedAccount.displayName ||
            focusedAccount.username ||
            focusedAccount.userId;
        // 同步状态副行（离线账号的回退）：温备三态文案
        // （idle → accountSyncStatusText「同步于 N 分钟前」，其余兜底「离线 · 仅历史数据」）。
        // realtime 必须排在 active 之前：resolveWarmSessionState 会把 realtime 推导成
        // session='active'，否则会被「实时会话」文案吞掉。
        const focusedSyncText =
            focusedAccount.syncStatus === 'realtime'
                ? t('accounts.status.realtime')
                : focusedAccount.session === 'active'
                  ? t('accounts.status.live')
                  : focusedAccount.syncStatus === 'idle'
                    ? (accountSyncStatusText(t, focusedAccount, nowMs) ??
                      t('accounts.status.offline_history'))
                    : focusedAccount.syncStatus === 'syncing'
                      ? t('accounts.sync.syncing')
                      : t('accounts.status.offline_history');
        // 实时在场（B 线 presence 契约）：签名 / 位置 / 头像都取这份快照。
        const focusedPresence = presences[focusedAccount.userId] ?? null;
        // 在线判定：真正连着通道才算（设为在线 / 实时会话 / 第二通道在场）。
        // 温备后台同步的账号不算 —— 它保留「用户名 · 同步于 N 分钟前」更有信息量，
        // 也避免给一个没真正在线的账号摆出「编辑社交状态」。
        // 在线 → 副行照普通自卡渲染；离线 → 保留「用户名 · 同步状态」回退。
        const focusedOnline =
            focusedAccount.session === 'active' ||
            focusedAccount.syncStatus === 'realtime' ||
            isAccountPresenceOnline(focusedPresence);
        // 签名副行：与普通自卡同款，空签名落到「编辑社交状态」占位。
        // 示例账号的虚构状态说明不显示（截图里保持普通账号观感）。
        const focusedDescription = isDemoAccountUserId(focusedAccount.userId)
            ? ''
            : String(focusedSelfRow.statusDescription || '');
        // 位置行：只有真实实例才出（offline / private / traveling 等引导期瞬态不是地点）。
        const focusedLocation = isRealInstance(focusedPresence?.location)
            ? (focusedPresence?.location ?? '')
            : '';
        // 在线圆点：presence 契约不带 VRChat 状态（自账号行 status 留空是为了菜单不预选），
        // 这里只为圆点折算成 active —— 离线账号不出圆点。
        const focusedStatusDotClassName = focusedOnline
            ? resolveSidebarStatusDotClassName(
                  {
                      ...focusedSelfRow,
                      status: 'active',
                      $presence: { kind: 'active', platform: '' }
                  },
                  { hideNonFriend: false }
              )
            : '';
        // 个性装扮与活跃自卡同款：头像框 / 铭牌同样受侧栏装扮开关控制。
        const focusedIconFrameId = showSidebarAvatarFrame
            ? focusedSelfRow.iconFrame?.trim()
            : '';
        const focusedNameplateId = showSidebarNameplate
            ? focusedSelfRow.nameplateEffect?.trim()
            : '';
        // 头像走 userImage（与活跃自卡 / 好友行同一条 URL 归一化链路）。
        const focusedImageUrl = userImage(focusedSelfRow, 64);
        // 名字颜色：与好友行 / 活跃自卡同一条解析链（随机色开关 → 信任色），
        // 聚焦副账号时按它自己的 presence 信任字段上色。
        const { nameStyle: focusedNameStyle } = resolveFriendRowDisplay(
            focusedSelfRow,
            {
                randomUserColours,
                randomUserColourStyle,
                isDarkMode,
                trustColor
            }
        );
        const openFocusedProfile = () => openFriend(focusedSelfRow);
        const renderFocusedActionItems = (
            slots: typeof CONTEXT_MENU_SLOTS | typeof DROPDOWN_MENU_SLOTS
        ) => (
            <CurrentUserActionItems
                friend={focusedSelfRow}
                onOpen={openFocusedProfile}
                onChangeStatus={changeCurrentUserStatus}
                onSetStatusDescription={setCurrentUserStatusDescription}
                onEditSocialStatus={editCurrentUserSocialStatus}
                onApplyStatusPreset={applyCurrentUserStatusPreset}
                statusPresets={statusPresets}
                showOpen
                {...slots}
            />
        );
        return (
            <div
                className="vrcx-0-side-panel-self flex shrink-0 items-center pt-4 pr-1.5 pb-2 pl-0.5"
                {...decorationHover.hoverProps}
            >
                <ContextMenu>
                    <ContextMenuTrigger
                        render={
                            <div
                                data-self-focus-view={focusedAccount.userId}
                                data-self-focus-online={
                                    focusedOnline ? '' : undefined
                                }
                                className="relative isolate mr-1.5 flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1.5"
                            >
                                {/* 铭牌特效：与活跃自卡同款，铺在卡片右侧底层 */}
                                {focusedNameplateId ? (
                                    <ProfileNameplate
                                        templateId={focusedNameplateId}
                                        active={decorationHover.active}
                                    />
                                ) : null}
                                {/* 头像可点：以聚焦账号身份查看资料 */}
                                <button
                                    type="button"
                                    aria-label={`${focusedName} · ${t('common.actions.view_profile')}`}
                                    className="focus-visible:ring-ring shrink-0 cursor-pointer rounded-full outline-none focus-visible:ring-2"
                                    onClick={openFocusedProfile}
                                >
                                    <UserStatusAvatar
                                        size="lg"
                                        imageUrl={focusedImageUrl}
                                        statusDotClassName={
                                            focusedStatusDotClassName
                                        }
                                        frame={
                                            focusedIconFrameId ? (
                                                <ProfileAvatarFrame
                                                    templateId={
                                                        focusedIconFrameId
                                                    }
                                                    active={
                                                        decorationHover.active
                                                    }
                                                />
                                            ) : null
                                        }
                                    />
                                </button>
                                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                                    <div className="flex min-w-0 items-center gap-1.5">
                                        <DropdownMenu>
                                            <DropdownMenuTrigger
                                                render={
                                                    <button
                                                        type="button"
                                                        aria-label={t(
                                                            'side_panel.self_menu'
                                                        )}
                                                        className="focus-visible:ring-ring text-content-tertiary flex min-w-0 cursor-pointer items-center gap-0.5 rounded-md text-left outline-none focus-visible:ring-2"
                                                    />
                                                }
                                            >
                                                <span
                                                    title={focusedName}
                                                    style={focusedNameStyle}
                                                    className="min-w-0 truncate text-sm leading-5 font-medium"
                                                >
                                                    {focusedName}
                                                </span>
                                                <ChevronDownIcon className="size-3.5 shrink-0" />
                                            </DropdownMenuTrigger>
                                            <DropdownMenuContent
                                                align="start"
                                                className="w-56"
                                            >
                                                {renderFocusedActionItems(
                                                    DROPDOWN_MENU_SLOTS
                                                )}
                                            </DropdownMenuContent>
                                        </DropdownMenu>
                                    </div>
                                    {focusedOnline ? (
                                        /* 副行：与普通自卡同构 —— 签名（空 → 编辑占位）+ 位置行 */
                                        <>
                                            <Tooltip>
                                                <TooltipTrigger
                                                    render={
                                                        <button
                                                            type="button"
                                                            aria-label={
                                                                editDescriptionLabel
                                                            }
                                                            className={cn(
                                                                'focus-visible:ring-ring -mx-1 h-4 min-w-0 cursor-text truncate rounded-md px-1 text-left text-xs leading-4 outline-none focus-visible:ring-2',
                                                                focusedDescription
                                                                    ? 'text-content-secondary'
                                                                    : 'text-content-disabled hover:text-content-tertiary'
                                                            )}
                                                            onClick={() =>
                                                                editCurrentUserSocialStatus()
                                                            }
                                                        >
                                                            {focusedDescription ||
                                                                t(
                                                                    'dialog.user.action.edit_social_status'
                                                                )}
                                                        </button>
                                                    }
                                                />
                                                <TooltipContent>
                                                    {focusedDescription ||
                                                        t(
                                                            'dialog.user.action.edit_social_status'
                                                        )}
                                                </TooltipContent>
                                            </Tooltip>
                                            {focusedLocation ? (
                                                <div
                                                    className="text-content-secondary flex h-4 min-w-0 items-center text-xs leading-4"
                                                    onContextMenu={(event) =>
                                                        event.stopPropagation()
                                                    }
                                                >
                                                    <StaticSidebarLocation
                                                        location={
                                                            focusedLocation
                                                        }
                                                        hint={
                                                            focusedPresence?.worldName
                                                        }
                                                        link
                                                    />
                                                </div>
                                            ) : null}
                                        </>
                                    ) : (
                                        /* 副行：用户名 + 同步状态（该账号离线时的回退） */
                                        <div className="text-content-secondary flex h-4 min-w-0 items-center text-xs leading-4">
                                            <span className="min-w-0 truncate">
                                                {focusedAccount.username ||
                                                    focusedAccount.userId}
                                            </span>
                                            <span className="shrink-0">·</span>
                                            <span className="shrink-0">
                                                {focusedSyncText}
                                            </span>
                                        </div>
                                    )}
                                </div>
                            </div>
                        }
                    />
                    <ContextMenuContent className="w-56">
                        {renderFocusedActionItems(CONTEXT_MENU_SLOTS)}
                    </ContextMenuContent>
                </ContextMenu>
                <CurrentUserSocialStatusDialog
                    controller={socialStatusDialog}
                />
            </div>
        );
    }

    if (!selfRow) {
        return (
            <CurrentUserSocialStatusDialog controller={socialStatusDialog} />
        );
    }

    const statusValue = String(displaySource?.status || '');
    // 示例账号的虚构状态说明不显示（截图里保持普通账号观感）。
    const statusDescription = isDemoAccountUserId(currentUserId)
        ? ''
        : String(displaySource?.statusDescription || '');
    const {
        displayLocation,
        displayTraveling,
        metadataHint,
        showLocationSubline
    } = resolveFriendRowLocationState({
        friend: selfRow,
        isCurrentUser: true,
        isGroupByInstance: false,
        locationTime: null
    });
    const statusLabel = t(resolveCurrentUserStatusLabelKey(statusValue));
    const iconFrameId = showSidebarAvatarFrame ? selfRow.iconFrame?.trim() : '';
    const nameplateId = showSidebarNameplate
        ? selfRow.nameplateEffect?.trim()
        : '';

    function commitDescription() {
        setIsEditingDescription(false);
        const nextDescription = descriptionDraft.trim();
        if (nextDescription === statusDescription) {
            return;
        }
        setCurrentUserStatusDescription(nextDescription);
    }

    const openSelf = () => openFriend(selfRow);

    const renderActionItems = (
        slots: typeof CONTEXT_MENU_SLOTS,
        showOpen: boolean
    ) => {
        return (
            <CurrentUserActionItems
                friend={selfRow}
                onOpen={openSelf}
                onChangeStatus={changeCurrentUserStatus}
                onSetStatusDescription={setCurrentUserStatusDescription}
                onEditSocialStatus={editCurrentUserSocialStatus}
                onApplyStatusPreset={applyCurrentUserStatusPreset}
                statusPresets={statusPresets}
                showOpen={showOpen}
                locked={accountActionsLocked}
                lockHint={accountActionsLockHint}
                {...slots}
            />
        );
    };

    return (
        <div
            className="vrcx-0-side-panel-self flex shrink-0 items-center pt-4 pr-1.5 pb-2 pl-0.5"
            {...decorationHover.hoverProps}
        >
            <ContextMenu>
                <ContextMenuTrigger
                    render={
                        <div className="relative isolate mr-1.5 flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1.5">
                            {nameplateId ? (
                                <ProfileNameplate
                                    templateId={nameplateId}
                                    active={decorationHover.active}
                                />
                            ) : null}
                            <button
                                type="button"
                                aria-label={`${displayName} · ${statusLabel}`}
                                className="focus-visible:ring-ring shrink-0 cursor-pointer rounded-full outline-none focus-visible:ring-2"
                                onClick={openSelf}
                            >
                                <UserStatusAvatar
                                    size="lg"
                                    imageUrl={imageUrl}
                                    statusDotClassName={resolveSidebarStatusDotClassName(
                                        selfRow,
                                        { hideNonFriend: false }
                                    )}
                                    frame={
                                        iconFrameId ? (
                                            <ProfileAvatarFrame
                                                templateId={iconFrameId}
                                                active={decorationHover.active}
                                            />
                                        ) : null
                                    }
                                />
                            </button>
                            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                                <DropdownMenu>
                                    <DropdownMenuTrigger
                                        render={
                                            <button
                                                type="button"
                                                aria-label={t(
                                                    'side_panel.self_menu'
                                                )}
                                                className="focus-visible:ring-ring text-content-tertiary flex min-w-0 cursor-pointer items-center gap-0.5 rounded-md text-left outline-none focus-visible:ring-2"
                                            />
                                        }
                                    >
                                        <span
                                            style={nameStyle}
                                            className="min-w-0 truncate text-sm leading-5 font-medium"
                                        >
                                            {displayName}
                                        </span>
                                        {gameIsolationEnabled ? (
                                            <span className="text-content-secondary shrink-0 rounded border px-1 text-[10px] leading-4">
                                                {t('game_isolation.badge')}
                                            </span>
                                        ) : null}
                                        <ChevronDownIcon className="size-3.5 shrink-0" />
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent
                                        align="start"
                                        className="w-56"
                                    >
                                        {renderActionItems(
                                            DROPDOWN_MENU_SLOTS,
                                            true
                                        )}
                                        {gameIsolationAvailable ? (
                                            <>
                                                <DropdownMenuSeparator />
                                                <DropdownMenuItem
                                                    onClick={() =>
                                                        useGameIsolationCardStore
                                                            .getState()
                                                            .setOpen(true)
                                                    }
                                                >
                                                    {t(
                                                        'game_isolation.menu_item'
                                                    )}
                                                </DropdownMenuItem>
                                            </>
                                        ) : null}
                                    </DropdownMenuContent>
                                </DropdownMenu>
                                {isEditingDescription ? (
                                    <input
                                        ref={descriptionInputRef}
                                        type="text"
                                        maxLength={
                                            STATUS_DESCRIPTION_MAX_LENGTH
                                        }
                                        value={descriptionDraft}
                                        aria-label={editDescriptionLabel}
                                        className="ring-ring text-content-primary -mx-1 h-4 min-w-0 rounded-md bg-transparent px-1 text-xs outline-none focus-visible:ring-2"
                                        onChange={(event) =>
                                            setDescriptionDraft(
                                                event.target.value
                                            )
                                        }
                                        onBlur={commitDescription}
                                        onKeyDown={(event) => {
                                            if (event.key === 'Enter') {
                                                event.currentTarget.blur();
                                                return;
                                            }
                                            if (event.key === 'Escape') {
                                                setDescriptionDraft(
                                                    statusDescription
                                                );
                                                setIsEditingDescription(false);
                                            }
                                        }}
                                    />
                                ) : (
                                    <Tooltip>
                                        <TooltipTrigger
                                            render={
                                                <button
                                                    type="button"
                                                    aria-label={
                                                        editDescriptionLabel
                                                    }
                                                    className={cn(
                                                        'focus-visible:ring-ring -mx-1 h-4 min-w-0 cursor-text truncate rounded-md px-1 text-left text-xs leading-4 outline-none focus-visible:ring-2',
                                                        statusDescription
                                                            ? 'text-content-secondary'
                                                            : 'text-content-disabled hover:text-content-tertiary'
                                                    )}
                                                    onClick={() => {
                                                        setDescriptionDraft(
                                                            statusDescription
                                                        );
                                                        setIsEditingDescription(
                                                            true
                                                        );
                                                    }}
                                                >
                                                    {statusDescription ||
                                                        t(
                                                            'dialog.user.action.edit_social_status'
                                                        )}
                                                </button>
                                            }
                                        />
                                        <TooltipContent>
                                            {statusDescription ||
                                                t(
                                                    'dialog.user.action.edit_social_status'
                                                )}
                                        </TooltipContent>
                                    </Tooltip>
                                )}
                                {showLocationSubline ? (
                                    <div
                                        className="text-content-secondary flex h-4 min-w-0 items-center text-xs leading-4"
                                        onContextMenu={(event) =>
                                            event.stopPropagation()
                                        }
                                    >
                                        <StaticSidebarLocation
                                            location={displayLocation}
                                            traveling={displayTraveling}
                                            hint={metadataHint}
                                            metadata={locationMetadata}
                                            link
                                            showGroupLink
                                            showInstanceIdInLocation={
                                                showInstanceIdInLocation
                                            }
                                            ageGatedInstancesVisible={
                                                ageGatedInstancesVisible
                                            }
                                        />
                                    </div>
                                ) : null}
                            </div>
                        </div>
                    }
                />
                <ContextMenuContent className="w-56">
                    {renderActionItems(CONTEXT_MENU_SLOTS, true)}
                </ContextMenuContent>
            </ContextMenu>
            <CurrentUserSocialStatusDialog controller={socialStatusDialog} />
        </div>
    );
}
