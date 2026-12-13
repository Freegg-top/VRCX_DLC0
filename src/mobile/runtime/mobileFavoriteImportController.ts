import { tauriClient } from '@/platform/tauri/client';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    commands,
    type FavoriteEntityKind,
    type FavoriteImportOperation,
    type FavoriteImportStartInput,
    type FavoriteImportStatus,
    type FavoriteImportTarget,
    type VrchatFavoriteType
} from '../bindings';
import { readMobileAccountBoundOwner } from '../components/accounts/mobileAccountBoundOwner';
import {
    useMobileFavoriteImportStore,
    type MobileFavoriteImportRow
} from '../state/mobileFavoriteImportStore';
import { useMobileFavoritesStore } from '../state/mobileFavoritesStore';
import { loadMobileFavorites } from './mobileFavoritesController';
import { isMobileHostAvailable } from './mobileHost';

/**
 * 收藏导入控制器（粘贴列表 → 解析 → 导入到 VRChat / 本地分组）。
 *
 * 桌面 `services/favoriteImportService` 的移动端重写：桌面那份绑在桌面弹窗服务 +
 * toast 上，手机端按路由页重做，流程逐条保留：
 *
 * - 解析（`hydrate`）：按类别正则从粘贴文本里抽 id → `app__favorite_import_start`
 *   → 进度事件 / 轮询 → 成功的条目落成表格行，失败的进错误区；
 * - 导入（`import`）：选 VRChat 分组（带 `favoriteType`）或本地分组 →
 *   `app__favorite_import_start` → 成功的行从表格里移除；
 * - 取消：`app__favorite_import_cancel`（在途结果按会话序号作废）；
 * - 关闭：取消在途运行 + 清空镜像；
 * - 终态结果 `app__favorite_import_dismiss`（后端不留尾巴）；
 * - 重新进入页面时 `app__favorite_import_status` 认领上一轮还在跑的运行。
 *
 * 与桌面唯一的有意差异：除事件外**多一路 1 秒轮询兜底**（WebView 里事件订阅偶发
 * 丢失时，进度不会卡死）；两路都走同一个幂等的状态处理函数。
 */

type ImportKind = FavoriteEntityKind;

interface FavoriteTypeConfig {
    label: string;
    regex: RegExp;
}

const TYPE_CONFIG: Record<ImportKind, FavoriteTypeConfig> = {
    avatar: {
        label: 'Avatar',
        regex: /avtr_[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}/g
    },
    world: {
        label: 'World',
        regex: /wrld_[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}/g
    },
    friend: {
        label: 'Friend',
        regex: /usr_[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}/g
    }
};

/** 轮询兜底间隔（ms）。 */
const POLL_INTERVAL_MS = 1000;

export function getMobileFavoriteImportTypeConfig(
    type: ImportKind
): FavoriteTypeConfig {
    return TYPE_CONFIG[type];
}

function normalizeString(value: unknown): string {
    return typeof value === 'string'
        ? value.trim()
        : String(value ?? '').trim();
}

