import vrchatInstanceRepository from '@/repositories/vrchatInstanceRepository';
import worldProfileRepository from '@/repositories/worldProfileRepository';

import { commands } from '../bindings';
import { readMobileAccountBoundOwner } from '../components/accounts/mobileAccountBoundOwner';
import {
    isWorldNotFoundError,
    type MobileInstanceDetailTarget
} from '../components/worlddetail/worldDetailModel';
import {
    MOBILE_WORLD_INSTANCE_PAGE_STEP,
    useMobileWorldDetailStore,
    type MobileWorldInstanceSource
} from '../state/mobileWorldDetailStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';

/**
 * 世界详情页控制器：命令 + 副作用，事实仍然在后端。
 *
 * 桌面世界弹窗（`WorldDialogContentWorkflow` + `useWorldDialogData` +
 * `useWorldActions` + `useWorldDialogInstanceData`）的机制逐条对应：
 *
 * - 取数：`worldProfileRepository.getWorldProfile({ dialog: true })`
 *   （= `app__world_get({ full: true })`，绕过本地摘要缓存直接打远端）；
 *   刷新：`force: true`（桌面 `refreshWorldProfile`），失败保留已加载的世界；
 * - 失败：桌面 `worldLoadErrorDescription` 会识别 `World <id> not found.`，
 *   这里落成 `notFound` 标记，页面据此给「找不到世界」；
 * - 该世界的房间列表：世界资料里的 `slimInstances` / `instances`
 *   （桌面 `resolveInstanceRows`），逐个用 `app__vrchat_instance_get` 补详情
 *   （桌面 `useWorldDialogInstanceData`：已补过的不重发、失败静默跳过）；
 * - 「活跃房间」来源：`app__vrchat_instances_active_get(actingUserId)`
 *   （按账号身份；页面按 worldId 过滤）；
 * - 本地备注：`app__memo_get_world` / `app__memo_save_world`（桌面 `memoPersistenceRepository`）;
 * - 迟到结果丢弃：各资源一份请求序号；登出 / 换账号 / 换世界时 `reset`。
 *
 * 账号范围：`app__world_get` / `app__vrchat_instance_get` / `app__memo_*_world`
 * 都没有 owner / acting 形参（桌面同口径，走主会话）；`app__vrchat_instances_active_get`
 * 按 `owner.actingUserId` 传身份。聚合态（`locked`）不发任何命令。
 */

/** 各请求的序号：换了世界 / 视角后，在途的旧响应直接丢弃。 */
let profileSeq = 0;
let memoSeq = 0;
let activeSeq = 0;
let detailsSeq = 0;

/** 正在补详情的 location：同一批不重复发（桌面 `sameSource` 的等价物）。 */
const detailsInFlight = new Set<string>();

function store() {
    return useMobileWorldDetailStore.getState();
}

function currentOwner() {
    return readMobileAccountBoundOwner();
}

/** 当前世界是否允许发命令（宿主可用 + 有确定的取数账号）。 */
function canSendCommands(): boolean {
    if (!isMobileHostAvailable()) {
        return false;
    }
    const owner = currentOwner();
    return !owner.locked && Boolean(owner.ownerUserId);
}

/* ------------------------------------------------------------------ */
/* 世界资料                                                             */
/* ------------------------------------------------------------------ */

async function fetchWorldProfile(
    worldId: string,
    force: boolean,
    seq: number
): Promise<boolean> {
    const world = await worldProfileRepository.getWorldProfile({
        worldId,
        force,
        dialog: !force
    });
    if (seq !== profileSeq) {
        // 换世界 / 换视角后迟到的结果：什么都不写。
        return false;
    }
    const next = store();
    next.setWorld(world);
    next.setDetail('');
    next.setNotFound(false);
    next.setStatus('ready');
    // 源数据变了（桌面 `sourceRevision`）：上一轮的详情补全作废，重新按渲染窗口补。
    next.clearInstanceDetails();
    detailsSeq += 1;
    detailsInFlight.clear();
    return true;
}

/**
 * 进入页面 / 换世界：整页重置后拉一次世界资料，并顺带读备注。
 *
 * 桌面同一入口还会拉「上次游玩 / 游玩次数 / 好友到访 / 缓存 / 文件分析」，
 * 这些依赖本机游戏日志与桌面文件能力，手机端这一波不做（报告里列明）。
 */
