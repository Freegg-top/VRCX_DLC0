import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useMultiAccountUi } from '@/components/accounts/useMultiAccountMode';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import { actionErrorTitle } from '@/services/actingIdentityService';
import { bootstrapFriendRoster } from '@/services/friendBootstrapService';
import {
    applyFriendNumberLegacyRestore,
    FriendNumberLegacyRestoreError,
    previewFriendNumberLegacyRestore,
    type FriendNumberLegacyRestorePreview,
    type FriendNumberLegacyRestoreResult
} from '@/services/friendNumberLegacyRestoreService';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useAccountBoundActionsLocked } from '@/state/aggregateActionPolicy';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import { Field } from '../SettingsField';

type Translate = (key: string, options?: Record<string, unknown>) => string;

const KEY = 'view.settings.social.friend_number_legacy_restore';

/**
 * 恢复后按**当前会话账号**重拉一次好友名册，让新序号立刻可见。
 *
 * `preserveLoadedState: true`：不把已加载状态清掉（不触发整页重新加载）。
 * 只有被恢复的就是当前会话账号时才有意义 —— 聚焦副号时名册走的是另一条路，
 * 这里不去硬刷别的账号，直接返回 false 交由界面提示「刷新后显示」。
 * 返回 false 的任何情况（跳过 / 失败 / 结果被判过期）都只是「没刷新成」，
 * 绝不把已经成功的恢复显示成失败。
 */
async function refreshActiveFriendRoster(userId: string): Promise<boolean> {
    const auth = useRuntimeStore.getState().auth;
    if (!auth.currentUserId || auth.currentUserId !== userId) {
        return false;
    }
    try {
        const result = await bootstrapFriendRoster({
            userId: auth.currentUserId,
            endpoint: auth.currentUserEndpoint,
            websocket: auth.currentUserWebsocket,
            currentUserSnapshot: auth.currentUserSnapshot,
            preserveLoadedState: true
        });
        return !result.stale;
    } catch (error) {
        console.warn(
            'Failed to refresh the friend roster after renumbering:',
            error
        );
        return false;
    }
}

/** 入口可用性：聚焦 / 单账号可用，聚合态与未登录一律禁用。 */
type RestoreAvailability = 'ready' | 'aggregate' | 'no-account';

type RestoreOutcome = {
    /** 执行时的账号：结果只对这个账号有意义。 */
    userId: string;
    /** 本次执行的序号：后台刷新回来时只认最新一次执行。 */
    runId: number;
    preview?: FriendNumberLegacyRestorePreview;
    previewError?: string;
    result?: FriendNumberLegacyRestoreResult;
    applyError?: string;
    /** 恢复本身成功，但好友名册没能跟着刷新（或没法刷新）。 */
    refreshPending?: boolean;
};

/**
 * 失败文案：本地可判定的失败（没账号）走本地化短句，后端失败透出后端文案
 * （老库被占用等只有后端知道原因），内部错误一律兜底。
 */
function describeFailure(
    error: unknown,
    actingUserId: string,
    t: Translate,
    wrapperKey: 'check_failed' | 'failed'
): string {
    if (
        error instanceof FriendNumberLegacyRestoreError &&
        error.reason === 'no_account'
    ) {
        return t(`${KEY}.no_account_hint`);
    }
    const detail = userFacingErrorMessage(
        actionErrorTitle(error, '', actingUserId),
        t(`${KEY}.failed_unknown`)
    );
    return t(`${KEY}.${wrapperKey}`, { error: detail });
}

/**
 * 「从老版数据恢复好友序号」设置项（社交页，「好友序号」卡片里的第二块）。
 *
 * 命令按 **acting 账号**执行，apply 会改写数据，所以界面必须把「作用账号」写明：
 * - 多账号 UI 可见 → 只认当前聚焦账号；聚合态（没聚焦）禁用并提示先聚焦账号；
 * - 单账号 / 总开关关 → 当前会话账号；没登录同样禁用。
 *
 * 流程：先「检查可恢复项」（只读 preview，结果就地显示）→「恢复」（二次确认，
 * 写明会先自动备份数据库、只能对当前聚焦账号执行）→ apply → 结果就地显示。
 * 结果绑在执行时的账号上：之后切了聚焦账号，旧账号的结果 / 错误不再显示。
 * 恢复成功后立刻出结果，名册刷新放后台跑：没刷新成只补一行提示。
 */
