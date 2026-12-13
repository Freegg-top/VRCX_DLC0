import vrchatInstanceRepository from '@/repositories/vrchatInstanceRepository';
import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import worldProfileRepository from '@/repositories/worldProfileRepository';
import { parseLocation } from '@/shared/utils/location';

import { commands } from '../bindings';
import { readMobileAccountBoundOwner } from '../components/accounts/mobileAccountBoundOwner';
import {
    isConcreteInstanceLocation,
    normalizeMobileInstanceDetail,
    resolveInstanceInviteLocation,
    resolveInstanceShortName,
    type MobileInstanceDetail
} from '../components/worlddetail/worldDetailModel';
import { useMobileInstanceDetailStore } from '../state/mobileInstanceDetailStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';

/**
 * 房间（实例）详情页控制器：命令 + 副作用，事实仍然在后端。
 *
 * 桌面没有独立的「房间弹窗」：房间信息散在
 * - 世界弹窗的房间行（`WorldDialogInstancesPanel` + `useWorldDialogInstanceData`）；
 * - 实例动作条（`useInstanceActionBarController`：自我邀请 / 刷新 / 复制）；
 * - 启动弹窗（`LaunchDialogHost` + `launchService.resolveLaunchDialogDetails`：
 *   位置 → 启动位置 / 短名补拉 / VRChat 启动链接 / 短链接）。
 * 这里把三处的机制合成一个手机页面：
 *
 * - 取数与缓存：`vrchatInstanceRepository.getInstance`（桌面同一个仓库，
 *   `entityQueryPolicies.instance` 缓存口径一致），刷新用 `force: true`；
 * - 短名：资料里没有 `shortName` / `secureName` 时补拉一次
 *   `app__vrchat_instance_short_name_get`（桌面 `resolveLaunchDialogDetails` 同口径，
 *   失败不阻断）；
 * - 世界名：资料里没有 `world.name` 时读一次本地世界摘要（桌面 `useLocationMetadata`）；
 * - 自我邀请：`app__vrchat_instance_self_invite`，身份按 `owner.actingUserId` 传
 *   （桌面自我邀请走 `app__vrchat_instance_join`，没有身份形参；移动命令面里这条
 *   带 `actingUserId`，所以这里能按聚焦账号执行），二次确认由页面负责；
 * - 迟到结果丢弃：请求序号；换房间 / 换账号时 `reset`。
 *
 * 账号范围：读命令（`instance_get` / `short_name_get` / `world_get`）没有 owner 形参，
 * 走主会话（桌面同口径）；聚合态（`locked`）不发任何命令。
 */

let detailSeq = 0;
let shortNameSeq = 0;
let worldSeq = 0;

function store() {
    return useMobileInstanceDetailStore.getState();
}

function currentOwner() {
    return readMobileAccountBoundOwner();
}

function canSendCommands(): boolean {
    if (!isMobileHostAvailable()) {
        return false;
    }
    const owner = currentOwner();
    return !owner.locked && Boolean(owner.ownerUserId);
}

async function fetchInstanceDetail(
    location: string,
    force: boolean
): Promise<MobileInstanceDetail> {
    const parsed = parseLocation(location);
    if (!parsed.worldId || !parsed.instanceId) {
        throw new Error('Instance detail requires a concrete location.');
    }
    const response = await vrchatInstanceRepository.getInstance({
        worldId: parsed.worldId,
        instanceId: parsed.instanceId,
        force
    });
    return normalizeMobileInstanceDetail({
        location,
        json: response.json
    });
}

/**
 * 补短名（桌面 `resolveLaunchDialogDetails`：既没有 `shortName` 也没有
 * `secureName` / `launchToken` 时才补拉；失败只 `console.warn`，继续用位置本身）。
 */
async function resolveShortName(
    location: string,
    detail: MobileInstanceDetail
): Promise<MobileInstanceDetail> {
    if (detail.shortName || detail.secureName) {
        return detail;
    }
    const parsed = parseLocation(location);
    if (!parsed.worldId || !parsed.instanceId) {
        return detail;
    }
    const seq = ++shortNameSeq;
    store().setShortNameStatus('loading');
    try {
        const response = await vrchatInstanceRepository.getInstanceShortName({
            worldId: parsed.worldId,
            instanceId: parsed.instanceId
        });
        if (seq !== shortNameSeq) {
            return detail;
        }
        const json =
            response.json && typeof response.json === 'object'
                ? (response.json as Record<string, unknown>)
                : {};
        store().setShortNameStatus('ready');
        return {
            ...detail,
            shortName:
                typeof json.shortName === 'string' ? json.shortName.trim() : '',
            secureName:
                typeof json.secureName === 'string'
                    ? json.secureName.trim()
                    : ''
        };
    } catch (error) {
        console.debug(
            '[mobile-instance-detail] resolve short name failed:',
            error
        );
        if (seq === shortNameSeq) {
            store().setShortNameStatus('error');
        }
        return detail;
    }
}

/**
 * 补世界名 / 缩略图（资料里没带 `world.name` 时读本地摘要表；桌面
 * `useLocationMetadata` 同口径：本地摘要优先，失败静默）。
 */
async function resolveWorldInfo(
    detail: MobileInstanceDetail
): Promise<MobileInstanceDetail> {
    if (detail.worldName || !detail.worldId) {
        return detail;
    }
    const seq = ++worldSeq;
    try {
        const world = await worldProfileRepository.getWorldProfile({
            worldId: detail.worldId
        });
        if (seq !== worldSeq) {
            return detail;
        }
        return {
            ...detail,
            worldName: world.name || detail.worldName,
            worldThumbnailUrl:
                detail.worldThumbnailUrl ||
                world.thumbnailImageUrl ||
                world.imageUrl,
            worldCapacity: detail.worldCapacity ?? world.capacity ?? null,
            capacity: detail.capacity ?? world.capacity ?? null
        };
    } catch (error) {
        console.debug(
            '[mobile-instance-detail] resolve world info failed:',
            error
        );
        return detail;
    }
}

