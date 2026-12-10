// 云端关注名单 (DLCX watchlist) 的读写。
//
// 依据旧版 VRCX-src\src\stores\settings\dlcx.js:
//   addWatch/removeWatch 只写 `configRepository.setString(DLCX_CONFIG_KEYS.watchlist,
//   JSON.stringify(watchlist.value))` (L180-204), 没有任何云端写入接口
//   (dlcxApi.js 的 9 个接口里没有 watchlist 写入) —— 云端名单就是 configs 表里的
//   一个扁平字符串数组, 键名沿用旧版 `VRCX_oversee_watchlist`
//   (configRepository 归一为 `config:vrcx_oversee_watchlist`)。
//
// 读写都保持「扁平字符串数组」形态, 不改成对象结构, 旧版安装升级后数据无缝继承。
// 注意: 另有未知键 `config:vrcx_oversee_watchedsync`, 本模块不读不写。

import { create } from 'zustand';

import configRepository from '@/repositories/configRepository';

/** 云端关注名单的 configs 键名 (沿用旧版 DLCX_CONFIG_KEYS.watchlist)。 */
export const DLCX_WATCHLIST_CONFIG_KEY = 'VRCX_oversee_watchlist';

/**
 * 校验并规范化关注用户 ID: trim + 转小写 + usr_ 前缀。
 * 与旧版 normalizeWatchId 一致, 非法值返回空串。
 */
export function normalizeWatchId(id: unknown): string {
    const userId = String(id ?? '')
        .trim()
        .toLowerCase();
    return /^usr_[a-z0-9-]+$/.test(userId) ? userId : '';
}

/** 解析存储值: 非法 JSON / 非数组回退空列表, 逐项校验去重。 */
export function parseWatchlistIds(raw: unknown): string[] {
    let parsed: unknown;
    try {
        parsed = JSON.parse(String(raw ?? '[]'));
    } catch {
        return [];
    }
    if (!Array.isArray(parsed)) {
        return [];
    }
    return Array.from(
        new Set(
            parsed
                .map((id) => normalizeWatchId(id))
                .filter((id) => id.length > 0)
        )
    );
}

export type DLCXWatchlistStoreState = {
    status: 'idle' | 'loading' | 'ready';
    watchlist: string[];
    /** 首次加载 (幂等, 并发调用共享同一个 Promise)。 */
    ensureLoaded: () => Promise<void>;
    /** 强制重新读取 configs (刷新按钮用)。 */
    reload: () => Promise<void>;
    /**
     * 加入云端关注名单。
     * @returns 是否新增成功; 非法 ID 或已存在返回 false。
     * @throws 持久化失败时抛错 (调用方提示失败, 界面不丢行)。
     */
    addWatch: (userId: string) => Promise<boolean>;
    /**
     * 从云端关注名单移除。
     * @returns 是否移除了条目。
     * @throws 持久化失败时抛错。
     */
    removeWatch: (userId: string) => Promise<boolean>;
};

const initialState: Pick<DLCXWatchlistStoreState, 'status' | 'watchlist'> = {
    status: 'idle',
    watchlist: []
};

let loadPromise: Promise<void> | null = null;
// 写操作串行执行: 避免并发添加时互相覆盖 (后写覆盖先写会丢 ID)。
let writeChain: Promise<unknown> = Promise.resolve();

function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const run = writeChain.then(task, task);
    writeChain = run.then(
        () => undefined,
        () => undefined
    );
    return run;
}

async function readWatchlist(): Promise<string[]> {
    const raw = await configRepository.getString(
        DLCX_WATCHLIST_CONFIG_KEY,
        '[]'
    );
    return parseWatchlistIds(raw);
}

async function persistWatchlist(next: string[]): Promise<void> {
    // 保持扁平数组形态: 旧版安装写进去的数组原样读回、写回。
    await configRepository.setString(
        DLCX_WATCHLIST_CONFIG_KEY,
        JSON.stringify(next)
    );
}

export const useDLCXWatchlistStore = create<DLCXWatchlistStoreState>()(
    (set, get) => ({
        ...initialState,
        async ensureLoaded() {
            if (get().status === 'ready') {
                return;
            }
            if (loadPromise) {
                return loadPromise;
            }
            loadPromise = (async () => {
                set({ status: 'loading' });
                try {
                    set({ watchlist: await readWatchlist(), status: 'ready' });
                } catch {
                    // 读取失败按「云端名单未知」处理: 保持当前值, 不阻断本地功能。
                    set({ status: 'ready' });
                }
            })().finally(() => {
                loadPromise = null;
            });
            return loadPromise;
        },
        async reload() {
            set({ status: 'loading' });
            try {
                set({ watchlist: await readWatchlist(), status: 'ready' });
            } catch {
                set({ status: 'ready' });
            }
        },
        addWatch(userId) {
            const id = normalizeWatchId(userId);
            if (!id) {
                return Promise.resolve(false);
            }
            return enqueueWrite(async () => {
                const { watchlist } = get();
                if (watchlist.includes(id)) {
                    return false;
                }
                const next = [...watchlist, id];
                await persistWatchlist(next);
                set({ watchlist: next });
                return true;
            });
        },
        removeWatch(userId) {
            const id = normalizeWatchId(userId);
            if (!id) {
                return Promise.resolve(false);
            }
            return enqueueWrite(async () => {
                const { watchlist } = get();
                if (!watchlist.includes(id)) {
                    return false;
                }
                const next = watchlist.filter((watchId) => watchId !== id);
                await persistWatchlist(next);
                set({ watchlist: next });
                return true;
            });
        }
    })
);

/** 重置 store (测试用)。 */
export function resetDLCXWatchlistStoreForTests() {
    loadPromise = null;
    writeChain = Promise.resolve();
    useDLCXWatchlistStore.setState(initialState);
}
