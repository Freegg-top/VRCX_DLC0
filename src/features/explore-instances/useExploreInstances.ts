/**
 * 「探索实例」的数据控制器（旧版 `composables/useExploreInstances.js` 的移植）。
 *
 * 保留的旧版机制：
 * - 每个货架一份 `items / nextCursor / isLoading / hasLoaded / error` 状态；
 * - `selectShelf` 切页签时懒加载（未加载过才拉）；
 * - `loadShelfContent(entry, { append })` 失败置 `error`、成功覆盖或追加条目；
 * - `updateEvent` 把关注态回写后的活动按 id 合并回货架；
 * - 好友名按位置归组（`friendNamesByLocation`）。
 *
 * 显式放弃的旧版机制（新版后端没有对应命令）：
 * - `loadShelves()`：货架列表来自 `infoPush` 的 ContentShelf，新版没有该命令，
 *   改为 `exploreInstancesModel.EXPLORE_SHELVES` 静态表；
 * - 实例货架的「加载更多」：`instances/discover` / `instances/active` 没有游标
 *   或 offset 入参（后端一次性返回），只有活动货架保留游标分页。
 */

import {
    useCallback,
    useEffect,
    useMemo,
    useReducer,
    useRef,
    useState
} from 'react';

import { useMergedFriendRoster } from '@/components/accounts/useMergedFriendRoster';
import { presenceLiveInstanceTag, presenceOf } from '@/domain/friends/presence';
import {
    commands,
    type CalendarDiscoverParams,
    type HttpApiExecuteResponse,
    type OwnerId,
    type VrchatToolsCalendarDiscoverInput
} from '@/platform/tauri/bindings';
import vrchatInstanceRepository from '@/repositories/vrchatInstanceRepository';
import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import type { GroupCalendarEventRecord } from '@/repositories/vrchatToolsRepository';
import { resolveActingUserId } from '@/services/actingIdentityService';
import { isRecord } from '@/shared/utils/record';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useOwnerDataScopeKey } from '@/state/ownerDataScope';

import {
    EXPLORE_SHELVES,
    buildFriendNamesByLocation,
    isEventShelf,
    isInstanceShelf,
    mergeExploreEvent,
    normalizeExploreInstance,
    type ExploreInstanceShelfSource,
    type ExploreShelfDefinition,
    type ExploreShelfItem
} from './exploreInstancesModel';

/** 活动货架每页条数（与 Tools 的活动发现页一致）。 */
const EVENT_PAGE_SIZE = 30;

export type ExploreShelfEntry = {
    shelf: ExploreShelfDefinition;
    items: ExploreShelfItem[];
    nextCursor: string;
    isLoading: boolean;
    hasLoaded: boolean;
    error: boolean;
};

type ExploreShelvesState = {
    entries: ExploreShelfEntry[];
};

type ExploreShelvesAction =
    | { type: 'reset'; entries: ExploreShelfEntry[] }
    | { type: 'load-start'; shelfId: string }
    | {
          type: 'load-success';
          shelfId: string;
          items: ExploreShelfItem[];
          nextCursor: string;
          append: boolean;
      }
    | { type: 'load-failure'; shelfId: string }
    | {
          type: 'update-event';
          shelfId: string;
          event: GroupCalendarEventRecord;
          eventId: string;
      };

function createShelfEntries(): ExploreShelfEntry[] {
    return EXPLORE_SHELVES.map((shelf) => ({
        shelf,
        items: [],
        nextCursor: '',
        isLoading: false,
        hasLoaded: false,
        error: false
    }));
}

function updateEntry(
    state: ExploreShelvesState,
    shelfId: string,
    patch: (entry: ExploreShelfEntry) => ExploreShelfEntry
): ExploreShelvesState {
    return {
        entries: state.entries.map((entry) =>
            entry.shelf.id === shelfId ? patch(entry) : entry
        )
    };
}

function exploreShelvesReducer(
    state: ExploreShelvesState,
    action: ExploreShelvesAction
): ExploreShelvesState {
    switch (action.type) {
        case 'reset':
            return { entries: action.entries };
        case 'load-start':
            return updateEntry(state, action.shelfId, (entry) => ({
                ...entry,
                // 旧版：开始加载即标记 hasLoaded，失败时 error 置 true 并保留旧条目。
                hasLoaded: true,
                isLoading: true,
                error: false
            }));
        case 'load-success':
            return updateEntry(state, action.shelfId, (entry) => ({
                ...entry,
                items: action.append
                    ? [...entry.items, ...action.items]
                    : action.items,
                nextCursor: action.nextCursor,
                isLoading: false,
                error: false
            }));
        case 'load-failure':
            return updateEntry(state, action.shelfId, (entry) => ({
                ...entry,
                isLoading: false,
                error: true
            }));
        case 'update-event':
            return updateEntry(state, action.shelfId, (entry) => ({
                ...entry,
                items: mergeExploreEvent(
                    entry.items,
                    action.event,
                    action.eventId
                )
            }));
        default:
            return state;
    }
}