export async function loadMobileWorldDetail(worldId: string): Promise<void> {
    const normalized = worldId.trim();
    profileSeq += 1;
    memoSeq += 1;
    activeSeq += 1;
    detailsSeq += 1;
    detailsInFlight.clear();
    store().beginLoad(normalized);

    if (!normalized) {
        // 没有世界 id：桌面给「没有提供世界 ID」，这里停在 idle，由页面给提示。
        return;
    }
    if (!isMobileHostAvailable()) {
        store().setStatus('host-unavailable');
        return;
    }
    const owner = currentOwner();
    if (owner.locked || !owner.ownerUserId) {
        // 聚合态 / 未登录：没有确定的取数账号，不发命令（绝不回退到当前会话账号）。
        return;
    }

    const seq = profileSeq;
    store().setStatus('loading');
    try {
        const applied = await fetchWorldProfile(normalized, false, seq);
        if (!applied) {
            return;
        }
    } catch (error) {
        if (seq !== profileSeq) {
            return;
        }
        const next = store();
        next.setWorld(null);
        next.setNotFound(isWorldNotFoundError(error, normalized));
        next.setStatus('error', describeMobileCommandError(error));
        return;
    }
    void loadMobileWorldMemo(normalized);
}

/**
 * 手动刷新（保留当前世界资料，只重拉一次）。
 *
 * 不把整页切到加载态（手机上整页闪一下比多等一会儿更糟）；失败时保留已加载的
 * 世界，页面上方给一行失败提示。
 */
export async function refreshMobileWorldDetail(): Promise<void> {
    const state = store();
    const worldId = state.worldId.trim();
    if (!worldId || state.refreshing) {
        return;
    }
    if (!isMobileHostAvailable()) {
        state.setStatus('host-unavailable');
        return;
    }
    if (!canSendCommands()) {
        return;
    }
    const seq = ++profileSeq;
    state.setRefreshing(true);
    try {
        const applied = await fetchWorldProfile(worldId, true, seq);
        if (!applied) {
            return;
        }
        state.setAction({
            successText: null,
            running: null,
            successKey: 'worlddetail.refreshed',
            errorKey: null,
            error: null
        });
        void loadMobileWorldMemo(worldId);
    } catch (error) {
        if (seq !== profileSeq) {
            return;
        }
        // 刷新失败：**保留已加载的世界**，只标记错误态（页面据此给一行失败提示）。
        state.setStatus('error', describeMobileCommandError(error));
    } finally {
        if (seq === profileSeq) {
            store().setRefreshing(false);
        }
    }
}

/* ------------------------------------------------------------------ */
/* 本地备注                                                             */
/* ------------------------------------------------------------------ */

/** 读取本地备注（按 worldId 存，不分账号；桌面 `memoPersistenceRepository`）。 */
export async function loadMobileWorldMemo(worldId: string): Promise<void> {
    const normalized = worldId.trim();
    if (!normalized || !canSendCommands()) {
        return;
    }
    const seq = ++memoSeq;
    store().setMemoState({ status: 'loading', error: null, memo: '' });
    try {
        const entry = await commands.appMemoGetWorld(normalized);
        if (seq !== memoSeq) {
            return;
        }
        store().setMemoState({
            status: 'ready',
            error: null,
            memo: String(entry?.memo ?? '')
        });
    } catch (error) {
        if (seq !== memoSeq) {
            return;
        }
        // 备注读失败不影响世界资料：备注区显示为空（桌面同口径，静默降级）。
        store().setMemoState({
            status: 'error',
            error: describeMobileCommandError(error),
            memo: ''
        });
    }
}

/** 保存本地备注（空串 = 清空；桌面 `saveWorldMemo` 同口径）。 */
export async function saveMobileWorldMemo(memo: string): Promise<boolean> {
    const state = store();
    const worldId = state.worldId.trim();
    if (!worldId) {
        return false;
    }
    if (!canSendCommands()) {
        return false;
    }
    const nextMemo = String(memo ?? '');
    const seq = ++memoSeq;
    state.setAction({
        successText: null,
        running: 'memo',
        successKey: null,
        errorKey: null,
        error: null
    });
    try {
        const entry = await commands.appMemoSaveWorld(worldId, nextMemo);
        if (seq !== memoSeq) {
            return false;
        }
        const saved = String(entry?.memo ?? '');
        store().setMemoState({ status: 'ready', error: null, memo: saved });
        store().setAction({
            successText: null,
            running: null,
            successKey: saved
                ? 'worlddetail.memo_saved'
                : 'worlddetail.memo_cleared',
            errorKey: null,
            error: null
        });
        return true;
    } catch (error) {
        if (seq !== memoSeq) {
            return false;
        }
        // 失败时备注保持原样（不谎报成功）。
        store().setAction({
            successText: null,
            running: null,
            successKey: null,
            errorKey: 'worlddetail.memo_save_failed',
            error: describeMobileCommandError(error)
        });
        return false;
    }
}