/** 进入页面 / 换房间：整页重置后拉一次房间资料。 */
export async function loadMobileInstanceDetail(
    location: string
): Promise<void> {
    const normalized = location.trim();
    detailSeq += 1;
    shortNameSeq += 1;
    worldSeq += 1;
    store().beginLoad(normalized);

    if (!normalized) {
        // 没有位置：停在 idle，由页面给「没有提供房间位置」。
        return;
    }
    if (!isConcreteInstanceLocation(normalized)) {
        store().setStatus('invalid');
        return;
    }
    if (!isMobileHostAvailable()) {
        store().setStatus('host-unavailable');
        return;
    }
    const owner = currentOwner();
    if (owner.locked || !owner.ownerUserId) {
        // 聚合态 / 未登录：没有确定的账号，不发命令。
        return;
    }

    const seq = detailSeq;
    store().setStatus('loading');
    try {
        const detail = await fetchInstanceDetail(normalized, false);
        if (seq !== detailSeq) {
            return;
        }
        const withShortName = await resolveShortName(normalized, detail);
        if (seq !== detailSeq) {
            return;
        }
        const resolved = await resolveWorldInfo(withShortName);
        if (seq !== detailSeq) {
            return;
        }
        store().setDetail(resolved);
        store().setStatus('ready');
    } catch (error) {
        if (seq !== detailSeq) {
            return;
        }
        store().setDetail(null);
        store().setStatus('error', describeMobileCommandError(error));
    }
}

/** 手动刷新（保留当前资料，只重拉一次；失败保留已加载的资料）。 */
export async function refreshMobileInstanceDetail(): Promise<void> {
    const state = store();
    const location = state.location.trim();
    if (!location || state.refreshing || !canSendCommands()) {
        return;
    }
    if (!isConcreteInstanceLocation(location)) {
        state.setStatus('invalid');
        return;
    }
    const seq = ++detailSeq;
    state.setRefreshing(true);
    try {
        const detail = await fetchInstanceDetail(location, true);
        if (seq !== detailSeq) {
            return;
        }
        const withShortName = await resolveShortName(location, detail);
        if (seq !== detailSeq) {
            return;
        }
        const resolved = await resolveWorldInfo(withShortName);
        if (seq !== detailSeq) {
            return;
        }
        store().setDetail(resolved);
        store().setStatus('ready');
        store().setAction({
            successText: null,
            running: null,
            successKey: 'worlddetail.refreshed',
            errorKey: null,
            error: null
        });
    } catch (error) {
        if (seq !== detailSeq) {
            return;
        }
        // 刷新失败：保留已加载的房间资料，只标记错误态（页面给一行失败提示）。
        store().setStatus('error', describeMobileCommandError(error));
    } finally {
        if (seq === detailSeq) {
            store().setRefreshing(false);
        }
    }
}

/**
 * 自我邀请（`app__vrchat_instance_self_invite`）。
 *
 * 桌面动作条 / 启动弹窗里的自我邀请是「点了就发」（`selfInviteToInstance`，
 * 没有二次确认）；手机上这一条会真的给账号发通知，所以页面必须先过二次确认
 * 再调这里。成功 / 失败都写回 `action`，由页面显示（手机端没有 toast）。
 *
 * 位置与短名口径照桌面：`worldId:instanceId` 形态的位置 + 短名（没有就用位置里的）。
 */
export async function selfInviteMobileInstance(): Promise<boolean> {
    const state = store();
    const detail = state.detail;
    if (!detail || state.action.running) {
        return false;
    }
    if (!canSendCommands()) {
        return false;
    }
    const location = resolveInstanceInviteLocation(
        detail.tag || state.location
    );
    if (!isConcreteInstanceLocation(location)) {
        state.setAction({
            successText: null,
            running: null,
            successKey: null,
            errorKey: 'worlddetail.self_invite_unavailable',
            error: null
        });
        return false;
    }
    const parsed = parseLocation(location);
    const owner = currentOwner();
    state.setAction({
        successText: null,
        running: 'self-invite',
        successKey: null,
        errorKey: null,
        error: null
    });
    try {
        unwrapVrchatResponse(
            await commands.appVrchatInstanceSelfInvite({
                worldId: parsed.worldId,
                instanceId: parsed.instanceId,
                shortName: resolveInstanceShortName(detail),
                ...(owner.actingUserId
                    ? { actingUserId: owner.actingUserId }
                    : {})
            }),
            `invite/myself/to/${encodeURIComponent(parsed.worldId)}:${encodeURIComponent(parsed.instanceId)}`
        );
        store().setAction({
            successText: null,
            running: null,
            successKey: 'worlddetail.self_invite_sent',
            errorKey: null,
            error: null
        });
        return true;
    } catch (error) {
        store().setAction({
            successText: null,
            running: null,
            successKey: null,
            errorKey: 'worlddetail.self_invite_failed',
            error: describeMobileCommandError(error)
        });
        return false;
    }
}

/** 登出 / 换账号 / 换房间时清空镜像。 */
export function resetMobileInstanceDetail(): void {
    detailSeq += 1;
    shortNameSeq += 1;
    worldSeq += 1;
    store().reset();
}