export function FriendNumberLegacyRestoreField() {
    const { t } = useTranslation();
    const multiAccountUi = useMultiAccountUi();
    const locked = useAccountBoundActionsLocked();
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const currentUserDisplayName = useRuntimeStore(
        (state) => state.auth.currentUserDisplayName
    );
    // 多账号 UI 可见时只认聚焦账号；单账号 / 总开关关时就是当前会话账号。
    const targetUserId = multiAccountUi ? focusedUserId : currentUserId;
    const targetAccount = useAccountRegistryStore((state) =>
        targetUserId ? (state.accountsById[targetUserId] ?? null) : null
    );
    const [checking, setChecking] = useState(false);
    const [applying, setApplying] = useState(false);
    const [outcome, setOutcome] = useState<RestoreOutcome | null>(null);
    const runRef = useRef(0);

    const availability: RestoreAvailability = locked
        ? 'aggregate'
        : targetUserId
          ? 'ready'
          : 'no-account';
    const accountLabel =
        targetAccount?.displayName ||
        targetAccount?.username ||
        (targetUserId && targetUserId === currentUserId
            ? currentUserDisplayName
            : '') ||
        targetUserId ||
        '';
    const visibleOutcome =
        outcome && outcome.userId === targetUserId ? outcome : null;
    const busy = checking || applying;
    // 只有「当前账号的检查结果」说可用时才允许点恢复：没检查过 / 不可用 / 切了账号都不行。
    const canRestore =
        availability === 'ready' && visibleOutcome?.preview?.available === true;

    /** 后台刷新名册；没刷新成只在**本次**执行的结果下面补一行提示。 */
    async function refreshRosterAfterRestore(userId: string, runId: number) {
        if (await refreshActiveFriendRoster(userId)) {
            return;
        }
        setOutcome((current) =>
            current && current.runId === runId
                ? { ...current, refreshPending: true }
                : current
        );
    }

    async function startCheck() {
        if (busy || availability !== 'ready' || !targetUserId) {
            return;
        }
        const userId = targetUserId;
        runRef.current += 1;
        const runId = runRef.current;
        setChecking(true);
        // 新一轮检查：上一次的检查结果 / 恢复结果都不再显示。
        setOutcome({ userId, runId });
        try {
            const preview = await previewFriendNumberLegacyRestore(userId);
            setOutcome({ userId, runId, preview });
        } catch (error) {
            setOutcome({
                userId,
                runId,
                previewError: describeFailure(error, userId, t, 'check_failed')
            });
        } finally {
            setChecking(false);
        }
    }

    async function startRestore() {
        if (busy || !canRestore || !targetUserId) {
            return;
        }
        // 确认框里写的是这一刻的账号，命令也必须用这一刻的账号执行。
        const userId = targetUserId;
        const preview = visibleOutcome?.preview;
        const confirmed = await useModalStore.getState().confirm({
            title: t(`${KEY}.confirm_title`),
            description: t(`${KEY}.confirm_description`, {
                account: accountLabel
            }),
            confirmText: t(`${KEY}.restore_button`),
            cancelText: t('common.actions.cancel')
        });
        if (!confirmed.ok) {
            return;
        }
        runRef.current += 1;
        const runId = runRef.current;
        setApplying(true);
        let restored = false;
        try {
            const result = await applyFriendNumberLegacyRestore(userId);
            restored = true;
            // 恢复成功立刻出结果；检查结果已经过期（序号变了），不再显示。
            setOutcome({ userId, runId, result });
        } catch (error) {
            // 失败时保留检查结果，用户可以看清「本来能恢复多少」再重试。
            setOutcome({
                userId,
                runId,
                preview,
                applyError: describeFailure(error, userId, t, 'failed')
            });
        } finally {
            setApplying(false);
        }
        if (restored) {
            void refreshRosterAfterRestore(userId, runId);
        }
    }

    const preview = visibleOutcome?.preview;
    const result = visibleOutcome?.result;

    return (
        <Field
            label={t(`${KEY}.label`)}
            description={
                <span className="flex flex-col gap-1">
                    <span>{t(`${KEY}.description`)}</span>
                    <span>
                        {availability === 'ready'
                            ? t(`${KEY}.target_account`, {
                                  account: accountLabel
                              })
                            : t(
                                  availability === 'aggregate'
                                      ? `${KEY}.focus_account_hint`
                                      : `${KEY}.no_account_hint`
                              )}
                    </span>
                    {preview ? (
                        preview.available ? (
                            <span
                                role="status"
                                className="text-foreground flex flex-col gap-1"
                            >
                                <span>
                                    {t(`${KEY}.preview_to_change`, {
                                        value: preview.toChange
                                    })}
                                </span>
                                <span>
                                    {t(`${KEY}.preview_unchanged`, {
                                        value: preview.unchanged
                                    })}
                                </span>
                                <span>
                                    {t(`${KEY}.preview_target_only`, {
                                        value: preview.targetOnly
                                    })}
                                </span>
                                <span>
                                    {t(`${KEY}.preview_legacy_only`, {
                                        value: preview.legacyOnly
                                    })}
                                </span>
                                <span>
                                    {t(`${KEY}.preview_conflicts`, {
                                        value: preview.conflicts
                                    })}
                                </span>
                            </span>
                        ) : (
                            <span role="status" className="text-foreground">
                                {t(`${KEY}.preview_unavailable`, {
                                    reason:
                                        preview.reason ||
                                        t(`${KEY}.preview_unavailable_unknown`)
                                })}
                            </span>
                        )
                    ) : null}
                    {result ? (
                        <span
                            role="status"
                            className="text-foreground flex flex-col gap-1"
                        >
                            <span>
                                {t(`${KEY}.success`, {
                                    total: result.total,
                                    changed: result.changed,
                                    keptTargetOnly: result.keptTargetOnly,
                                    reassigned: result.reassigned
                                })}
                            </span>
                            {result.backupPath ? (
                                <span>
                                    {t(`${KEY}.backup_path`, {
                                        path: result.backupPath
                                    })}
                                </span>
                            ) : null}
                        </span>
                    ) : null}
                    {visibleOutcome?.refreshPending ? (
                        <span>{t(`${KEY}.refresh_hint`)}</span>
                    ) : null}
                </span>
            }
            error={visibleOutcome?.previewError || visibleOutcome?.applyError}
        >
            <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                    type="button"
                    variant="outline"
                    data-friend-number-legacy-restore-check=""
                    disabled={busy || availability !== 'ready'}
                    onClick={() => {
                        void startCheck();
                    }}
                >
                    {checking ? <Spinner data-icon="inline-start" /> : null}
                    {t(checking ? `${KEY}.checking` : `${KEY}.check_button`)}
                </Button>
                <Button
                    type="button"
                    variant="outline"
                    data-friend-number-legacy-restore-apply=""
                    disabled={busy || !canRestore}
                    onClick={() => {
                        void startRestore();
                    }}
                >
                    {applying ? <Spinner data-icon="inline-start" /> : null}
                    {t(applying ? `${KEY}.restoring` : `${KEY}.restore_button`)}
                </Button>
            </div>
        </Field>
    );
}
