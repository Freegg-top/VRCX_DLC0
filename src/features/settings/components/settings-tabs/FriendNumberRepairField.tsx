import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useMultiAccountUi } from '@/components/accounts/useMultiAccountMode';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import { actionErrorTitle } from '@/services/actingIdentityService';
import { bootstrapFriendRoster } from '@/services/friendBootstrapService';
import {
    FriendNumberRepairError,
    repairFriendNumbers,
    type FriendNumberRepairResult
} from '@/services/friendNumberRepairService';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useAccountBoundActionsLocked } from '@/state/aggregateActionPolicy';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import { Field } from '../SettingsField';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** 入口可用性：聚焦 / 单账号可用，聚合态与未登录一律禁用。 */
type RepairAvailability = 'ready' | 'aggregate' | 'no-account';

type RepairOutcome = {
    /** 执行时的账号：结果只对这个账号有意义。 */
    userId: string;
    /** 本次执行的序号：后台刷新回来时只认最新一次执行。 */
    runId: number;
    result?: FriendNumberRepairResult;
    error?: string;
    /** 修复本身成功，但好友名册没能跟着刷新（或没法刷新）。 */
    refreshPending?: boolean;
};

/**
 * 失败文案：本地可判定的失败（没账号 / 命令还没生成）走本地化短句，
 * 后端失败透出后端文案（凭据过期等只有后端知道原因），内部错误一律兜底。
 */
function describeFailure(
    error: unknown,
    actingUserId: string,
    t: Translate
): string {
    if (error instanceof FriendNumberRepairError) {
        if (error.reason === 'no_account') {
            return t(
                'view.settings.social.friend_number_repair.no_account_hint'
            );
        }
        if (error.reason === 'command_unavailable') {
            return t('view.settings.social.friend_number_repair.unavailable');
        }
    }
    const detail = userFacingErrorMessage(
        actionErrorTitle(error, '', actingUserId),
        t('view.settings.social.friend_number_repair.failed_unknown')
    );
    return t('view.settings.social.friend_number_repair.failed', {
        error: detail
    });
}

/**
 * 修复后按**当前会话账号**重拉一次好友名册，让新编号立刻可见。
 *
 * `preserveLoadedState: true`：不把已加载状态清掉（不触发整页重新加载）。
 * 只有被修复的就是当前会话账号时才有意义 —— 聚焦副号时名册走的是另一条路，
 * 这里不去硬刷别的账号，直接返回 false 交由界面提示「刷新后显示」。
 * 返回 false 的任何情况（跳过 / 失败 / 结果被判过期）都只是「没刷新成」，
 * 绝不把已经成功的修复显示成失败。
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

/**
 * 「按添加好友先后重新编号」设置项（社交页）。
 *
 * 命令按 **acting 账号**执行，所以界面必须把「作用账号」写明：
 * - 多账号 UI 可见 → 只认当前聚焦账号；聚合态（没聚焦）禁用并提示先聚焦账号；
 * - 单账号 / 总开关关 → 当前会话账号；没登录同样禁用。
 *
 * 流程：二次确认 → 执行中禁用按钮并显示进行中 → 结果或错误就地显示。
 * 结果绑在执行时的账号上：之后切了聚焦账号，旧账号的结果 / 错误不再显示。
 * 修复成功后立刻出结果，名册刷新放后台跑：没刷新成只补一行提示。
 */
export function FriendNumberRepairField() {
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
    const [running, setRunning] = useState(false);
    const [outcome, setOutcome] = useState<RepairOutcome | null>(null);
    const runRef = useRef(0);

    const availability: RepairAvailability = locked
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

    /** 后台刷新名册；没刷新成只在**本次**执行的结果下面补一行提示。 */
    async function refreshRosterAfterRepair(userId: string, runId: number) {
        if (await refreshActiveFriendRoster(userId)) {
            return;
        }
        setOutcome((current) =>
            current && current.runId === runId
                ? { ...current, refreshPending: true }
                : current
        );
    }

    async function startRepair() {
        if (running || availability !== 'ready' || !targetUserId) {
            return;
        }
        // 确认框里写的是这一刻的账号，命令也必须用这一刻的账号执行。
        const userId = targetUserId;
        const confirmed = await useModalStore.getState().confirm({
            title: t('view.settings.social.friend_number_repair.confirm_title'),
            description: t(
                'view.settings.social.friend_number_repair.confirm_description',
                { account: accountLabel }
            ),
            confirmText: t('view.settings.social.friend_number_repair.button'),
            cancelText: t('common.actions.cancel')
        });
        if (!confirmed.ok) {
            return;
        }
        runRef.current += 1;
        const runId = runRef.current;
        setRunning(true);
        setOutcome(null);
        let repaired = false;
        try {
            const result = await repairFriendNumbers(userId);
            repaired = true;
            // 修复成功立刻出结果；名册刷新放后台，失败只补提示。
            setOutcome({ userId, runId, result });
        } catch (error) {
            setOutcome({
                userId,
                runId,
                error: describeFailure(error, userId, t)
            });
        } finally {
            setRunning(false);
        }
        if (repaired) {
            void refreshRosterAfterRepair(userId, runId);
        }
    }

    return (
        <Field
            label={t('view.settings.social.friend_number_repair.label')}
            description={
                <span className="flex flex-col gap-1">
                    <span>
                        {t(
                            'view.settings.social.friend_number_repair.description'
                        )}
                    </span>
                    <span>
                        {availability === 'ready'
                            ? t(
                                  'view.settings.social.friend_number_repair.target_account',
                                  { account: accountLabel }
                              )
                            : t(
                                  availability === 'aggregate'
                                      ? 'view.settings.social.friend_number_repair.focus_account_hint'
                                      : 'view.settings.social.friend_number_repair.no_account_hint'
                              )}
                    </span>
                    {visibleOutcome?.result ? (
                        <span role="status" className="text-foreground">
                            {t(
                                'view.settings.social.friend_number_repair.success',
                                {
                                    total: visibleOutcome.result.total,
                                    changed: visibleOutcome.result.changed
                                }
                            )}
                        </span>
                    ) : null}
                    {visibleOutcome?.refreshPending ? (
                        <span>
                            {t(
                                'view.settings.social.friend_number_repair.refresh_hint'
                            )}
                        </span>
                    ) : null}
                </span>
            }
            error={visibleOutcome?.error}
        >
            <Button
                type="button"
                variant="outline"
                data-friend-number-repair=""
                disabled={running || availability !== 'ready'}
                onClick={() => {
                    void startRepair();
                }}
            >
                {running ? <Spinner data-icon="inline-start" /> : null}
                {t(
                    running
                        ? 'view.settings.social.friend_number_repair.running'
                        : 'view.settings.social.friend_number_repair.button'
                )}
            </Button>
        </Field>
    );
}
