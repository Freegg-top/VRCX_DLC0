import { UsersIcon } from 'lucide-react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';

import { AccountSigilGroup } from '@/components/accounts/AccountSigilGroup';
import {
    useAccountIdentitiesByOwners,
    useFriendAccountIdentities
} from '@/components/accounts/useFriendAccountIdentities';
import { DeferredContextMenu } from '@/components/DeferredContextMenu';
import {
    FriendInstanceTimer,
    FriendLocationTimer
} from '@/components/friends/FriendInstanceTimer';
import {
    resolveSidebarStatusDotClassName,
    type SidebarFriendRecord
} from '@/components/friends/friendStatusModel';
import { usePendingOfflineBlink } from '@/components/friends/usePendingOfflineBlink';
import { useRecentlyOnline } from '@/components/friends/useRecentlyOnline';
import type { LocationMetadata } from '@/components/location/useLocationMetadata';
import {
    ProfileAvatarFrame,
    ProfileNameplate,
    useDecorationHover,
    useUnobscuredDecorationActive
} from '@/components/ProfileDecorations';
import { UserHoverCard } from '@/components/user-hover-card/UserHoverCard';
import type { InstanceRosterTimestamp } from '@/domain/instances/instanceRoster';
import { cn } from '@/lib/utils';
import type { UserStatus } from '@/platform/tauri/bindings';
import { getNameColour, userImage } from '@/services/entityMediaService';
import { TRUST_COLOR_DEFAULTS } from '@/shared/constants/trustColors';
import type { UserNameColourStyle } from '@/shared/utils/entityMedia';
import { type TrustColorMap } from '@/shared/utils/trustColors';
import type { FriendLocationTimeEntry } from '@/state/friendLocationTimeStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useShellStore } from '@/state/shellStore';
import { buttonVariants } from '@/ui/shadcn/button';
import {
    ContextMenuCheckboxItem,
    ContextMenuContent,
    ContextMenuGroup,
    ContextMenuItem,
    ContextMenuSeparator,
    ContextMenuSub,
    ContextMenuSubContent,
    ContextMenuSubTrigger
} from '@/ui/shadcn/context-menu';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuTrigger
} from '@/ui/shadcn/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

import {
    CurrentUserActionItems,
    FriendActionItems,
    type StatusPreset
} from './FriendsSidebarActionItems';
import {
    resolveFriendRowLocationState,
    StaticSidebarLocation
} from './FriendsSidebarLocation';
import { resolveTrustNameColour } from './friendsSidebarModel';
import { useInstancePopulation } from './instancePopulationStore';
import { SidebarUserRowContent } from './SidebarUserRowContent';
import { useSidebarMenuDoubleClick } from './useSidebarMenuDoubleClick';

export function resolveFriendRowDisplay(
    friend: SidebarFriendRecord | null | undefined,
    {
        randomUserColours = false,
        randomUserColourStyle = 'classic',
        isDarkMode = false,
        trustColor = TRUST_COLOR_DEFAULTS
    }: {
        randomUserColours?: boolean;
        randomUserColourStyle?: UserNameColourStyle;
        isDarkMode?: boolean;
        trustColor?: TrustColorMap;
    }
) {
    const displaySource = friend;
    const nameStyle: CSSProperties =
        randomUserColours && friend?.id
            ? {
                  color: getNameColour(
                      friend.id,
                      isDarkMode,
                      randomUserColourStyle
                  )
              }
            : {
                  color:
                      displaySource?.$userColour ||
                      resolveTrustNameColour(displaySource, trustColor)
              };
    return {
        displaySource,
        imageUrl: userImage(displaySource, 64),
        displayName:
            displaySource?.displayName ||
            displaySource?.username ||
            friend?.displayName ||
            friend?.username ||
            friend?.id ||
            'Unknown',
        nameStyle
    };
}