type DiscoverEventPage = {
    nextCursor?: unknown;
    results?: unknown;
};

function loadInstanceRows(source: ExploreInstanceShelfSource) {
    // 聚焦非活跃账号 → 以该账号的隔离客户端请求；缺省走活跃会话。
    const actingUserId = resolveActingUserId() ?? null;
    return source === 'active'
        ? commands.appVrchatInstancesActiveGet(actingUserId)
        : commands.appVrchatInstancesDiscoverGet(actingUserId);
}

/**
 * `app__vrchat_tools_calendar_discover_get` 的最终签名：命令级尾参 `actingUserId`
 * （`OwnerId | null`；`null` = 主会话）。
 *
 * `bindings.ts` 将在整合时由主会话重生成；在那之前这里做一次受控断言，
 * 重生成后实际签名与该类型一致，断言退化为恒等、依然成立。
 */
type AppVrchatToolsCalendarDiscoverGet = (
    input: VrchatToolsCalendarDiscoverInput,
    actingUserId: OwnerId | null
) => Promise<HttpApiExecuteResponse>;

function appVrchatToolsCalendarDiscoverGet(
    input: VrchatToolsCalendarDiscoverInput,
    actingUserId: OwnerId | null
) {
    const command =
        commands.appVrchatToolsCalendarDiscoverGet as AppVrchatToolsCalendarDiscoverGet;
    return command(input, actingUserId);
}

async function loadEventRows(scope: 'live' | 'upcoming', nextCursor: string) {
    const params: CalendarDiscoverParams = {
        scope,
        n: EVENT_PAGE_SIZE,
        upcomingSort: scope === 'upcoming' ? 'startTime_ascending' : null,
        requireLinkedInstance: null,
        nextCursor: nextCursor || null
    };
    // 活动货架与实例货架同一口径：聚焦非活跃账号 → 以该账号的隔离客户端请求。
    const actingUserId = resolveActingUserId() ?? null;
    const page = unwrapVrchatResponse<DiscoverEventPage>(
        await appVrchatToolsCalendarDiscoverGet({ params }, actingUserId),
        'calendar/discover',
        { fallbackMessage: 'VRChat tool request failed' }
    ).json;
    const rows = Array.isArray(page?.results) ? page.results : [];
    return {
        items: rows.filter(isRecord) as GroupCalendarEventRecord[],
        nextCursor: typeof page?.nextCursor === 'string' ? page.nextCursor : ''
    };
}

function friendLocation(friend: unknown): string {
    const presence = presenceOf(friend);
    return presence
        ? presenceLiveInstanceTag(presence, { preferTraveling: false })
        : '';
}

function friendName(friend: unknown): string {
    if (!isRecord(friend)) {
        return '';
    }
    return (
        (typeof friend.displayName === 'string' && friend.displayName.trim()) ||
        (typeof friend.username === 'string' && friend.username.trim()) ||
        (typeof friend.id === 'string' ? friend.id : '')
    );
}

