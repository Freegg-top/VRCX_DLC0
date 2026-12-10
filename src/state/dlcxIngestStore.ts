import { create } from 'zustand';

// DLCX 数据上报 (ingest) 的可观察状态。
// 只描述「最近一个上报周期的结果」, 供设置页 / 底栏展示; 本模块不做任何 UI 副作用,
// 也不弹提示 —— 失败与永久停止都只落到状态上, 由展示层决定是否显示。

/** 上报通道: ingest = 公开房间名单上报; discovery = 匿名世界发现 (两条通道状态独立)。 */
export type DLCXIngestChannel = 'ingest' | 'discovery';

/**
 * 状态机取值:
 * - off 开关关闭 (默认态, 不发任何请求)
 * - notConfigured 开关已开但未配置 license key
 * - idle 已就绪但本周期无可上报内容 (未登录 / 非公开实例 / 名单为空 / 快照未变化)
 * - sending 请求在飞
 * - ok 最近一次上报成功 (HTTP 202)
 * - retrying 网络或 5xx 失败, 退避等待重试 (30s → 60s → 120s + 抖动)
 * - deferred 本周期不重试的失败 (400 / 429 等), 下一次 60s 轮询自然再试
 * - rejected 401 / 403 永久停止 (改 license / apiBase 后自动恢复)
 */
export type DLCXIngestStatus =
    | 'off'
    | 'notConfigured'
    | 'idle'
    | 'sending'
    | 'ok'
    | 'retrying'
    | 'deferred'
    | 'rejected';

export type DLCXIngestChannelState = {
    status: DLCXIngestStatus;
    /** 最近一次发起请求的时间戳 (ms); 从未发起为 null。 */
    lastAttemptAt: number | null;
    /** 最近一次成功 (202) 的时间戳 (ms); 从未成功为 null。 */
    lastSuccessAt: number | null;
    /** 最近一次响应的 HTTP 状态码; 0 表示网络层失败 (无状态码)。 */
    lastStatus: number | null;
    /** 连续失败次数 (退避阶梯), 成功后归零。 */
    retryAttempt: number;
    /** 下一次退避重试的时间戳 (ms); 无待定重试为 null。 */
    nextRetryAt: number | null;
};

export type DLCXIngestStoreState = {
    ingest: DLCXIngestChannelState;
    discovery: DLCXIngestChannelState;
    setChannel: (
        channel: DLCXIngestChannel,
        patch: Partial<DLCXIngestChannelState>
    ) => void;
    resetChannel: (channel: DLCXIngestChannel) => void;
};

function createChannelState(): DLCXIngestChannelState {
    return {
        status: 'off',
        lastAttemptAt: null,
        lastSuccessAt: null,
        lastStatus: null,
        retryAttempt: 0,
        nextRetryAt: null
    };
}

const initialState: Pick<DLCXIngestStoreState, 'ingest' | 'discovery'> = {
    ingest: createChannelState(),
    discovery: createChannelState()
};

export const useDLCXIngestStore = create<DLCXIngestStoreState>()((set) => ({
    ...initialState,
    setChannel(channel, patch) {
        set((state) => {
            const current = state[channel];
            const next = { ...current, ...patch };
            const keys = Object.keys(next) as Array<
                keyof DLCXIngestChannelState
            >;
            // 值没变就不产生新引用, 避免 60s 轮询的空转唤醒订阅方。
            if (keys.every((key) => next[key] === current[key])) {
                return state;
            }
            return channel === 'ingest'
                ? { ingest: next }
                : { discovery: next };
        });
    },
    resetChannel(channel) {
        set(() =>
            channel === 'ingest'
                ? { ingest: createChannelState() }
                : { discovery: createChannelState() }
        );
    }
}));

/** 重置 store (测试用)。 */
export function resetDLCXIngestStoreForTests() {
    useDLCXIngestStore.setState({
        ingest: createChannelState(),
        discovery: createChannelState()
    });
}