type FriendRowModel = {
    isCurrentUser?: boolean;
    isGroupByInstance?: boolean;
    instanceLocation?: string;
    locationTime?: FriendLocationTimeEntry | null;
    /**
     * 归属账号 userId 列表（合并名册下发）。给出时纹章直接按它解析；
     * 缺省（null / 未传）时回退到 useFriendAccountIdentities 的索引回查。
     */
    accountOwners?: readonly string[] | null;
    canSendInvite?: boolean;
    canRequestInvite?: boolean;
    canBoop?: boolean;
    canUseFriendInstance?: boolean;
};

type FriendRowCommands = {
    onOpen?: () => void;
    onSelfInvite?: (location: string) => void;
    onInvite?: (friend: SidebarFriendRecord) => void;
    onRequestInvite?: (friend: SidebarFriendRecord) => void;
    onBoop?: (friend: SidebarFriendRecord) => void;
    onChangeStatus?: (status: UserStatus) => void;
    onSetStatusDescription?: (statusDescription: string) => void;
    onEditSocialStatus?: () => void;
    onApplyStatusPreset?: (preset: StatusPreset) => void;
    statusPresets?: StatusPreset[];
};

type FriendRowAppearance = {
    randomUserColours?: boolean;
    randomUserColourStyle?: UserNameColourStyle;
    isDarkMode?: boolean;
    trustColor?: TrustColorMap;
    recentActionVersion?: number;
    locationMetadata?: LocationMetadata | null;
    showInstanceIdInLocation?: boolean;
    ageGatedInstancesVisible?: boolean;
    currentLocationStartedAt?: InstanceRosterTimestamp | null;
    showAvatarFrame?: boolean;
    showNameplate?: boolean;
    compact?: boolean;
};

type FriendRowProps = {
    friend: SidebarFriendRecord;
    rowModel?: FriendRowModel;
    rowCommands?: FriendRowCommands;
    appearance?: FriendRowAppearance;
};