export function useExploreInstances() {
    const [state, dispatch] = useReducer(
        exploreShelvesReducer,
        undefined,
        () => ({
            entries: createShelfEntries()
        })
    );
    const [activeShelfId, setActiveShelfId] = useState(
        () => EXPLORE_SHELVES[0]?.id ?? ''
    );
    const [createOptions, setCreateOptions] = useState<{
        categories: { id: string; name: string }[];
        vibes: { id: string; name: string }[];
    }>({ categories: [], vibes: [] });
    // 追加分页要读当前游标：reducer 状态放在 ref 里给异步回调用。
    const stateRef = useRef(state);
    useEffect(() => {
        stateRef.current = state;
    }, [state]);
    // 懒加载守卫（hasLoaded / isLoading），与旧版 entry 上的同名字段等价。
    const runtimeRef = useRef(
        new Map<string, { hasLoaded: boolean; isLoading: boolean }>()
    );
    const ownerScopeKey = useOwnerDataScopeKey();

    const shelves = state.entries;
    const instanceShelves = useMemo(
        () => shelves.filter((entry) => isInstanceShelf(entry.shelf)),
        [shelves]
    );
    const eventShelves = useMemo(
        () => shelves.filter((entry) => isEventShelf(entry.shelf)),
        [shelves]
    );
    const activeShelf = useMemo(
        () => shelves.find((entry) => entry.shelf.id === activeShelfId),
        [shelves, activeShelfId]
    );

    const loadShelfContent = useCallback(
        async (
            shelfId: string,
            { append = false }: { append?: boolean } = {}
        ) => {
            const entry = stateRef.current.entries.find(
                (candidate) => candidate.shelf.id === shelfId
            );
            if (!entry) {
                return;
            }
            const runtime = runtimeRef.current.get(shelfId) ?? {
                hasLoaded: false,
                isLoading: false
            };
            runtimeRef.current.set(shelfId, runtime);
            if (runtime.isLoading) {
                return;
            }
            runtime.hasLoaded = true;
            runtime.isLoading = true;
            dispatch({ type: 'load-start', shelfId });
            try {
                if (isInstanceShelf(entry.shelf)) {
                    const rows = await loadInstanceRows(entry.shelf.source);
                    const items = rows
                        .map((row) => normalizeExploreInstance(row))
                        .filter((item): item is NonNullable<typeof item> =>
                            Boolean(item)
                        );
                    dispatch({
                        type: 'load-success',
                        shelfId,
                        items,
                        nextCursor: '',
                        append: false
                    });
                } else {
                    const page = await loadEventRows(
                        entry.shelf.scope,
                        append ? entry.nextCursor : ''
                    );
                    dispatch({
                        type: 'load-success',
                        shelfId,
                        items: page.items,
                        nextCursor: page.nextCursor,
                        append
                    });
                }
            } catch (error) {
                console.error(`Failed to load explore shelf ${shelfId}`, error);
                dispatch({ type: 'load-failure', shelfId });
            } finally {
                runtime.isLoading = false;
            }
        },
        []
    );

    const selectShelf = useCallback(
        (shelfId: string) => {
            setActiveShelfId(shelfId);
            const runtime = runtimeRef.current.get(shelfId);
            if (!runtime || (!runtime.hasLoaded && !runtime.isLoading)) {
                void loadShelfContent(shelfId);
            }
        },
        [loadShelfContent]
    );

    const updateEvent = useCallback(
        (shelfId: string, event: GroupCalendarEventRecord, eventId: string) => {
            dispatch({ type: 'update-event', shelfId, event, eventId });
        },
        []
    );

    // 视角账号（聚焦账号）换了：货架内容全部作废，重新懒加载。
    useEffect(() => {
        runtimeRef.current = new Map();
        dispatch({ type: 'reset', entries: createShelfEntries() });
        const firstShelfId = EXPLORE_SHELVES[0]?.id ?? '';
        setActiveShelfId(firstShelfId);
        if (firstShelfId) {
            void loadShelfContent(firstShelfId);
        }
    }, [loadShelfContent, ownerScopeKey]);

    // 实例分类 / 氛围（旧版 instanceStore 的 instanceCategories / instanceVibes）。
    useEffect(() => {
        let cancelled = false;
        vrchatInstanceRepository
            .getInstanceCreateOptions()
            .then((options) => {
                if (cancelled) {
                    return;
                }
                setCreateOptions({
                    categories: options.categories ?? [],
                    vibes: options.vibes ?? []
                });
            })
            .catch((error: unknown) => {
                console.warn(
                    '[explore-instances] failed to load categories',
                    error
                );
            });
        return () => {
            cancelled = true;
        };
    }, []);

    // 好友名按位置归组：活跃账号名册交给合并名册选择器，聚焦副账号时看它自己的好友。
    const activeUserId = useFriendRosterStore((state) => state.currentUserId);
    const friendsById = useFriendRosterStore((state) => state.friendsById);
    const onlineIds = useFriendRosterStore((state) => state.onlineIds);
    const activeIds = useFriendRosterStore((state) => state.activeIds);
    const offlineIds = useFriendRosterStore((state) => state.offlineIds);
    const orderedFriendIds = useFriendRosterStore(
        (state) => state.orderedFriendIds
    );
    const roster = useMergedFriendRoster({
        activeUserId,
        friendsById,
        onlineIds,
        activeIds,
        offlineIds,
        orderedFriendIds
    });
    const friendNamesByLocation = useMemo(
        () =>
            buildFriendNamesByLocation(
                Object.values(roster.friendsById),
                friendLocation,
                friendName
            ),
        [roster.friendsById]
    );

    return {
        shelves,
        instanceShelves,
        eventShelves,
        activeShelfId,
        activeShelf,
        // 旧版的 isLoading 属于「拉货架列表」；静态货架下等价于当前货架的加载态。
        isLoading: activeShelf?.isLoading ?? false,
        hasLoaded: activeShelf?.hasLoaded ?? false,
        friendNamesByLocation,
        categories: createOptions.categories,
        vibes: createOptions.vibes,
        selectShelf,
        loadShelfContent,
        updateEvent
    };
}
