import { useRuntimeStore } from '@/state/runtimeStore';

import { commands, type RemoteModerationRow } from '../bindings';
import {
    normalizeScopeUserId,
    resolveMobileAccountScopeMode
} from '../components/accounts/mobileAccountScopeModel';
import {
    buildLocalModerationRows,
    canRemoveModerationRow,
    getMobileModerationRowKey,
    isLiftableModerationType,
    moderationTargetLabel,
    resolveMobileModerationScope,
    sortModerationRowsDesc,
    type MobileModerationScope
} from '../components/moderation/moderationModel';
import { useMobileAccountScopeStore } from '../state/mobileAccountScopeStore';
import { useMobileModerationStore } from '../state/mobileModerationStore';
import {
    currentMobileUserId,
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';

/**
 * 拉黑与举报页控制器（命令、归一化、错误压成一行文案）。
 *
 * 口径与桌面 `useModerationRows` / `useModerationRowActions` 同源：
 *
 * - 主数据源 = `app__moderation_sync_refresh` 的远端 `playerModerations` 行
 *   （八种类型全保留）；聚焦非活跃账号时带 `actingUserId`，远端请求走它的隔离
 *   客户端、快照也写进它自己的 owner 分表；
 * - 远端刷新失败**不清空页面**：回落到该账号的本地分表快照
 *   （`app__local_moderation_list`，`ownerUserIds` 照桌面 owner 范围），
 *   失败原因留进「查看详情」；本地读也失败 / 兜底没有行才进错误态；
 * - 行操作（`app__moderation_sync_update`，`enabled: false`）以**行所属账号**的
 *   身份执行：owner 缺失 / 不属于视角账号 / 聚合态一律拒绝，绝不回落当前会话账号；
 *   失败如实显示错误，不谎报成功。
 *
 * 聚焦切换由页面重新触发（hook 的 effect 依赖视角账号）；这里再叠一层请求序号，
 * 旧账号的结果不会盖掉新账号的名单。
 */

let loadSeq = 0;

/** 命令式读取当前视角账号（与 `useMobileAccountScope` 同一份事实）。 */
export function readMobileModerationScope(): MobileModerationScope {
    const state = useMobileAccountScopeStore.getState();
    const activeUserId =
        state.accounts.find((account) => account.isCurrent)?.userId ??
        currentMobileUserId();
    return resolveMobileModerationScope({
        mode: resolveMobileAccountScopeMode({
            multiAccountEnabled: state.multiAccountEnabled,
            accountCount: state.accounts.length,
            focusedUserId: state.focusedUserId
        }),
        focusedUserId: state.focusedUserId,
        activeUserId: normalizeScopeUserId(activeUserId)
    });
}

function readEndpoint(): string {
    return String(
        useRuntimeStore.getState().auth.currentUserEndpoint ?? ''
    ).trim();
}

/** 本地兜底行的来源昵称（账号列表 → 会话账号的显示名）。 */
function readOwnerDisplayName(viewUserId: string): string {
    const accounts = useMobileAccountScopeStore.getState().accounts;
    const registryName =
        accounts
            .find((account) => account.userId === viewUserId)
            ?.displayName?.trim() ?? '';
    if (registryName) {
        return registryName;
    }
    if (currentMobileUserId() !== viewUserId) {
        return '';
    }
    return String(
        useRuntimeStore.getState().auth.currentUserDisplayName ?? ''
    ).trim();
}

/**
 * 取一次名单（首屏与「从 VRChat 刷新」共用）。
 *
 * 同一账号刷新时保持当前行可看（`refreshing`），换账号时清空旧行。
 */
export async function loadMobileModeration(): Promise<void> {
    const store = useMobileModerationStore.getState();
    if (!isMobileHostAvailable()) {
        loadSeq += 1;
        store.setHostUnavailable();
        return;
    }
    const scope = readMobileModerationScope();
    if (scope.reason) {
        loadSeq += 1;
        store.setScopeUnavailable(scope.reason);
        return;
    }

    loadSeq += 1;
    const seq = loadSeq;
    const viewUserId = scope.viewUserId;
    store.beginLoad(viewUserId);

    const endpoint = readEndpoint();
    let refreshError: unknown = null;
    try {
        const result = await commands.appModerationSyncRefresh(
            endpoint
                ? { userId: viewUserId, endpoint }
                : { userId: viewUserId },
            scope.actingUserId
        );
        if (seq !== loadSeq) {
            return;
        }
        useMobileModerationStore
            .getState()
            .setRows(viewUserId, sortModerationRowsDesc(result?.rows ?? []));
        return;
    } catch (error) {
        refreshError = error;
    }

    // 远端失败：回落到该账号的本地分表快照，失败原因留进「查看详情」。
    try {
        const entries = await commands.appLocalModerationList(
            viewUserId,
            scope.ownerUserIds
        );
        if (seq !== loadSeq) {
            return;
        }
        const rows = buildLocalModerationRows(entries ?? [], {
            userId: viewUserId,
            displayName: readOwnerDisplayName(viewUserId)
        });
        if (!rows.length) {
            // 远端失败 + 本地也没有行：与桌面同口径进错误态（原因 = 远端错误）。
            useMobileModerationStore
                .getState()
                .setLoadError(
                    viewUserId,
                    describeMobileCommandError(refreshError)
                );
            return;
        }
        useMobileModerationStore
            .getState()
            .setRows(
                viewUserId,
                sortModerationRowsDesc(rows),
                describeMobileCommandError(refreshError)
            );
    } catch (localError) {
        if (seq !== loadSeq) {
            return;
        }
        useMobileModerationStore
            .getState()
            .setLoadError(viewUserId, describeMobileCommandError(localError));
    }
}

export type MobileModerationRemoveOutcome =
    | { ok: true }
    | {
          ok: false;
          reason:
              | 'host-unavailable'
              | 'scope-unavailable'
              | 'owner-missing'
              | 'owner-mismatch'
              | 'scope-changed'
              | 'invalid-row'
              | 'busy'
              | 'failed';
          detail: string | null;
      };

function fail(
    reason: Extract<MobileModerationRemoveOutcome, { ok: false }>['reason'],
    messageKey: string,
    detail: string | null = null
): MobileModerationRemoveOutcome {
    useMobileModerationStore.getState().setNotice({
        tone: 'error',
        messageKey,
        values: {},
        detail
    });
    return { ok: false, reason, detail };
}

/**
 * 解除一行（`enabled: false`），以该行所属账号的身份执行。
 *
 * 成功后才重新拉一次名单并给出成功提示；命令失败 / 范围在请求期间变了都如实
 * 报错，行保持原样（不谎报成功）。
 */
export async function removeMobileModeration(
    row: RemoteModerationRow
): Promise<MobileModerationRemoveOutcome> {
    const store = useMobileModerationStore.getState();
    if (!isMobileHostAvailable()) {
        return fail('host-unavailable', 'host_unavailable');
    }
    const scope = readMobileModerationScope();
    if (scope.reason) {
        return fail(
            'scope-unavailable',
            scope.reason === 'aggregate' ? 'aggregate_locked' : 'no_account'
        );
    }
    const ownerUserId = row.sourceUserId?.trim() ?? '';
    if (!ownerUserId) {
        return fail('owner-missing', 'action_owner_missing');
    }
    if (!canRemoveModerationRow(row, scope)) {
        return fail('owner-mismatch', 'action_owner_mismatch');
    }
    const targetUserId = row.targetUserId?.trim() ?? '';
    const type = row.type?.trim() ?? '';
    if (!targetUserId || !type) {
        return fail('invalid-row', 'action_invalid_row');
    }
    const rowKey = getMobileModerationRowKey(row);
    if (store.pendingKeys.includes(rowKey)) {
        return { ok: false, reason: 'busy', detail: null };
    }

    store.setNotice(null);
    store.setPending(rowKey, true);
    try {
        const result = await commands.appModerationSyncUpdate({
            targetUserId,
            targetDisplayName: row.targetDisplayName || targetUserId,
            type,
            enabled: false,
            // 聚焦非活跃账号 → 以该账号身份解除；缺省不带字段（主会话，零回归）。
            ...(scope.actingUserId ? { actingUserId: scope.actingUserId } : {})
        });
        const latest = readMobileModerationScope();
        if (
            latest.reason ||
            latest.viewUserId !== scope.viewUserId ||
            (result?.ownerUserId ?? '').trim() !== scope.viewUserId
        ) {
            // 范围在请求期间变了：结果不属于当前视角账号，不给成功提示。
            return fail('scope-changed', 'action_scope_changed');
        }
        await loadMobileModeration();
        const name = moderationTargetLabel(row) || targetUserId;
        useMobileModerationStore.getState().setNotice({
            tone: 'success',
            messageKey: isLiftableModerationType(type)
                ? 'action_success'
                : 'action_success_generic',
            values: { name, type },
            detail: null
        });
        return { ok: true };
    } catch (error) {
        const detail = describeMobileCommandError(error);
        return fail('failed', 'action_failed', detail);
    } finally {
        useMobileModerationStore.getState().setPending(rowKey, false);
    }
}

/** 清空镜像并作废在途请求（登出 / 测试用）。 */
export function resetMobileModeration(): void {
    loadSeq += 1;
    useMobileModerationStore.getState().reset();
}
