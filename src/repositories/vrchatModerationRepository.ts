import {
    commands,
    type LocalModerationOutput
} from '@/platform/tauri/bindings';
import { callWithOptionalOwnerScope } from '@/shared/accounts/ownerDataScope';
import { getOwnerDataScope } from '@/state/ownerDataScope';

interface LocalModerationQueryInput {
    ownerUserId?: string;
    userId?: string;
}

function normalizeUserId(value?: string): string {
    return value?.trim() ?? '';
}

async function getAllLocalModerations(ownerUserId: string) {
    const normalizedOwnerUserId = normalizeUserId(ownerUserId);
    if (!normalizedOwnerUserId) {
        return [];
    }

    // 多账号（第二波）：范围作为末位可选参数追加 —— 聚焦 = 该账号的屏蔽名单、
    // 聚合 = 各账号合并；单账号 / 总开关关时不追加（零回归）。
    const rows = await callWithOptionalOwnerScope(
        commands.appLocalModerationList,
        getOwnerDataScope(),
        normalizedOwnerUserId
    );
    return rows.map((row) => ({
        userId: row.userId,
        updatedAt: row.updatedAt,
        displayName: row.displayName,
        block: row.block,
        mute: row.mute
    }));
}

async function getLocalModerationRow(
    ownerUserId: string,
    userId: string
): Promise<LocalModerationOutput | null> {
    const normalizedOwnerUserId = normalizeUserId(ownerUserId);
    const normalizedUserId = normalizeUserId(userId);
    if (!normalizedOwnerUserId || !normalizedUserId) {
        return null;
    }

    // 聚焦态：单行查询查聚焦账号自己的分表；聚合态 / 单账号 / 总开关关
    // 仍用调用方给的 owner（零回归）。
    const scope = getOwnerDataScope();
    const effectiveOwnerUserId =
        scope?.length === 1 ? scope[0] : normalizedOwnerUserId;
    if (!effectiveOwnerUserId) {
        return null;
    }

    const row = await commands.appLocalModerationGet(
        effectiveOwnerUserId,
        normalizedUserId
    );
    if (!row) {
        return null;
    }
    return row;
}

async function getLocalModeration({
    ownerUserId = '',
    userId
}: LocalModerationQueryInput = {}) {
    const normalizedUserId = normalizeUserId(userId);
    if (!normalizedUserId) {
        return {
            userId: '',
            block: false,
            mute: false
        };
    }

    const row = await getLocalModerationRow(ownerUserId, normalizedUserId);
    return {
        userId: normalizedUserId,
        block: row?.block ?? false,
        mute: row?.mute ?? false
    };
}

const vrchatModerationRepository = Object.freeze({
    getAllLocalModerations,
    getLocalModeration
});

export default vrchatModerationRepository;
