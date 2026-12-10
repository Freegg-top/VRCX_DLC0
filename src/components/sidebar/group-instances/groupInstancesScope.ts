import type { GroupInstanceRecord } from '@/domain/entities/group';
import {
    groupInstanceGroupId,
    groupInstanceLocation
} from '@/domain/instances/groupInstanceFacts';
import type { RuntimeGroupInstancesStatus } from '@/platform/tauri/bindings';
import type { GroupInstancesState } from '@/state/runtimeStore';

/**
 * 社交 tab「群组房间」的多账号范围解析（纯函数，无 store、无 IO）。
 *
 * 用户定案：无主副账号 —— 相当于电脑上开两个 VRCX 各自登录，应用聚合展示。
 * - 单账号（多账号 UI 不可见）：只读主 slot，行为与今天逐字节一致；
 * - 聚焦：只显示聚焦账号自己的实例（聚焦活跃账号 → 主 slot，否则 → 该账号的 slot）；
 * - 聚合：各**在线**账号的实例合并显示，同一实例跨账号去重（保留先见）
 *   并记下它属于哪些账号，供行 / 分组渲染账号纹章。
 *
 * 「先见」顺序 = 账号显示顺序（活跃账号优先），保证聚合列表不随投影到达
 * 顺序抖动。
 */

/** 一条带归属信息的实例。`ownerUserIds` 为空 = 不显示纹章（单账号 / 聚焦态）。 */
export type ScopedGroupInstance = {
    instance: GroupInstanceRecord;
    ownerUserIds: readonly string[];
    /** 稳定键：owner + 位置 + 序号，聚合去重后仍然唯一。 */
    key: string;
};

export type GroupInstancesViewMode = 'single' | 'focused' | 'aggregate';

export type VisibleGroupInstances = {
    mode: GroupInstancesViewMode;
    instances: ScopedGroupInstance[];
    groupOrder: string[];
    status: RuntimeGroupInstancesStatus;
    error: string;
};

export type ResolveVisibleGroupInstancesInput = {
    multiAccountUi: boolean;
    focusedUserId: string | null | undefined;
    activeUserId: string | null | undefined;
    activeEndpoint: string | null | undefined;
    /** 主 slot（活跃账号）。 */
    mainSlot: GroupInstancesState;
    /** 各账号自己的 slot（活跃账号不在其中）。 */
    slotsByOwner: Record<string, GroupInstancesState>;
    /** 账号显示顺序（聚合合并与纹章顺序）。 */
    accountOrder: readonly string[];
    /** 账号是否在线（聚合只合并在线账号）。 */
    isOwnerOnline(ownerUserId: string): boolean;
};

const EMPTY_INSTANCES: ScopedGroupInstance[] = [];
const EMPTY_GROUP_ORDER: string[] = [];