function normalizeFavoriteType(
    type: unknown,
    fallback: ImportKind
): VrchatFavoriteType {
    return type === 'avatar' ||
        type === 'world' ||
        type === 'vrcPlusWorld' ||
        type === 'friend'
        ? type
        : fallback;
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/** 从粘贴文本里抽 id（去重；桌面 `extractIds`）。 */
export function extractMobileFavoriteImportIds(
    type: ImportKind,
    input: unknown
): string[] {
    return Array.from(
        new Set(normalizeString(input).match(TYPE_CONFIG[type].regex) || [])
    );
}

function isBackendActive(status: FavoriteImportStatus): boolean {
    return status.status === 'running' || status.status === 'cancelling';
}

interface FavoriteImportWatcher {
    runId: string;
    sessionId: number;
    type: ImportKind;
    appliedItems: number;
    resolve: (status: FavoriteImportStatus) => void;
}

let watcher: FavoriteImportWatcher | null = null;
let pendingStatus: FavoriteImportStatus | null = null;
let statusEventRevision = 0;
let subscription: {
    disposed: boolean;
    unsubscribe: (() => void) | null;
} | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;

function stopPolling(): void {
    if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
}

function buildError(type: ImportKind, id: string, error: unknown): string {
    const message = error instanceof Error ? error.message : String(error);
    const subject = id
        ? `${TYPE_CONFIG[type].label}Id: ${id}`
        : TYPE_CONFIG[type].label;
    return `${subject}\n${message}\n\n`;
}

function dismissFavoriteImportStatus(status: FavoriteImportStatus): void {
    if (!status.runId || isBackendActive(status)) {
        return;
    }
    void commands.appFavoriteImportDismiss(status.runId).catch((error) => {
        console.debug('[mobile-favorite-import] dismiss failed:', error);
    });
}

function requestFavoriteImportCancel(): void {
    void commands
        .appFavoriteImportCancel()
        .then(dismissFavoriteImportStatus)
        .catch((error: unknown) => {
            console.debug('[mobile-favorite-import] cancel failed:', error);
        });
}

/** 最近一次看到的后端状态（取消 / 关闭时用来给在途的等待者一个终态）。 */
let lastStatus: FavoriteImportStatus | null = null;

/**
 * 取消 / 关闭时把在途的等待者立刻落成终态。
 *
 * 桌面靠后端的取消状态事件让 watcher resolve；手机端多一层兜底：事件不来也不能让
 * `processMobileFavoriteImportList` / `importMobileFavoriteImportRows` 永远挂着。
 */
function settleActiveWatcherAsCancelled(): void {
    const active = watcher;
    watcher = null;
    stopPolling();
    if (!active) {
        return;
    }
    const base = lastStatus;
    active.resolve(
        base
            ? { ...base, status: 'cancelled', cancelRequested: true }
            : {
                  runId: active.runId,
                  status: 'cancelled',
                  operation: 'hydrate',
                  kind: active.type,
                  authScopeGeneration: 0,
                  actingUserId: null,
                  total: 0,
                  processed: 0,
                  succeeded: 0,
                  failed: 0,
                  cancelRequested: true,
                  items: [],
                  startedAt: null,
                  finishedAt: null,
                  lastError: null
              }
    );
}

function isActiveSession(sessionId: number, type: ImportKind): boolean {
    const state = useMobileFavoriteImportStore.getState();
    return state.open && state.type === type && state.sessionId === sessionId;
}

function setProgress(
    operation: FavoriteImportOperation,
    processed: number,
    total: number
): void {
    const state = useMobileFavoriteImportStore.getState();
    if (operation === 'hydrate') {
        state.setProgress(processed, total);
    } else {
        state.setImportProgress(processed, total);
    }
}

function applyFavoriteImportItems(
    type: ImportKind,
    operation: FavoriteImportOperation,
    items: FavoriteImportStatus['items'],
    fromIndex: number
): number {
    if (items.length <= fromIndex) {
        return fromIndex;
    }
    const store = useMobileFavoriteImportStore.getState();
    for (let index = fromIndex; index < items.length; index += 1) {
        const item = items[index];
        if (item.state === 'failed') {
            store.appendError(buildError(type, item.id, item.message));
            continue;
        }
        if (operation === 'hydrate') {
            store.addRow({
                ...(isRecordValue(item.entity) ? item.entity : {}),
                id: item.id
            });
        } else {
            store.removeRow(item.id);
        }
    }
    return items.length;
}

/** 后端状态事件 / 轮询结果的统一处理（桌面 `handleFavoriteImportStatusEvent`）。 */
export function handleMobileFavoriteImportStatus(
    status: FavoriteImportStatus
): void {
    statusEventRevision += 1;
    lastStatus = status;
    const active = watcher;
    if (!active || status.runId !== active.runId) {
        pendingStatus = status.runId && isBackendActive(status) ? status : null;
        if (status.runId && !isBackendActive(status)) {
            dismissFavoriteImportStatus(status);
        }
        return;
    }
    if (!isActiveSession(active.sessionId, active.type)) {
        watcher = null;
        stopPolling();
        void commands
            .appFavoriteImportCancel()
            .then((cancelledStatus) => {
                dismissFavoriteImportStatus(cancelledStatus);
                active.resolve(cancelledStatus);
            })
            .catch(() => active.resolve(status));
        return;
    }
    setProgress(status.operation, status.processed, status.total);
    active.appliedItems = applyFavoriteImportItems(
        active.type,
        status.operation,
        status.items,
        active.appliedItems
    );
    if (!isBackendActive(status)) {
        watcher = null;
        stopPolling();
        dismissFavoriteImportStatus(status);
        active.resolve(status);
    }
}

async function ensureSubscription(): Promise<void> {
    if (subscription || !isMobileHostAvailable()) {
        return;
    }
    const entry: { disposed: boolean; unsubscribe: (() => void) | null } = {
        disposed: false,
        unsubscribe: null
    };
    subscription = entry;
    try {
        const unsubscribe =
            await tauriClient.events.subscribe<FavoriteImportStatus>(
                'favoriteImportStatus',
                (payload) => {
                    if (payload) {
                        handleMobileFavoriteImportStatus(payload);
                    }
                }
            );
        if (entry.disposed) {
            // 订阅还没回来页面就关了：立刻退订，不留尾巴。
            try {
                unsubscribe();
            } catch (error) {
                console.debug(
                    '[mobile-favorite-import] stale unsubscribe failed:',
                    error
                );
            }
            return;
        }
        entry.unsubscribe = unsubscribe;
    } catch (error) {
        console.debug(
            '[mobile-favorite-import] event subscribe failed:',
            error
        );
        if (subscription === entry) {
            subscription = null;
        }
    }
}

function releaseSubscription(): void {
    const entry = subscription;
    subscription = null;
    if (!entry) {
        return;
    }
    entry.disposed = true;
    if (entry.unsubscribe) {
        try {
            entry.unsubscribe();
        } catch (error) {
            console.debug(
                '[mobile-favorite-import] unsubscribe failed:',
                error
            );
        }
        entry.unsubscribe = null;
    }
}

function startPolling(): void {
    if (pollTimer !== null || !isMobileHostAvailable()) {
        return;
    }
    pollTimer = setInterval(() => {
        const active = watcher;
        if (!active) {
            stopPolling();
            return;
        }
        void commands
            .appFavoriteImportStatus()
            .then((status) => {
                if (status.runId === active.runId) {
                    handleMobileFavoriteImportStatus(status);
                }
            })
            .catch(() => undefined);
    }, POLL_INTERVAL_MS);
}

function waitForFavoriteImport(
    initialStatus: FavoriteImportStatus,
    sessionId: number,
    type: ImportKind
): Promise<FavoriteImportStatus> {
    return new Promise<FavoriteImportStatus>((resolve) => {
        pendingStatus = null;
        watcher = {
            runId: initialStatus.runId,
            sessionId,
            type,
            appliedItems: 0,
            resolve
        };
        startPolling();
        handleMobileFavoriteImportStatus(initialStatus);
    });
}

async function completeFavoriteImport(
    status: FavoriteImportStatus,
    sessionId: number,
    type: ImportKind
): Promise<void> {
    if (
        status.operation !== 'import' ||
        status.succeeded === 0 ||
        !isActiveSession(sessionId, type)
    ) {
        return;
    }
    // 写完对账：按同一个账号重拉收藏基线（桌面 `refreshFavoritesSnapshot`）。
    await loadMobileFavorites({ kind: type });
}

async function finishResumedFavoriteImport(
    status: FavoriteImportStatus,
    sessionId: number,
    type: ImportKind
): Promise<void> {
    if (!isActiveSession(sessionId, type)) {
        return;
    }
    const store = useMobileFavoriteImportStore.getState();
    if (status.status === 'error' && status.lastError) {
        store.appendError(buildError(type, '', status.lastError));
    }
    store.setLoading(false);
    setProgress(status.operation, 0, 0);
    await completeFavoriteImport(status, sessionId, type);
}

function attachPendingFavoriteImportStatus(): void {
    const status = pendingStatus;
    if (!status?.runId) {
        return;
    }
    if (!isBackendActive(status)) {
        pendingStatus = null;
        dismissFavoriteImportStatus(status);
        return;
    }
    const state = useMobileFavoriteImportStore.getState();
    if (!state.open || state.type !== status.kind) {
        return;
    }
    const authScopeGeneration =
        useRuntimeStore.getState().authenticatedSession.session
            ?.authScopeGeneration;
    if (
        typeof authScopeGeneration === 'number' &&
        authScopeGeneration !== status.authScopeGeneration
    ) {
        // 会话身份已经换过：这一轮不属于当前账号，直接取消。
        pendingStatus = null;
        requestFavoriteImportCancel();
        return;
    }
    pendingStatus = null;
    state.setLoading(true);
    watcher = {
        runId: status.runId,
        sessionId: state.sessionId,
        type: status.kind,
        appliedItems: 0,
        resolve: (terminalStatus) => {
            void finishResumedFavoriteImport(
                terminalStatus,
                state.sessionId,
                status.kind
            );
        }
    };
    startPolling();
    handleMobileFavoriteImportStatus(status);
}

/** 进入页面时认领上一轮还在跑的运行（桌面 `hydrateFavoriteImportRuntimeStatus`）。 */
export async function hydrateMobileFavoriteImportStatus(): Promise<void> {
    if (!isMobileHostAvailable()) {
        return;
    }
    const eventRevision = statusEventRevision;
    try {
        const status = await commands.appFavoriteImportStatus();
        if (statusEventRevision === eventRevision) {
            pendingStatus =
                status.runId && isBackendActive(status) ? status : null;
            if (status.runId && !isBackendActive(status)) {
                dismissFavoriteImportStatus(status);
            }
        }
        attachPendingFavoriteImportStatus();
    } catch (error) {
        console.debug('[mobile-favorite-import] status probe failed:', error);
    }
}

async function runFavoriteImport({
    type,
    operation,
    ids,
    target,
    sessionId
}: {
    type: ImportKind;
    operation: FavoriteImportOperation;
    ids: string[];
    target: FavoriteImportTarget | null;
    sessionId: number;
}): Promise<FavoriteImportStatus> {
    const store = useMobileFavoriteImportStore.getState();
    store.setLoading(true);
    setProgress(operation, 0, ids.length);
    try {
        const owner = readMobileAccountBoundOwner();
        const input: FavoriteImportStartInput = {
            kind: type,
            operation,
            ids,
            target
        };
        const initialStatus = await commands.appFavoriteImportStart(
            input,
            owner.actingUserId
        );
        const status = await waitForFavoriteImport(
            initialStatus,
            sessionId,
            type
        );
        if (
            isActiveSession(sessionId, type) &&
            status.status === 'error' &&
            status.lastError
        ) {
            useMobileFavoriteImportStore
                .getState()
                .appendError(buildError(type, '', status.lastError));
        }
        return status;
    } finally {
        if (isActiveSession(sessionId, type)) {
            const current = useMobileFavoriteImportStore.getState();
            current.setLoading(false);
            setProgress(operation, 0, 0);
        }
    }
}

function appendFavoriteImportError(
    type: ImportKind,
    sessionId: number,
    error: unknown
): void {
    if (isActiveSession(sessionId, type)) {
        useMobileFavoriteImportStore
            .getState()
            .appendError(buildError(type, '', error));
    }
}

/** 打开导入会话（页面挂载时调）。 */
export function openMobileFavoriteImport(type: ImportKind, input = ''): void {
    const normalizedInput = normalizeString(input);
    useMobileFavoriteImportStore.getState().openSession(type, normalizedInput);
    void ensureSubscription();
    attachPendingFavoriteImportStatus();
    if (normalizedInput) {
        void processMobileFavoriteImportList();
    }
}

/** 处理粘贴的列表：解析 id → 水合详情 → 落成表格行。 */
export async function processMobileFavoriteImportList(): Promise<void> {
    if (!isMobileHostAvailable()) {
        return;
    }
    const store = useMobileFavoriteImportStore.getState();
    const type = store.type;
    const existingIds = new Set(store.rows.map((row) => row.id));
    const ids = extractMobileFavoriteImportIds(type, store.input).filter(
        (id) => !existingIds.has(id)
    );
    const sessionId = store.sessionId;
    store.setErrors('');
    if (!ids.length) {
        store.setProgress(0, 0);
        return;
    }
    try {
        await runFavoriteImport({
            type,
            operation: 'hydrate',
            ids,
            target: null,
            sessionId
        });
    } catch (error) {
        appendFavoriteImportError(type, sessionId, error);
    }
}

function resolveImportTarget(type: ImportKind): FavoriteImportTarget | null {
    const state = useMobileFavoriteImportStore.getState();
    const favorites = useMobileFavoritesStore.getState();
    const snapshot = favorites.snapshot;
    if (state.remoteGroupName) {
        const groups =
            type === 'avatar'
                ? snapshot?.favoriteAvatarGroups
                : type === 'world'
                  ? snapshot?.favoriteWorldGroups
                  : snapshot?.favoriteFriendGroups;
        const remoteGroup =
            (groups || []).find(
                (group) => group.name === state.remoteGroupName
            ) || null;
        if (!remoteGroup) {
            return null;
        }
        return {
            location: 'remote',
            group: remoteGroup.name,
            favoriteType: normalizeFavoriteType(remoteGroup.type, type)
        };
    }
    if (state.localGroupId) {
        return {
            location: 'local',
            group: state.localGroupId,
            favoriteType: null
        };
    }
    return null;
}

/** 把表格里的行导入到选中的分组。 */
export async function importMobileFavoriteImportRows(): Promise<void> {
    if (!isMobileHostAvailable()) {
        return;
    }
    const state = useMobileFavoriteImportStore.getState();
    const type = state.type;
    if (state.rows.length === 0) {
        return;
    }
    const target = resolveImportTarget(type);
    if (!target) {
        return;
    }
    const sessionId = state.sessionId;
    let status: FavoriteImportStatus;
    try {
        status = await runFavoriteImport({
            type,
            operation: 'import',
            ids: state.rows.map((row) => row.id),
            target,
            sessionId
        });
    } catch (error) {
        appendFavoriteImportError(type, sessionId, error);
        return;
    }
    await completeFavoriteImport(status, sessionId, type);
}

/** 取消在途运行（桌面 `cancelFavoriteImport`）。 */
export function cancelMobileFavoriteImport(): void {
    useMobileFavoriteImportStore.getState().cancelActiveWork();
    settleActiveWatcherAsCancelled();
    requestFavoriteImportCancel();
}

/** 关闭导入会话（页面卸载时调）：取消在途运行 + 清空镜像。 */
export function closeMobileFavoriteImport(): void {
    pendingStatus = null;
    settleActiveWatcherAsCancelled();
    useMobileFavoriteImportStore.getState().closeSession();
    releaseSubscription();
    requestFavoriteImportCancel();
}

export function clearMobileFavoriteImportRows(): void {
    useMobileFavoriteImportStore.getState().clearRows();
}

export function removeMobileFavoriteImportRow(id: string): void {
    useMobileFavoriteImportStore.getState().removeRow(id);
}

export function setMobileFavoriteImportInput(input: string): void {
    useMobileFavoriteImportStore.getState().setInput(input);
}

export function setMobileFavoriteImportRemoteGroup(name: string): void {
    useMobileFavoriteImportStore.getState().setRemoteGroupName(name);
}

export function setMobileFavoriteImportLocalGroup(id: string): void {
    useMobileFavoriteImportStore.getState().setLocalGroupId(id);
}

export function clearMobileFavoriteImportErrors(): void {
    useMobileFavoriteImportStore.getState().setErrors('');
}

/** 测试 / 登出时清空镜像并停掉订阅。 */
export function resetMobileFavoriteImport(): void {
    pendingStatus = null;
    lastStatus = null;
    settleActiveWatcherAsCancelled();
    releaseSubscription();
    useMobileFavoriteImportStore.getState().reset();
}

/** 表格行的展示字段（桌面 `getRowName` / `getRowDetail` / `getRowImage`）。 */
export function describeMobileFavoriteImportRow(
    type: ImportKind,
    row: MobileFavoriteImportRow
): { name: string; detail: string; imageUrl: string } {
    const text = (key: string) =>
        typeof row[key] === 'string'
            ? (row[key] as string)
            : String(row[key] ?? '');
    const name =
        type === 'friend'
            ? text('displayName') || text('username') || row.id
            : text('name') || row.id;
    const detail =
        type === 'friend'
            ? text('statusDescription') || text('status') || text('username')
            : text('authorName') || text('authorId');
    const imageUrl =
        text('thumbnailImageUrl') || text('imageUrl') || text('iconUrl');
    return { name, detail, imageUrl };
}

/** 导入页的分组选项（远端带容量 / 本地按 id）。 */
export function buildMobileFavoriteImportGroupOptions(
    type: ImportKind,
    location: 'remote' | 'local'
): Array<{ key: string; value: string; label: string; disabled: boolean }> {
    const favorites = useMobileFavoritesStore.getState();
    const snapshot = favorites.snapshot;
    if (location === 'remote') {
        const groups =
            type === 'avatar'
                ? snapshot?.favoriteAvatarGroups
                : type === 'world'
                  ? snapshot?.favoriteWorldGroups
                  : snapshot?.favoriteFriendGroups;
        return (groups || []).map((group) => ({
            key: `${group.type}:${group.name}`,
            value: group.name,
            label: `${group.displayName || group.name} (${group.count}/${group.capacity})`,
            disabled: Number(group.count) >= Number(group.capacity)
        }));
    }
    const localGroups =
        type === 'world'
            ? favorites.localWorldGroups
            : type === 'avatar'
              ? snapshot?.localAvatarFavoriteGroups
              : snapshot?.localFriendFavoriteGroups;
    return (localGroups || []).map((group) => ({
        key: String(group.id),
        value: String(group.id),
        label: group.name,
        disabled: false
    }));
}

/** 粘贴文本里还没处理过的 id 数量（桌面 `detectedCount`）。 */
export function countDetectedMobileFavoriteImportIds(
    type: ImportKind,
    input: string,
    rows: readonly MobileFavoriteImportRow[]
): number {
    const matches = input.match(TYPE_CONFIG[type].regex) ?? [];
    const detected = new Set(matches);
    for (const row of rows) {
        detected.delete(row.id);
    }
    return detected.size;
}

export function normalizeMobileFavoriteImportKind(
    value: string | null | undefined
): ImportKind | null {
    return value === 'world' || value === 'avatar' || value === 'friend'
        ? value
        : null;
}