/* ------------------------------------------------------------------ */
/* 该世界的房间                                                         */
/* ------------------------------------------------------------------ */

/** 切换房间列表来源（「世界内房间」/「活跃房间」）。 */
export function setMobileWorldInstanceSource(
    source: MobileWorldInstanceSource
): void {
    const state = store();
    if (state.instanceSource === source) {
        return;
    }
    state.setInstanceSource(source);
    state.setInstancesVisibleCount(MOBILE_WORLD_INSTANCE_PAGE_STEP);
    if (source === 'active' && state.instancesStatus === 'idle') {
        void loadMobileActiveInstances();
    }
}

/**
 * 该世界的活跃房间：`app__vrchat_instances_active_get`。
 *
 * 身份按 `owner.actingUserId` 传（聚焦非活跃账号时以该账号的隔离客户端请求；
 * 缺省 / 聚焦活跃账号自己 = 主会话，与桌面 `resolveActingUserId() ?? null` 同口径）。
 * 页面按 worldId 过滤（这一页只看当前世界）。
 */
export async function loadMobileActiveInstances(): Promise<void> {
    const state = store();
    if (!isMobileHostAvailable()) {
        state.setInstances({ status: 'host-unavailable', error: null });
        return;
    }
    const owner = currentOwner();
    if (owner.locked || !owner.ownerUserId) {
        state.setInstances({ status: 'idle', error: null, activeRows: [] });
        return;
    }
    const seq = ++activeSeq;
    state.setInstances({ status: 'loading', error: null });
    try {
        const rows = await commands.appVrchatInstancesActiveGet(
            owner.actingUserId
        );
        if (seq !== activeSeq) {
            return;
        }
        store().setInstances({
            status: 'ready',
            error: null,
            activeRows: Array.isArray(rows) ? rows : []
        });
    } catch (error) {
        if (seq !== activeSeq) {
            return;
        }
        // 失败保留已加载的行（页面给一行失败提示）。
        store().setInstances({
            status: 'error',
            error: describeMobileCommandError(error)
        });
    }
}

/**
 * 补一批房间详情（`app__vrchat_instance_get`，桌面 `useWorldDialogInstanceData` 同口径）。
 *
 * - 只给**渲染窗口里**的房间发请求（手机端按分页窗口补，桌面是一次性补全部；
 *   差异写在报告里），已补过 / 在途的不重复发；
 * - 单个失败静默跳过（桌面 `.catch(() => null)`），不把列表打成错误态；
 * - 换世界 / 换账号后迟到的结果直接丢弃。
 */
export function requestMobileWorldInstanceDetails(
    targets: readonly MobileInstanceDetailTarget[]
): void {
    if (!targets.length || !canSendCommands()) {
        return;
    }
    const cached = store().instanceDetailsByLocation;
    const pending = targets.filter(
        (target) =>
            !cached[target.location] && !detailsInFlight.has(target.location)
    );
    if (!pending.length) {
        return;
    }
    for (const target of pending) {
        detailsInFlight.add(target.location);
    }
    const seq = detailsSeq;
    void Promise.all(
        pending.map(async (target) => {
            try {
                const response = await vrchatInstanceRepository.getInstance({
                    worldId: target.worldId,
                    instanceId: target.instanceId
                });
                return { location: target.location, json: response.json };
            } catch (error) {
                console.debug(
                    '[mobile-world-detail] instance detail failed:',
                    error
                );
                return null;
            } finally {
                detailsInFlight.delete(target.location);
            }
        })
    ).then((entries) => {
        if (seq !== detailsSeq) {
            return;
        }
        const details: Record<string, unknown> = {};
        for (const entry of entries) {
            if (!entry || !entry.json || typeof entry.json !== 'object') {
                continue;
            }
            details[entry.location] = entry.json;
        }
        store().mergeInstanceDetails(details);
    });
}

/** 「加载更多」：多渲染一页房间。 */
export function showMoreMobileWorldInstances(): void {
    const state = store();
    state.setInstancesVisibleCount(
        state.instancesVisibleCount + MOBILE_WORLD_INSTANCE_PAGE_STEP
    );
}

/** 登出 / 换账号 / 换世界时清空镜像。 */
export function resetMobileWorldDetail(): void {
    profileSeq += 1;
    memoSeq += 1;
    activeSeq += 1;
    detailsSeq += 1;
    detailsInFlight.clear();
    store().reset();
}
