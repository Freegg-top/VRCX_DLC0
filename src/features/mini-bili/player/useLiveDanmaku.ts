// 直播间的实时弹幕：进入时让程序侧开始接收，离开时停掉；只处理本房间的事件。
//
// 弹幕只能看、不能发：这里没有任何发送入口。

import { useCallback, useEffect, useRef, useState } from 'react';

import { commands } from '@/platform/tauri/bindings';
import { onTauriEvent } from '@/platform/tauri/events';
import { isRecord } from '@/shared/utils/record';

import { DANMAKU_WHITE } from './danmakuEngine';
import {
    LIVE_DANMAKU_WINDOW_MAX,
    createLiveClock,
    type LiveClock,
    type LiveDanmakuItem
} from './liveDanmaku';

export const BILI_LIVE_DANMAKU_EVENT = 'bili-live-danmaku';

export type LiveDanmakuStatus =
    | 'connecting'
    | 'connected'
    | 'reconnecting'
    | 'failed'
    | 'stopped';

const LIVE_DANMAKU_STATUSES: readonly LiveDanmakuStatus[] = [
    'connecting',
    'connected',
    'reconnecting',
    'failed',
    'stopped'
];

/** 程序侧事件里的一条弹幕（已收敛成合法值）。 */
type RawLiveDanmaku = {
    text: string;
    mode: number;
    size: number;
    color: number;
    /** 醒目留言的金额；不是付费留言就是 null。 */
    price: number | null;
};

type RawLiveEvent =
    | {
          roomId: number;
          kind: 'status';
          status: LiveDanmakuStatus;
          message: string | null;
      }
    | { roomId: number; kind: 'danmaku'; items: RawLiveDanmaku[] }
    | { roomId: number; kind: 'popularity'; popularity: number }
    | { roomId: number; kind: 'watched'; num: number; textSmall: string | null }
    | { roomId: number; kind: 'stream'; live: boolean; message: string | null };

function toNumber(value: unknown): number | null {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

function toText(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null;
    }
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
}

function toBoolean(value: unknown): boolean | null {
    if (typeof value === 'boolean') {
        return value;
    }
    const parsed = toNumber(value);
    return parsed === null ? null : parsed > 0;
}

function toDanmakuItems(value: unknown): RawLiveDanmaku[] {
    if (!Array.isArray(value)) {
        return [];
    }
    const items: RawLiveDanmaku[] = [];
    for (const entry of value) {
        if (!isRecord(entry)) {
            continue;
        }
        const text = toText(entry.text);
        if (text === null) {
            continue;
        }
        items.push({
            text,
            mode: toNumber(entry.mode) ?? 1,
            size: toNumber(entry.size) ?? 25,
            color: (toNumber(entry.color) ?? DANMAKU_WHITE) & 0xffffff,
            price: toNumber(entry.price)
        });
    }
    return items;
}

/** 把事件载荷收敛成合法形状；房间号或类型认不出来就整条丢掉。 */
export function parseLiveEvent(payload: unknown): RawLiveEvent | null {
    if (!isRecord(payload)) {
        return null;
    }
    const roomId = toNumber(payload.roomId);
    if (roomId === null) {
        return null;
    }
    switch (payload.kind) {
        case 'status': {
            const status = LIVE_DANMAKU_STATUSES.find(
                (candidate) => candidate === payload.status
            );
            if (!status) {
                return null;
            }
            return {
                roomId,
                kind: 'status',
                status,
                message: toText(payload.message)
            };
        }
        case 'danmaku':
            return {
                roomId,
                kind: 'danmaku',
                items: toDanmakuItems(payload.items)
            };
        case 'popularity': {
            const popularity = toNumber(payload.popularity);
            return popularity === null
                ? null
                : { roomId, kind: 'popularity', popularity };
        }
        case 'watched': {
            const num = toNumber(payload.num);
            return num === null
                ? null
                : {
                      roomId,
                      kind: 'watched',
                      num,
                      textSmall: toText(payload.textSmall)
                  };
        }
        case 'stream': {
            const live = toBoolean(payload.live);
            return live === null
                ? null
                : {
                      roomId,
                      kind: 'stream',
                      live,
                      message: toText(payload.message)
                  };
        }
        default:
            return null;
    }
}

function formatPrice(price: number): string {
    return String(Math.round(price * 100) / 100);
}

/** 醒目留言（付费留言）：文字前面拼上金额，按顶部弹幕处理。 */
function toLiveDanmakuItem(
    raw: RawLiveDanmaku,
    id: number,
    time: number
): LiveDanmakuItem {
    const paid = raw.price !== null && raw.price > 0;
    return {
        id,
        time,
        mode: paid ? 5 : raw.mode,
        size: raw.size,
        color: raw.color,
        text: paid
            ? `￥${formatPrice(raw.price as number)} ${raw.text}`
            : raw.text
    };
}