export function FriendRow({
    friend,
    rowModel,
    rowCommands,
    appearance
}: FriendRowProps) {
    const { t } = useTranslation();
    const sidebarWindowMode = useShellStore(
        (state) => state.windowDisplayMode === 'sidebar'
    );
    const simpleMode = usePreferencesStore((state) => state.simpleMode);
    const {
        isCurrentUser,
        isGroupByInstance = false,
        instanceLocation,
        locationTime,
        accountOwners = null,
        canSendInvite,
        canRequestInvite,
        canBoop,
        canUseFriendInstance
    } = rowModel || {};
    const {
        onOpen,
        onSelfInvite,
        onInvite,
        onRequestInvite,
        onBoop,
        onChangeStatus,
        onSetStatusDescription,
        onEditSocialStatus,
        onApplyStatusPreset,
        statusPresets = []
    } = rowCommands || {};
    const {
        randomUserColours = false,
        randomUserColourStyle = 'classic',
        isDarkMode = false,
        trustColor = TRUST_COLOR_DEFAULTS,
        recentActionVersion = 0,
        locationMetadata = null,
        showInstanceIdInLocation = false,
        ageGatedInstancesVisible = false,
        currentLocationStartedAt = null,
        showAvatarFrame = false,
        showNameplate = false,
        compact = false
    } = appearance || {};
    const decorationHover = useDecorationHover();
    const recentlyOnline = useRecentlyOnline(friend.id || '');
    const iconFrameId = showAvatarFrame ? friend.iconFrame?.trim() : '';
    const nameplateId = showNameplate ? friend.nameplateEffect?.trim() : '';
    const { displaySource, imageUrl, displayName, nameStyle } =
        resolveFriendRowDisplay(friend, {
            randomUserColours,
            randomUserColourStyle,
            isDarkMode,
            trustColor
        });
    const statusDotClassName = resolveSidebarStatusDotClassName(friend, {
        hideNonFriend: !isCurrentUser
    });
    const {
        isPendingOffline,
        friendLocation,
        parsedFriendLocation,
        isTraveling,
        displayLocation,
        displayTraveling,
        groupByInstanceTimerVisible,
        showLocationSubline,
        metadataHint
    } = resolveFriendRowLocationState({
        friend,
        isCurrentUser,
        isGroupByInstance,
        locationTime
    });
    const decorationActive = useUnobscuredDecorationActive(
        decorationHover.active ||
            recentlyOnline ||
            (showLocationSubline && isTraveling)
    );
    // 房间人数：只有真实实例才请求（私密 / 离线 / 传送中都不渲染）。
    const population = useInstancePopulation(
        parsedFriendLocation.worldId,
        parsedFriendLocation.instanceId,
        parsedFriendLocation.isRealInstance
    );
    const populationTrailing = population ? (
        <Tooltip>
            <TooltipTrigger
                render={
                    <span
                        className={cn(
                            'text-content-secondary inline-flex shrink-0 items-center gap-1 tabular-nums',
                            compact ? 'text-[11px] leading-[14px]' : 'text-xs',
                            population.full && 'text-amber-400'
                        )}
                    />
                }
            >
                <UsersIcon aria-hidden="true" className="size-3" />
                {population.capacity
                    ? `${population.nUsers}/${population.capacity}`
                    : population.nUsers}
            </TooltipTrigger>
            <TooltipContent>
                {t('side_panel.instance_population_tooltip')}
            </TooltipContent>
        </Tooltip>
    ) : null;
    const timerLocation = isTraveling
        ? displayTraveling || ''
        : instanceLocation || friendLocation;
    const canUseFriendLocation = Boolean(
        canUseFriendInstance &&
        parsedFriendLocation.isRealInstance &&
        parsedFriendLocation.worldId &&
        parsedFriendLocation.instanceId
    );
    const podButtonRef =
        usePendingOfflineBlink<HTMLButtonElement>(isPendingOffline);
    const subline = isPendingOffline
        ? t('side_panel.pending_offline')
        : String(displaySource?.statusDescription || '');
    // 真实共友归属：各账号名册索引 + 活跃账号内存名册。
    const indexAccountIdentities = useFriendAccountIdentities(
        isCurrentUser ? null : friend.id
    );
    // 合并名册下发的归属与行同源，优先采用（免去逐行回查索引）。
    const rowAccountIdentities = useAccountIdentitiesByOwners(
        isCurrentUser ? null : accountOwners
    );
    const sharedAccountIdentities = accountOwners
        ? rowAccountIdentities
        : indexAccountIdentities;

    const podButton = (
        <button
            ref={podButtonRef}
            type="button"
            data-slot="button"
            data-variant="ghost"
            data-size="default"
            className={buttonVariants({
                variant: 'ghost',
                className: cn(
                    'relative isolate h-auto w-full min-w-0 justify-start gap-2 text-left font-normal',
                    compact ? 'px-1.5 py-1' : 'p-1.5'
                )
            })}
            data-pending-offline={isPendingOffline || undefined}
            onClick={sidebarWindowMode ? undefined : onOpen}
            {...decorationHover.hoverProps}
        >
            {nameplateId ? (
                <ProfileNameplate
                    templateId={nameplateId}
                    active={decorationActive}
                />
            ) : null}
            <SidebarUserRowContent
                compact={compact}
                imageUrl={imageUrl}
                statusDotClassName={statusDotClassName}
                avatarFrame={
                    iconFrameId ? (
                        <ProfileAvatarFrame
                            templateId={iconFrameId}
                            active={decorationActive}
                        />
                    ) : null
                }
                displayName={displayName}
                nameStyle={nameStyle}
                trailing={populationTrailing}
                subline={
                    // 简洁模式：房间计时器不渲染（纯装饰），行内回退到原有副行。
                    groupByInstanceTimerVisible && !simpleMode ? (
                        isCurrentUser ? (
                            <FriendInstanceTimer
                                epoch={currentLocationStartedAt}
                                traveling={isTraveling}
                                className="text-muted-foreground"
                            />
                        ) : (
                            <FriendLocationTimer
                                userId={friend.id || ''}
                                location={timerLocation}
                                traveling={isTraveling}
                                className="text-muted-foreground"
                            />
                        )
                    ) : showLocationSubline ? (
                        <StaticSidebarLocation
                            location={displayLocation}
                            traveling={displayTraveling}
                            hint={metadataHint}
                            metadata={locationMetadata}
                            tooltips={false}
                            showInstanceIdInLocation={showInstanceIdInLocation}
                            ageGatedInstancesVisible={ageGatedInstancesVisible}
                        />
                    ) : (
                        subline
                    )
                }
            />
        </button>
    );

    const menuItems = isCurrentUser ? (
        <CurrentUserActionItems
            friend={friend}
            onOpen={onOpen}
            onChangeStatus={onChangeStatus}
            onSetStatusDescription={onSetStatusDescription}
            onEditSocialStatus={onEditSocialStatus}
            onApplyStatusPreset={onApplyStatusPreset}
            MenuItem={ContextMenuItem}
            CheckboxItem={ContextMenuCheckboxItem}
            Group={ContextMenuGroup}
            Separator={ContextMenuSeparator}
            Sub={ContextMenuSub}
            SubTrigger={ContextMenuSubTrigger}
            SubContent={ContextMenuSubContent}
            statusPresets={statusPresets}
        />
    ) : (
        <FriendActionItems
            friend={friend}
            friendLocation={friendLocation}
            canUseFriendLocation={canUseFriendLocation}
            canSendInvite={canSendInvite}
            canRequestInvite={canRequestInvite}
            canBoop={canBoop}
            onOpen={onOpen}
            onSelfInvite={onSelfInvite}
            onInvite={onInvite}
            onRequestInvite={onRequestInvite}
            onBoop={onBoop}
            MenuItem={ContextMenuItem}
            Group={ContextMenuGroup}
            Separator={ContextMenuSeparator}
            recentActionVersion={recentActionVersion}
        />
    );
    const doubleClick = useSidebarMenuDoubleClick(() => onOpen?.());
    const rowButton = sidebarWindowMode ? (
        <DropdownMenu {...doubleClick.menuProps}>
            <DropdownMenuTrigger
                render={podButton}
                {...doubleClick.triggerProps}
            />
            <DropdownMenuContent className="w-max max-w-[calc(100vw-1rem)] min-w-56">
                {menuItems}
            </DropdownMenuContent>
        </DropdownMenu>
    ) : (
        podButton
    );

    const menuContent = (
        <ContextMenuContent className="w-max max-w-[calc(100vw-1rem)] min-w-56">
            {menuItems}
        </ContextMenuContent>
    );

    // 行尾纹章组：哪些账号与该好友共友（真实名册归属）。
    // 自己的行不挂任何账号切换入口：多账号形态下账号平级，
    // 账号聚焦 / 在线开关 / 移除统一走侧栏账号区 AccountCluster。
    const rowTrailing = isCurrentUser ? null : (
        <AccountSigilGroup identities={sharedAccountIdentities} />
    );
    const rowTrigger = (
        <div className="group flex w-full min-w-0 items-center gap-0.5">
            <div className="min-w-0 flex-1">{rowButton}</div>
            {rowTrailing}
        </div>
    );

    return isCurrentUser ? (
        <DeferredContextMenu trigger={rowTrigger}>
            {menuContent}
        </DeferredContextMenu>
    ) : (
        <UserHoverCard userId={friend?.id} seed={friend}>
            <DeferredContextMenu trigger={rowTrigger}>
                {menuContent}
            </DeferredContextMenu>
        </UserHoverCard>
    );
}
