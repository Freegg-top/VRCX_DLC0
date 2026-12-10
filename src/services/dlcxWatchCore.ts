// DLCX 云端观测 SSE 数据流核心纯函数 (移植自旧版 dlcxWatchCore.js):
// 无 React / zustand / Tauri 依赖, 全部可用 fake timers 单测。
// 被 dlcxWatch.ts (传输层) 与 dlcxCoordinator.ts (分发层) 复用。

/** 单个已闭合的 SSE 事件。 */
export type SseEvent = {
    event: string;
    data: string;
};

/**
 * 云端 beacon 原始载荷。字段宽松: 未知字段保留, 缺失字段由消费方兜底,
 * 与后端「类型宽松、未知字段不丢」的契约一致。
 */
export type DlcxBeacon = {
    id?: unknown;
    user_id?: unknown;
    location?: unknown;
    world_id?: unknown;
    [key: string]: unknown;
};

/** 命中分类: 关注名单 / 黑名单 / 两边都命中。 */
export type DlcxBeaconClassification = 'watch' | 'block' | 'both';

export type ClassifyBeaconInput = {
    userId: string;
    watchSet: ReadonlySet<string>;
    blockSet: ReadonlySet<string>;
    enableWatchPush: boolean;
    enableBlockAlerts: boolean;
};

/**
 * 单个 SSE 事件块解析: 注释行忽略, event:/data: 聚合, data 多行用 \n 连接。
 *
 * @param block 不含尾部空行的完整事件块
 * @returns 无 data 字段时返回 null
 */
function parseEventBlock(block: string): SseEvent | null {
    if (!block) {
        return null;
    }
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
        if (!line || line.startsWith(':')) {
            continue;
        }
        if (line.startsWith('event:')) {
            event = line.slice(6).trimStart();
        } else if (line === 'data' || line.startsWith('data:')) {
            dataLines.push(
                line.startsWith('data:') ? line.slice(5).replace(/^ /, '') : ''
            );
        }
    }
    if (!dataLines.length) {
        return null;
    }
    return { event, data: dataLines.join('\n') };
}

/**
 * 流式 SSE 解析: 输入累计 buffer, 返回已闭合事件与剩余半行/半块。
 * 跨 chunk 粘包 (一次多个事件) 与半行 (事件被截断) 均通过 rest 回传处理。
 * keepalive 注释行 (": keepalive") 无 data 字段, 天然被丢弃。
 */
export function parseSseChunk(buffer: string): {
    events: SseEvent[];
    rest: string;
} {
    // \r\n 与孤立 \r 统一为 \n (SSE 规范允许三种换行)
    const text = String(buffer ?? '')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n');
    const events: SseEvent[] = [];
    let start = 0;
    let idx = text.indexOf('\n\n', start);
    while (idx !== -1) {
        const parsed = parseEventBlock(text.slice(start, idx));
        if (parsed) {
            events.push(parsed);
        }
        start = idx + 2;
        idx = text.indexOf('\n\n', start);
    }
    return { events, rest: text.slice(start) };
}

/**
 * 关注/黑名单第一道过滤: 未命中返回 null, 命中返回 'watch' | 'block' | 'both'。
 */
export function classifyBeacon({
    userId,
    watchSet,
    blockSet,
    enableWatchPush,
    enableBlockAlerts
}: ClassifyBeaconInput): DlcxBeaconClassification | null {
    const watched = Boolean(enableWatchPush) && watchSet.has(userId);
    const blocked = Boolean(enableBlockAlerts) && blockSet.has(userId);
    if (watched && blocked) {
        return 'both';
    }
    if (watched) {
        return 'watch';
    }
    if (blocked) {
        return 'block';
    }
    return null;
}

/**
 * 同 beacon id 去重 (重连后可能重放), 环形容量上限防止无限增长。
 */
export class BeaconIdDeduper {
    readonly capacity: number;
    private readonly ids = new Set<string>();

    constructor(capacity = 1024) {
        this.capacity = capacity;
    }