export type LiveDanmakuState = {
    /** 窗口里的弹幕（按到达先后，最多 `LIVE_DANMAKU_WINDOW_MAX` 条）。 */
    items: LiveDanmakuItem[];
    status: LiveDanmakuStatus;
    /** 状态附带的说明文字（程序侧给的），没有就是 null。 */
    statusMessage: string | null;
    popularity: number | null;
    watched: number | null;
    watchedText: string | null;
    /** 是否在播；收到下播事件后为 false。 */
    live: boolean;
    /** 下播事件附带的说明文字。 */
    streamMessage: string | null;
    /** 直播时钟：弹幕条目的 `time` 就是它到达时的读数。 */
    clock: LiveClock;
    /** 连接失败后重新连接。 */
    retry: () => void;
};

type LiveDanmakuData = Omit<LiveDanmakuState, 'clock' | 'retry'>;

const INITIAL: LiveDanmakuData = {
    items: [],
    status: 'connecting',
    statusMessage: null,
    popularity: null,
    watched: null,
    watchedText: null,
    live: true,
    streamMessage: null
};

export function useLiveDanmaku(roomId: number): LiveDanmakuState {
    // 整个挂载期间只有这一个时钟：弹幕的 time 与画布读的「现在」都从它来。
    const [clock] = useState(createLiveClock);
    const nextIdRef = useRef(1);
    const startRef = useRef<(() => void) | null>(null);
    const [data, setData] = useState<LiveDanmakuData>(INITIAL);

    useEffect(() => {
        if (!Number.isFinite(roomId) || roomId <= 0) {
            return;
        }
        let disposed = false;
        let unsubscribe: (() => void) | null = null;
        /** 开始接收的请求是否还没返回；以及它何时有结果（成功或失败都算）。 */
        let startPending = false;
        let startSettled: Promise<void> = Promise.resolve();
        // 换房间：上一个房间的弹幕与状态全部作废。
        setData(INITIAL);

        const handleEvent = (payload: unknown) => {
            if (disposed) {
                return;
            }
            const event = parseLiveEvent(payload);
            if (!event || event.roomId !== roomId) {
                return;
            }
            switch (event.kind) {
                case 'status':
                    setData((current) => ({
                        ...current,
                        status: event.status,
                        statusMessage: event.message
                    }));
                    return;
                case 'popularity':
                    setData((current) => ({
                        ...current,
                        popularity: event.popularity
                    }));
                    return;
                case 'watched':
                    setData((current) => ({
                        ...current,
                        watched: event.num,
                        watchedText: event.textSmall
                    }));
                    return;
                case 'stream':
                    setData((current) => ({
                        ...current,
                        live: event.live,
                        streamMessage: event.message
                    }));
                    return;
                case 'danmaku': {
                    const time = clock.now();
                    const batch: LiveDanmakuItem[] = [];
                    for (const raw of event.items) {
                        batch.push(
                            toLiveDanmakuItem(raw, nextIdRef.current++, time)
                        );
                    }
                    if (batch.length === 0) {
                        return;
                    }
                    setData((current) => {
                        const items = current.items.concat(batch);
                        if (items.length > LIVE_DANMAKU_WINDOW_MAX) {
                            items.splice(
                                0,
                                items.length - LIVE_DANMAKU_WINDOW_MAX
                            );
                        }
                        return { ...current, items };
                    });
                    return;
                }
            }
        };

        /** 开始接收（幂等）：「重试」也走这里，只重连、不先断开。 */
        const start = () => {
            if (disposed) {
                return;
            }
            setData((current) => ({
                ...current,
                status: 'connecting',
                statusMessage: null
            }));
            startPending = true;
            const request = commands.biliLiveDanmakuStart(roomId);
            startSettled = request.then(
                () => undefined,
                () => undefined
            );
            void request
                .catch(() => {
                    if (disposed) {
                        return;
                    }
                    setData((current) =>
                        current.status === 'connecting'
                            ? { ...current, status: 'failed' }
                            : current
                    );
                })
                .finally(() => {
                    startPending = false;
                });
        };
        startRef.current = start;

        void onTauriEvent(BILI_LIVE_DANMAKU_EVENT, handleEvent)
            .then((off) => {
                // 订阅是异步的：卸载发生在它完成之前时立刻退订，免得给已卸载的组件发事件。
                if (disposed) {
                    off();
                    return;
                }
                unsubscribe = off;
            })
            .catch(() => {
                // 不在程序壳里（单测 / 浏览器预览）时没有事件通道，忽略即可。
            });
        start();

        return () => {
            disposed = true;
            startRef.current = null;
            unsubscribe?.();
            const stop = () => {
                void commands
                    .biliLiveDanmakuStop(roomId)
                    .catch(() => undefined);
            };
            if (startPending) {
                // 开始的那次请求还没返回：等它有了结果再停（最多等 3 秒），
                // 保证程序侧先登记好这条通道、然后才把它停掉。
                void Promise.race([
                    startSettled,
                    new Promise((resolve) => {
                        setTimeout(resolve, 3000);
                    })
                ]).then(stop, stop);
            } else {
                stop();
            }
        };
    }, [clock, roomId]);

    const retry = useCallback(() => {
        startRef.current?.();
    }, []);

    return { ...data, clock, retry };
}
