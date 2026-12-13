import { create } from 'zustand';

import type { RemoteModerationRow } from '../bindings';
import type { MobileModerationScopeReason } from '../components/moderation/moderationModel';

/**
 * 拉黑与举报页的渲染镜像。
 *
 * 事实全部来自后端命令（`app__moderation_sync_refresh` 的远端行、失败时
 * `app__local_moderation_list` 的本地快照、`app__moderation_sync_update` 的写结果），
 * 这里只保留界面要用的最小字段。
 *
 * `ownerUserId` 记着「这些行属于哪个账号」：聚焦切换时控制器据此清空旧账号的行，
 * 避免上一个账号的名单停在新账号的页面上。
 */

export type MobileModerationStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable'
    | 'scope-unavailable';

/** 行操作 / 加载的结果提示：本地化主文案（键）+ 可展开的原始详情。 */
export type MobileModerationNotice = {
    tone: 'success' | 'error';
    /** `moderation.*` 下的键。 */
    messageKey: string;
    /** 插值（`type` 是原始类型值，由界面本地化）。 */
    values: Record<string, string>;
    /** 后端原始错误串；成功为 null。 */
    detail: string | null;
};

type MobileModerationState = {
    status: MobileModerationStatus;
    /** 不可用原因（`scope-unavailable` 时给出）。 */
    scopeReason: MobileModerationScopeReason | null;
    /** 当前这些行所属的账号（视角账号）；没取过为空串。 */
    ownerUserId: string;
    rows: RemoteModerationRow[];
    /** 加载失败的原始错误（只进「查看详情」）。 */
    errorDetail: string | null;
    /** 远端刷新失败、正在看本地快照时的原始错误（只进「查看详情」）。 */
    staleDetail: string | null;
    refreshing: boolean;
    /** 正在执行行操作的行 key。 */
    pendingKeys: string[];
    notice: MobileModerationNotice | null;
    beginLoad: (ownerUserId: string) => void;
    setRows: (
        ownerUserId: string,
        rows: RemoteModerationRow[],
        staleDetail?: string | null
    ) => void;
    setLoadError: (ownerUserId: string, detail: string) => void;
    setHostUnavailable: () => void;
    setScopeUnavailable: (reason: MobileModerationScopeReason) => void;
    setPending: (key: string, pending: boolean) => void;
    setNotice: (notice: MobileModerationNotice | null) => void;
    reset: () => void;
};

const INITIAL_STATE = {
    status: 'idle' as MobileModerationStatus,
    scopeReason: null as MobileModerationScopeReason | null,
    ownerUserId: '',
    rows: [] as RemoteModerationRow[],
    errorDetail: null as string | null,
    staleDetail: null as string | null,
    refreshing: false,
    pendingKeys: [] as string[],
    notice: null as MobileModerationNotice | null
};

export const useMobileModerationStore = create<MobileModerationState>(
    (set) => ({
        ...INITIAL_STATE,
        beginLoad(ownerUserId) {
            set((state) => {
                const sameOwner = state.ownerUserId === ownerUserId;
                // 换账号：上一个账号的行 / 提示全部作废；同一账号刷新：行保持可看。
                const keepRows = sameOwner && state.rows.length > 0;
                return {
                    status: keepRows ? state.status : 'loading',
                    scopeReason: null,
                    ownerUserId,
                    rows: sameOwner ? state.rows : [],
                    errorDetail: null,
                    staleDetail: null,
                    refreshing: true,
                    pendingKeys: sameOwner ? state.pendingKeys : [],
                    notice: sameOwner ? state.notice : null
                };
            });
        },
        setRows(ownerUserId, rows, staleDetail = null) {
            set({
                status: 'ready',
                scopeReason: null,
                ownerUserId,
                rows,
                errorDetail: null,
                staleDetail,
                refreshing: false
            });
        },
        setLoadError(ownerUserId, detail) {
            set({
                status: 'error',
                scopeReason: null,
                ownerUserId,
                rows: [],
                errorDetail: detail,
                staleDetail: null,
                refreshing: false
            });
        },
        setHostUnavailable() {
            set({
                ...INITIAL_STATE,
                status: 'host-unavailable'
            });
        },
        setScopeUnavailable(reason) {
            set({
                ...INITIAL_STATE,
                status: 'scope-unavailable',
                scopeReason: reason
            });
        },
        setPending(key, pending) {
            set((state) => {
                if (pending) {
                    return state.pendingKeys.includes(key)
                        ? {}
                        : { pendingKeys: [...state.pendingKeys, key] };
                }
                return state.pendingKeys.includes(key)
                    ? {
                          pendingKeys: state.pendingKeys.filter(
                              (entry) => entry !== key
                          )
                      }
                    : {};
            });
        },
        setNotice(notice) {
            set({ notice });
        },
        reset() {
            set({ ...INITIAL_STATE });
        }
    })
);