    /** @returns True = 放行 */
    isNew(id: unknown): boolean {
        const key = String(id ?? '');
        // 契约裁决: 正常 beacon 都有 id; 缺 id 时不参与去重直接放行 (宁可重复不可漏报)
        if (!key) {
            return true;
        }
        if (this.ids.has(key)) {
            return false;
        }
        this.ids.add(key);
        if (this.ids.size > this.capacity) {
            const oldest = this.ids.values().next().value;
            if (typeof oldest === 'string') {
                this.ids.delete(oldest);
            }
        }
        return true;
    }

    clear(): void {
        this.ids.clear();
    }
}

/**
 * 期望的 SSE 数据事件名: 服务端发 event: beacon; 兜底接受缺省 event 名 (message),
 * 防服务端契约漂移时静默丢数据。
 */
export const SSE_DATA_EVENTS: ReadonlySet<string> = new Set([
    'beacon',
    'message'
]);

/**
 * 同一 user_id + location 的推送在 TTL 内去重防轰炸。
 */
export class PresenceToastDeduper {
    readonly ttlMs: number;
    /** key -> last toast timestamp */
    private readonly entries = new Map<string, number>();

    constructor(ttlMs = 10 * 60 * 1000) {
        this.ttlMs = ttlMs;
    }

    /** @returns True = 允许推送, false = TTL 内重复 */
    shouldNotify(userId: string, location: string, now = Date.now()): boolean {
        const key = `${userId}\n${location}`;
        const last = this.entries.get(key);
        if (typeof last === 'number' && now - last < this.ttlMs) {
            return false;
        }
        this.entries.set(key, now);
        // 顺带清理过期项, 防止长跑后 Map 无限增长
        for (const [entryKey, timestamp] of this.entries) {
            if (now - timestamp >= this.ttlMs) {
                this.entries.delete(entryKey);
            }
        }
        return true;
    }

    clear(): void {
        this.entries.clear();
    }
}

export type BeaconWindowAggregatorOptions<TBeacon> = {
    windowMs?: number;
    onFlush: (location: string, beacons: TBeacon[]) => void;
    schedule?: (fn: () => void, ms: number) => unknown;
    cancel?: (handle: unknown) => void;
};

type AggregatorGroup<TBeacon> = {
    beacons: TBeacon[];
    handle: unknown;
};

/**
 * D3 同房聚合: 命中事件进入 windowMs 窗口缓冲, 按 location 分组;
 * 窗口关闭时整组回调 onFlush(location, beacons)。
 */
export class BeaconWindowAggregator<TBeacon extends { location?: unknown }> {
    readonly windowMs: number;
    private readonly onFlush: (location: string, beacons: TBeacon[]) => void;
    private readonly schedule: (fn: () => void, ms: number) => unknown;
    private readonly cancel: (handle: unknown) => void;
    private readonly groups = new Map<string, AggregatorGroup<TBeacon>>();

    constructor({
        windowMs = 2500,
        onFlush,
        schedule,
        cancel
    }: BeaconWindowAggregatorOptions<TBeacon>) {
        this.windowMs = windowMs;
        this.onFlush = onFlush;
        this.schedule = schedule || ((fn, ms) => setTimeout(fn, ms));
        this.cancel = cancel || ((handle) => clearTimeout(handle as never));
    }

    /** @returns 是否进入窗口 (无 location 直接丢弃) */
    add(beacon: TBeacon): boolean {
        const location = String(beacon?.location || '');
        if (!location) {
            return false;
        }
        let group = this.groups.get(location);
        if (!group) {
            group = { beacons: [], handle: null };
            this.groups.set(location, group);
            group.handle = this.schedule(() => {
                this.flush(location);
            }, this.windowMs);
        }
        group.beacons.push(beacon);
        return true;
    }

    /** @returns 已取出的 beacon 列表 (用于测试与强制刷新) */
    flush(location: string): TBeacon[] {
        const group = this.groups.get(location);
        if (!group) {
            return [];
        }
        if (group.handle !== null) {
            this.cancel(group.handle);
        }
        this.groups.delete(location);
        this.onFlush(location, group.beacons);
        return group.beacons;
    }

    /** 停止所有窗口, 丢弃未消费事件。 */
    reset(): void {
        for (const group of this.groups.values()) {
            if (group.handle !== null) {
                this.cancel(group.handle);
            }
        }
        this.groups.clear();
    }
}
