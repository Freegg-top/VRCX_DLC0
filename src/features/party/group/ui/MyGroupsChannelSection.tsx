// 频道起始页的「我的群组」区块：列出我加入的 VRChat 群组，以及每个群的频道状态。
//
//   已有频道且我已核实加入 → 「进入」
//   已有频道但我还没加入   → 「加入」
//   还没有频道、我是群主   → 「创建频道」
//   还没有频道、别人是群主 → 「群主尚未创建」
//
// 点整行都跳到 `/channel/group/:groupId`，真正的加入 / 创建由频道页发起。

import { LockIcon, UsersRoundIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { FadeInImage } from '@/components/media/FadeInImage';
import type { LoadStatus } from '@/domain/shared/types';
import type { UserGroupsOverviewGroup } from '@/platform/tauri/bindings';
import groupProfileRepository from '@/repositories/groupProfileRepository';
import { convertFileUrlToImageUrl } from '@/services/entityMediaService';
import { AGGREGATE_ACTIONS_LOCKED_I18N_KEY } from '@/shared/accounts/aggregateActionPolicy';
import { useAccountBoundActionsLocked } from '@/state/aggregateActionPolicy';
import { useRuntimeStore } from '@/state/runtimeStore';

import { useChannelStore } from '../../channel/channelStore';
import { CHANNEL_MINI_BUTTON_CLASS } from '../../shell/channelTheme';
import { runChannelAction } from '../../shell/controller';
import {
    buildGroupChannelRoute,
    runGroupChannelAction,
    useGroupChannelStore
} from './core';
import {
    useGroupOwnerStates,
    type GroupOwnerState
} from './useGroupOwnerStates';

/** 一行的状态：决定按钮写什么、能不能点。 */
type GroupRowState = 'checking' | 'enter' | 'join' | 'create' | 'not_created';

type LookupLike = {
    exists: boolean;
    joined?: boolean;
    /** 核实过期：行按「未加入」显示，点了重新走加入（重新核实）。 */
    reverifyRequired?: boolean;
    memberCount?: number;
    title?: string;
};

type ListItemLike = {
    groupId: string;
    reverifyRequired?: boolean;
};

function GroupRowIcon({ group }: { group: UserGroupsOverviewGroup }) {
    const iconUrl = group.iconUrl
        ? convertFileUrlToImageUrl(group.iconUrl, 128)
        : '';
    return (
        <span className="flex size-[26px] shrink-0 items-center justify-center overflow-hidden rounded-[8px] bg-(--ch-fill-strong) text-(--ch-text-2)">
            {iconUrl ? (
                <FadeInImage
                    src={iconUrl}
                    alt=""
                    className="size-full object-cover"
                    fallback={<UsersRoundIcon className="size-3.5" />}
                />
            ) : (
                <UsersRoundIcon className="size-3.5" />
            )}
        </span>
    );
}

function resolveRowState(
    entry: LookupLike | undefined,
    inList: boolean,
    needsReverify: boolean,
    ownerState: GroupOwnerState | undefined
): GroupRowState {
    if (!entry) {
        return 'checking';
    }
    if (entry.exists) {
        // 核实过期时按「未加入」处理：点了重新加入（由频道页发起 join）。
        if (needsReverify) {
            return 'join';
        }
        return entry.joined || inList ? 'enter' : 'join';
    }
    if (ownerState === 'owner' || ownerState === 'unknown') {
        return 'create';
    }
    if (ownerState === 'not_owner') {
        return 'not_created';
    }
    return 'checking';
}

const ROW_ACTION_KEYS: Record<GroupRowState, string> = {
    checking: 'view.channel_group.start.checking',
    enter: 'view.channel_group.start.enter',
    join: 'view.channel_group.start.join',
    create: 'view.channel_group.start.create',
    not_created: 'view.channel_group.start.not_created'
};

export function MyGroupsChannelSection() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const endpoint = useRuntimeStore((state) => state.auth.currentUserEndpoint);
    const lookup = useGroupChannelStore((state) => state.lookup);
    const list = useGroupChannelStore((state) => state.list);
    // 群组频道的请求要带频道登录凭证，凭证只在「允许好友找到我」打开时才有。
    const presenceEnabled = useChannelStore((state) => state.enabled);
    // 聚合态（没聚焦任何账号）：群组列表与频道状态都查不出来，整块只给锁定提示。
    const locked = useAccountBoundActionsLocked();
    const [groups, setGroups] = useState<UserGroupsOverviewGroup[]>([]);
    const [status, setStatus] = useState<LoadStatus>('idle');
    const [reloadToken, setReloadToken] = useState(0);

    // 1) 我的群组（一次最多查 100 个群的频道状态）。
    useEffect(() => {
        if (!currentUserId) {
            setGroups([]);
            setStatus('idle');
            return undefined;
        }
        let active = true;
        setStatus('running');
        groupProfileRepository
            .getUserGroupsOverview({ userId: currentUserId, endpoint })
            .then((output) => {
                if (!active) {
                    return;
                }
                setGroups(Array.isArray(output?.groups) ? output.groups : []);
                setStatus('ready');
            })
            .catch(() => {
                if (!active) {
                    return;
                }
                setGroups([]);
                setStatus('error');
            });
        return () => {
            active = false;
        };
    }, [currentUserId, endpoint, reloadToken]);

    const groupIds = useMemo(
        () =>
            groups
                .map((group) => group.groupId)
                .filter((groupId) => Boolean(groupId))
                .slice(0, 100),
        [groups]
    );

    // 2) 每个群有没有频道、我有没有加入（没开「允许好友找到我」时没有凭证，查了也查不到）。
    useEffect(() => {
        if (!groupIds.length || !presenceEnabled) {
            return;
        }
        void runGroupChannelAction((controller) => controller.lookup(groupIds));
        void runGroupChannelAction((controller) => controller.refreshList());
    }, [groupIds, presenceEnabled]);

    // 3) 只给「还没有频道」的群查群主。
    const groupsWithoutChannel = useMemo(
        () =>
            groupIds.filter((groupId) => {
                const entry = lookup[groupId];
                return Boolean(entry) && entry.exists === false;
            }),
        [groupIds, lookup]
    );
    const permissionsOf = useCallback(
        (groupId: string) =>
            groups.find((group) => group.groupId === groupId)?.permissions ??
            [],
        [groups]
    );
    const ownerStates = useGroupOwnerStates(
        groupsWithoutChannel,
        currentUserId,
        permissionsOf
    ).states;

    if (locked) {
        // 聚合态：没有「我」这个身份，群组与频道状态都查不出来 —— 只给锁定提示。
        return (
            <section className="mt-5" data-testid="channel-my-groups">
                <div className="mb-1.5 flex h-6 items-center justify-between text-[12px] text-(--ch-text-2)">
                    <span>{t('view.channel_group.start.section_title')}</span>
                </div>
                <div
                    className="flex items-center gap-2 rounded-[8px] border border-dashed border-(--ch-line-strong) px-3.5 py-2.5"
                    data-testid="channel-my-groups-locked"
                    data-account-bound-actions-hint=""
                >
                    <LockIcon className="size-3.5 shrink-0 text-(--ch-text-3)" />
                    <p className="min-w-0 flex-1 text-[12px] leading-[1.6] text-(--ch-text-2)">
                        {t(AGGREGATE_ACTIONS_LOCKED_I18N_KEY)}
                    </p>
                </div>
            </section>
        );
    }

    if (!currentUserId) {
        return null;
    }

    return (
        <section className="mt-5" data-testid="channel-my-groups">
            <div className="mb-1.5 flex h-6 items-center justify-between text-[12px] text-(--ch-text-2)">
                <span>{t('view.channel_group.start.section_title')}</span>
                <button
                    type="button"
                    data-testid="channel-my-groups-refresh"
                    disabled={status === 'running'}
                    onClick={() => setReloadToken((token) => token + 1)}
                    className="text-[12px] text-(--ch-text-2) transition-colors hover:text-(--ch-text) disabled:opacity-50"
                >
                    {t('view.channel.shell.refresh')}
                </button>
            </div>
            {status === 'error' ? (
                <p
                    className="px-1 py-3 text-[12px] leading-[1.6] text-(--ch-danger)"
                    data-testid="channel-my-groups-error"
                >
                    {t('view.channel_group.start.error')}
                </p>
            ) : null}
            {status === 'running' && !groups.length ? (
                <p
                    className="px-1 py-3 text-[12px] leading-[1.6] text-(--ch-text-3)"
                    data-testid="channel-my-groups-loading"
                >
                    {t('view.channel_group.start.loading')}
                </p>
            ) : null}
            {status === 'ready' && !groups.length ? (
                <p
                    className="px-1 py-3 text-[12px] leading-[1.6] text-(--ch-text-3)"
                    data-testid="channel-my-groups-empty"
                >
                    {t('view.channel_group.start.empty')}
                </p>
            ) : null}
            {/* 没开「允许好友找到我」：群组频道的请求带不了登录凭证，先把开关打开。 */}
            {!presenceEnabled ? (
                <div
                    className="mb-1.5 flex items-center gap-3 rounded-[8px] border border-dashed border-(--ch-line-strong) px-3.5 py-2.5"
                    data-testid="channel-my-groups-presence"
                >
                    <p className="min-w-0 flex-1 text-[12px] leading-[1.6] text-(--ch-text-2)">
                        {t('view.channel_group.errors.presence_disabled')}
                    </p>
                    <button
                        type="button"
                        data-testid="channel-my-groups-enable-presence"
                        onClick={() => {
                            void runChannelAction((controller) =>
                                controller.setEnabled(true)
                            );
                        }}
                        className={CHANNEL_MINI_BUTTON_CLASS}
                    >
                        {t('view.channel_group.start.enable_presence')}
                    </button>
                </div>
            ) : null}
            {groups.length ? (
                <ul
                    className="max-h-[200px] overflow-y-auto"
                    data-testid="channel-my-groups-list"
                >
                    {groups.map((group) => {
                        const entry = lookup[group.groupId] as
                            | LookupLike
                            | undefined;
                        const listItem = (list as ListItemLike[] | null)?.find(
                            (item) => item.groupId === group.groupId
                        );
                        const inList = Boolean(listItem);
                        const needsReverify = Boolean(
                            entry?.reverifyRequired ||
                            listItem?.reverifyRequired
                        );
                        const state = resolveRowState(
                            entry,
                            inList,
                            needsReverify,
                            ownerStates[group.groupId]
                        );
                        const channelMembers =
                            entry?.exists &&
                            typeof entry.memberCount === 'number'
                                ? entry.memberCount
                                : null;
                        const meta = [
                            typeof group.memberCount === 'number'
                                ? t(
                                      'view.channel_group.start.row_meta_members',
                                      {
                                          count: group.memberCount
                                      }
                                  )
                                : '',
                            channelMembers === null
                                ? t(
                                      'view.channel_group.start.row_meta_no_channel'
                                  )
                                : t(
                                      'view.channel_group.start.row_meta_channel',
                                      {
                                          count: channelMembers
                                      }
                                  )
                        ]
                            .filter(Boolean)
                            .join(' · ');
                        return (
                            <li key={group.groupId}>
                                <button
                                    type="button"
                                    data-testid={`channel-my-group-${group.groupId}`}
                                    data-state={state}
                                    disabled={
                                        state === 'not_created' ||
                                        state === 'checking'
                                    }
                                    onClick={() =>
                                        navigate(
                                            buildGroupChannelRoute(
                                                group.groupId
                                            )
                                        )
                                    }
                                    className="flex h-10 w-full min-w-0 items-center gap-2.5 rounded-[8px] px-1 text-left transition-colors hover:bg-(--ch-hover) disabled:pointer-events-none disabled:opacity-50"
                                >
                                    <GroupRowIcon group={group} />
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate text-[13px] text-(--ch-text)">
                                            {group.name || group.groupId}
                                        </span>
                                        <span className="block truncate text-[11px] text-(--ch-text-3)">
                                            {meta}
                                        </span>
                                    </span>
                                    <span className={CHANNEL_MINI_BUTTON_CLASS}>
                                        {state === 'join' && needsReverify
                                            ? t(
                                                  'view.channel_group.start.reverify'
                                              )
                                            : t(ROW_ACTION_KEYS[state])}
                                    </span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            ) : null}
        </section>
    );
}