function normalizeText(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function normalizeEndpoint(value: unknown): string {
    return normalizeText(value).toLowerCase();
}

/** 主 slot 是否属于当前活跃账号（与侧栏今天的判定一致）。 */
function isMainSlotActive(input: ResolveVisibleGroupInstancesInput): boolean {
    const activeUserId = normalizeText(input.activeUserId);
    if (!activeUserId) {
        return false;
    }
    return (
        normalizeText(input.mainSlot.userId) === activeUserId &&
        normalizeEndpoint(input.mainSlot.endpoint) ===
            normalizeEndpoint(input.activeEndpoint)
    );
}

/** 去重键：位置优先；没有位置的脏行退回「群组 + 序号」，避免误合并。 */
function instanceDedupeKey(
    instance: GroupInstanceRecord,
    fallbackIndex: number
): string {
    const location = normalizeText(groupInstanceLocation(instance));
    if (location) {
        return `location:${location}`;
    }
    const groupId = normalizeText(groupInstanceGroupId(instance));
    return `row:${groupId}:${fallbackIndex}`;
}

function toScopedInstances(
    slot: GroupInstancesState,
    ownerUserId: string | null
): ScopedGroupInstance[] {
    const instances = Array.isArray(slot.instances) ? slot.instances : [];
    return instances.map((instance, index) => ({
        instance,
        ownerUserIds: ownerUserId ? [ownerUserId] : [],
        key: `${ownerUserId ?? 'active'}:${instanceDedupeKey(instance, index)}:${index}`
    }));
}

/**
 * 合并多个 slot：同一实例跨账号只保留先见的一条，并把它归属的账号累加进去。
 * `groupOrder` 取并集（先见的账号顺序优先），未知的群组排在后面由侧栏按名称兜底。
 */
function mergeSlots(
    sources: readonly {
        ownerUserId: string | null;
        slot: GroupInstancesState;
    }[]
): { instances: ScopedGroupInstance[]; groupOrder: string[] } {
    const merged = new Map<string, ScopedGroupInstance>();
    const groupOrder: string[] = [];
    const seenGroupIds = new Set<string>();
    for (const { ownerUserId, slot } of sources) {
        for (const groupId of slot.groupOrder || []) {
            const normalized = normalizeText(groupId);
            if (normalized && !seenGroupIds.has(normalized)) {
                seenGroupIds.add(normalized);
                groupOrder.push(normalized);
            }
        }
        for (const scoped of toScopedInstances(slot, ownerUserId)) {
            const dedupeKey = instanceDedupeKey(scoped.instance, 0);
            const existing = merged.get(dedupeKey);
            if (!existing) {
                merged.set(dedupeKey, scoped);
                continue;
            }
            if (ownerUserId && !existing.ownerUserIds.includes(ownerUserId)) {
                merged.set(dedupeKey, {
                    ...existing,
                    ownerUserIds: [...existing.ownerUserIds, ownerUserId]
                });
            }
        }
    }
    return { instances: Array.from(merged.values()), groupOrder };
}

function resolveStatus(
    slots: readonly GroupInstancesState[],
    instanceCount: number
): RuntimeGroupInstancesStatus {
    if (!slots.length) {
        return 'idle';
    }
    if (instanceCount > 0) {
        return 'ready';
    }
    if (slots.some((slot) => slot.status === 'running')) {
        return 'running';
    }
    if (slots.some((slot) => slot.status === 'error')) {
        return 'error';
    }
    if (slots.some((slot) => slot.status === 'ready')) {
        return 'ready';
    }
    return 'idle';
}

function resolveError(slots: readonly GroupInstancesState[]): string {
    for (const slot of slots) {
        const error = normalizeText(slot.error);
        if (error) {
            return error;
        }
    }
    return '';
}

export function resolveVisibleGroupInstances(
    input: ResolveVisibleGroupInstancesInput
): VisibleGroupInstances {
    const focusedUserId = normalizeText(input.focusedUserId);
    const activeUserId = normalizeText(input.activeUserId);
    const mainSlotActive = isMainSlotActive(input);

    // 单账号用户：只认主 slot（与今天完全一致，不看 byOwner）。
    if (!input.multiAccountUi) {
        const instances = mainSlotActive
            ? toScopedInstances(input.mainSlot, null)
            : EMPTY_INSTANCES;
        return {
            mode: 'single',
            instances,
            groupOrder: mainSlotActive
                ? [...(input.mainSlot.groupOrder || [])]
                : EMPTY_GROUP_ORDER,
            status: input.mainSlot.status,
            error: input.mainSlot.error
        };
    }

    if (focusedUserId) {
        const slot =
            focusedUserId === activeUserId && mainSlotActive
                ? input.mainSlot
                : input.slotsByOwner[focusedUserId];
        if (!slot) {
            return {
                mode: 'focused',
                instances: EMPTY_INSTANCES,
                groupOrder: EMPTY_GROUP_ORDER,
                status: 'idle',
                error: ''
            };
        }
        return {
            mode: 'focused',
            // 聚焦态只有一种归属，纹章没有信息量（与好友行一致：聚焦态不挂纹章）。
            instances: toScopedInstances(slot, null),
            groupOrder: [...(slot.groupOrder || [])],
            status: slot.status,
            error: slot.error
        };
    }

    // 聚合：活跃账号（主 slot）在前，其余在线账号按显示顺序。
    const sources: { ownerUserId: string | null; slot: GroupInstancesState }[] =
        [];
    if (mainSlotActive && activeUserId) {
        sources.push({ ownerUserId: activeUserId, slot: input.mainSlot });
    }
    const orderedOwners = [
        ...input.accountOrder,
        ...Object.keys(input.slotsByOwner).filter(
            (ownerUserId) => !input.accountOrder.includes(ownerUserId)
        )
    ];
    for (const ownerUserId of orderedOwners) {
        if (!ownerUserId || ownerUserId === activeUserId) {
            continue;
        }
        const slot = input.slotsByOwner[ownerUserId];
        if (!slot || !input.isOwnerOnline(ownerUserId)) {
            continue;
        }
        sources.push({ ownerUserId, slot });
    }

    const merged = mergeSlots(sources);
    const slots = sources.map((source) => source.slot);
    return {
        mode: 'aggregate',
        instances: merged.instances,
        groupOrder: merged.groupOrder,
        status: resolveStatus(slots, merged.instances.length),
        error: resolveError(slots)
    };
}
