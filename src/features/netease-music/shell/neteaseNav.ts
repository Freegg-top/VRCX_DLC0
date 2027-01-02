// 网易云客户端的页面内导航：路由类型、历史栈（后退 / 前进）与每条记录的滚动位置。
//
// 网易云页是嵌在应用里的一个功能页，页面切换不走 react-router：这里自己维护一个历史栈，
// 外壳按 `scrollKey` 记住并恢复每个页面的滚动位置，从详情页返回列表时列表不会跳回顶部。

import { create, useStore } from 'zustand';

export type NeteaseRoute =
    | { kind: 'myPlaylists' } // 我的歌单（创建 / 收藏）—— 打开页面时的默认入口
    | { kind: 'discover' } // 发现音乐
    | { kind: 'fm' } // 私人FM（需要登录）
    | { kind: 'daily' } // 每日推荐（需要登录）
    | { kind: 'recent' } // 最近播放
    | { kind: 'toplists' } // 排行榜
    | { kind: 'category'; category: string } // 歌单分类（空字符串 = 全部）
    | { kind: 'search'; keyword: string }
    | { kind: 'playlist'; id: number }
    | { kind: 'artist'; id: number }
    | { kind: 'album'; id: number };

/** 左侧栏里有固定入口的页面；详情页没有对应入口，所以不会改变侧栏选中项。 */
export type NeteaseNavKind =
    | 'myPlaylists'
    | 'discover'
    | 'fm'
    | 'daily'
    | 'recent'
    | 'toplists'
    | 'category';

export type NeteaseNavEntry = {
    /** 这一条历史记录的唯一标识；外壳用它记住并恢复滚动位置。 */
    scrollKey: string;
    route: NeteaseRoute;
};

const NAV_KINDS: readonly NeteaseNavKind[] = [
    'myPlaylists',
    'discover',
    'fm',
    'daily',
    'recent',
    'toplists',
    'category'
];

function isNeteaseNavKind(kind: NeteaseRoute['kind']): kind is NeteaseNavKind {
    return (NAV_KINDS as readonly string[]).includes(kind);
}

/** 两个路由是不是同一个页面：同一种详情页要看 id / 关键词。 */
export function isSameNeteaseRoute(a: NeteaseRoute, b: NeteaseRoute): boolean {
    if (a.kind !== b.kind) {
        return false;
    }
    switch (a.kind) {
        case 'category':
            return a.category === (b as { category: string }).category;
        case 'search':
            return a.keyword === (b as { keyword: string }).keyword;
        case 'playlist':
        case 'artist':
        case 'album':
            return a.id === (b as { id: number }).id;
        default:
            return true;
    }
}

/** 侧栏选中项：当前页没有固定入口（详情页）时，沿用进入它之前的那一项。 */
function resolveSelectedKind(
    entries: readonly NeteaseNavEntry[],
    index: number
): NeteaseNavKind | null {
    for (
        let cursor = Math.min(index, entries.length - 1);
        cursor >= 0;
        cursor--
    ) {
        const kind = entries[cursor].route.kind;
        if (isNeteaseNavKind(kind)) {
            return kind;
        }
    }
    return null;
}

type NeteaseNavState = {
    entries: NeteaseNavEntry[];
    index: number;
    /** 每条历史记录离开时的滚动位置（scrollTop），按 `scrollKey` 存。 */
    scroll: Record<string, number>;
    /** 压入一条新的历史记录，并清空前进记录。 */
    navigate: (route: NeteaseRoute) => void;
    /** 替换当前这条历史记录（历史长度不变）。 */
    replace: (route: NeteaseRoute) => void;
    back: () => void;
    forward: () => void;
    rememberScroll: (scrollKey: string, top: number) => void;
    reset: () => void;
};

let scrollKeySeed = 0;

function createEntry(route: NeteaseRoute): NeteaseNavEntry {
    scrollKeySeed += 1;
    return { scrollKey: `ne-${scrollKeySeed}`, route };
}

function initialEntries(): NeteaseNavEntry[] {
    // 这个功能定位是「登录自己的网易云账号，快速找到自己的歌单」：默认落在「我的歌单」。
    return [createEntry({ kind: 'myPlaylists' })];
}

/** 丢掉已经不在历史栈里的记录的滚动位置，免得越攒越多。 */
function pruneScroll(
    scroll: Record<string, number>,
    dropped: readonly NeteaseNavEntry[]
): Record<string, number> {
    if (dropped.length === 0) {
        return scroll;
    }
    const next = { ...scroll };
    for (const entry of dropped) {
        delete next[entry.scrollKey];
    }
    return next;
}

export const useNeteaseNavStore = create<NeteaseNavState>((set, get) => ({
    entries: initialEntries(),
    index: 0,
    scroll: {},

    navigate(route) {
        const { entries, index, scroll } = get();
        const current = entries[index];
        // 已经在这一页：不重复压栈，免得后退时原地打转
        if (current && isSameNeteaseRoute(current.route, route)) {
            return;
        }
        const kept = entries.slice(0, index + 1);
        const dropped = entries.slice(index + 1);
        const next = [...kept, createEntry(route)];
        set({
            entries: next,
            index: next.length - 1,
            scroll: pruneScroll(scroll, dropped)
        });
    },

    replace(route) {
        const { entries, index, scroll } = get();
        const previous = entries[index];
        const next = [...entries];
        // 换了一页内容：给一条新的 scrollKey，滚动位置从头记
        next[index] = createEntry(route);
        set({
            entries: next,
            scroll: pruneScroll(scroll, previous ? [previous] : [])
        });
    },

    back() {
        const { index } = get();
        if (index > 0) {
            set({ index: index - 1 });
        }
    },

    forward() {
        const { entries, index } = get();
        if (index < entries.length - 1) {
            set({ index: index + 1 });
        }
    },

    rememberScroll(scrollKey, top) {
        const { scroll } = get();
        if (scroll[scrollKey] === top) {
            return;
        }
        set({ scroll: { ...scroll, [scrollKey]: top } });
    },

    reset() {
        set({ entries: initialEntries(), index: 0, scroll: {} });
    }
}));

export function useNeteaseNav() {
    const entries = useStore(useNeteaseNavStore, (state) => state.entries);
    const index = useStore(useNeteaseNavStore, (state) => state.index);
    const navigate = useStore(useNeteaseNavStore, (state) => state.navigate);
    const replace = useStore(useNeteaseNavStore, (state) => state.replace);
    const back = useStore(useNeteaseNavStore, (state) => state.back);
    const forward = useStore(useNeteaseNavStore, (state) => state.forward);
    const rememberScroll = useStore(
        useNeteaseNavStore,
        (state) => state.rememberScroll
    );

    const entry = entries[index] ?? entries[0];
    return {
        route: entry.route,
        scrollKey: entry.scrollKey,
        /** 侧栏选中项；详情页沿用进入它之前的固定项。 */
        selectedKind: resolveSelectedKind(entries, index),
        canGoBack: index > 0,
        canGoForward: index < entries.length - 1,
        navigate,
        replace,
        back,
        forward,
        rememberScroll
    };
}

/** 回到初始状态（我的歌单、只有一条历史）。测试与页面重新挂载时用。 */
export function resetNeteaseNav() {
    useNeteaseNavStore.getState().reset();
}
