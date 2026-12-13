import { useRuntimeStore } from '@/state/runtimeStore';

import { commands, type AccountSyncStatus } from '../bindings';
import { useMobileAccountScopeStore } from '../state/mobileAccountScopeStore';
import {
    useMobileAccountsStore,
    type MobileAccountRow
} from '../state/mobileAccountsStore';
import {
    normalizeMobileAccountSyncMode,
    type MobileAccountSyncMode
} from '../state/mobileAccountSyncMode';
import { useMobileAuthStore } from '../state/mobileAuthStore';
import { hydrateMobileAccountScope } from './mobileAccountScopeController';

/**
 * 设置页「多账号」控制器。
 *
 * 命令（全部在移动命令面里）：
 * - `app__account_overview_list`：每个已保存账号的数据量摘要 + 温备同步状态；
 * - `app__mobile_account_sync_mode_get/set`：单账号同步档位（实时 / 仅轮询 / 停用）；
 * - `app__account_multi_account_settings_get/set`：多账号总开关；
 * - `app__vrchat_auth_saved_snapshot_get`：账号显示名 / 头像（只读）。
 *
 * 账号顺序沿用后端给出的顺序（桌面按 `accountOrder` 拖拽排序，手机端不做排序）。
 */

const SYNC_STATUSES: readonly AccountSyncStatus[] = [
    'idle',
    'syncing',
    'stale_credentials',
    'realtime',
    'logged_out'
];

function normalizeSyncStatus(value: unknown): AccountSyncStatus | null {
    return SYNC_STATUSES.includes(value as AccountSyncStatus)
        ? (value as AccountSyncStatus)
        : null;
}

function normalizeCount(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error ?? '');
}

/** 读不到档位时的显示值：按「仅轮询」显示（不谎报成实时，也不谎报成停用）。 */
const FALLBACK_SYNC_MODE: MobileAccountSyncMode = 'polling';

export async function loadMobileAccounts(): Promise<void> {
    const store = useMobileAccountsStore.getState();
    store.setLoading();
    try {
        const [overviews, multiAccount, saved] = await Promise.all([
            commands.appAccountOverviewList(),
            commands
                .appAccountMultiAccountSettingsGet()
                .catch(() => ({ enabled: true })),
            commands.appVrchatAuthSavedSnapshotGet().catch(() => null)
        ]);

        const savedById = new Map(
            (saved?.savedCredentialsList ?? []).map((credential) => [
                String(credential?.user?.id ?? '').trim(),
                credential.user
            ])
        );
        const currentUserId = String(
            useRuntimeStore.getState().auth.currentUserId ?? ''
        ).trim();

        const rows = await Promise.all(
            (overviews ?? []).map(
                async (overview): Promise<MobileAccountRow> => {
                    const userId = String(overview?.ownerUserId ?? '').trim();
                    const user = savedById.get(userId);
                    let syncMode = FALLBACK_SYNC_MODE;
                    try {
                        syncMode =
                            normalizeMobileAccountSyncMode(
                                await commands.appMobileAccountSyncModeGet(
                                    userId
                                )
                            ) ?? FALLBACK_SYNC_MODE;
                    } catch (error) {
                        console.debug(
                            '[mobile-settings] read account sync mode failed:',
                            error
                        );
                    }
                    return {
                        userId,
                        displayName:
                            String(user?.displayName ?? '').trim() ||
                            String(user?.username ?? '').trim() ||
                            userId,
                        username: String(user?.username ?? '').trim(),
                        iconUrl: String(user?.iconUrl ?? '').trim(),
                        isCurrent: Boolean(userId) && userId === currentUserId,
                        friendCount: normalizeCount(overview?.friendCount),
                        feedCount: normalizeCount(overview?.feedCount),
                        unreadNotificationCount: normalizeCount(
                            overview?.unreadNotificationCount
                        ),
                        lastSyncedAt: overview?.lastSyncedAt ?? null,
                        syncStatus: normalizeSyncStatus(overview?.syncStatus),
                        syncMode
                    };
                }
            )
        );

        useMobileAccountsStore.getState().setData({
            multiAccountEnabled: multiAccount?.enabled !== false,
            rows: rows.filter((row) => Boolean(row.userId))
        });
    } catch (error) {
        useMobileAccountsStore.getState().setError(errorMessage(error));
    }
}

/** 写总开关并回写落库值；失败抛给调用方回滚 UI。 */
export async function setMobileMultiAccountEnabled(
    enabled: boolean
): Promise<void> {
    const settings = await commands.appAccountMultiAccountSettingsSet(enabled);
    useMobileAccountsStore
        .getState()
        .setMultiAccountEnabled(settings?.enabled !== false);
}

/** 写单账号同步档位并回写落库值；失败抛给调用方回滚 UI。 */
export async function setMobileAccountSyncMode(
    userId: string,
    mode: MobileAccountSyncMode
): Promise<void> {
    const saved = normalizeMobileAccountSyncMode(
        await commands.appMobileAccountSyncModeSet(userId, mode)
    );
    if (!saved) {
        // 后端返回了认不出来的档位：整表重拉，绝不让界面停在一个假的档位上。
        await loadMobileAccounts();
        return;
    }
    // 先按落库值点亮按钮（不等重拉），再整表重拉：状态行（「实时在线 / 已下线 /
    // 同步于 …」）要跟着档位变，不能停在这一行上一次读到的旧值上。
    useMobileAccountsStore.getState().setSyncMode(userId, saved);
    await loadMobileAccounts();
}

/**
 * 移除一个已保存账号：**只删保存的登录凭据**，该账号自己的本地历史数据保留
 * （与桌面「删除账号」同一口径）；重新添加同一个账号即可恢复。
 *
 * 之后整表重拉 + 账号范围重新水合；聚焦在这个账号上的视角退回聚合。
 */
export async function removeMobileAccount(userId: string): Promise<void> {
    const snapshot = await commands.appVrchatAuthSavedCredentialDelete({
        userId
    });
    useMobileAuthStore.getState().setSavedSnapshot(snapshot ?? null);
    if (useMobileAccountScopeStore.getState().focusedUserId === userId) {
        useMobileAccountScopeStore.getState().setFocusedUserId(null);
    }
    await loadMobileAccounts();
    try {
        await hydrateMobileAccountScope();
    } catch (error) {
        // 范围水合失败不影响当前会话；抽屉打开时会再水合一次。
        console.warn(
            '[mobile-settings] scope hydrate after removal failed:',
            error
        );
    }
}
