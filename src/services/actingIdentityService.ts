import { PlatformCommandError } from '@/platform/tauri/errors';
import { isMultiAccountUiVisible } from '@/shared/accounts/multiAccountMode';
import { isRecord } from '@/shared/utils/record';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { resolveActiveAccountUserId } from '@/state/runtimeSessionStateStore';

/**
 * 动作身份（多账号）。
 *
 * 契约：动作命令的 `actingUserId` 缺省 = 活跃会话（**不传字段**）。
 * 只有「聚焦非活跃账号」才需要切身份：
 * - 合流态（未聚焦）→ undefined，主会话原路径；
 * - 聚焦活跃账号自己 → undefined，与合流态逐字节同路径（零回归）；
 * - 总开关关 / 单账号 → undefined，多账号 UI 不可见时聚焦能力本身失效。
 *
 * 后端 `acting_target` 同样把「空值 / 与活跃账号相同」按主会话处理，
 * 这里提前收敛是为了让前端 payload 与今天完全一致（快照断言不破）。
 *
 * 「活跃账号」取自运行时会话态镜像（runtimeSessionStateStore）：后端会话轮换后
 * 聚焦账号可能从「活跃」变成「非活跃」（或反之），判定必须跟着当前提供会话的
 * 账号走；命令未生成时镜像自动回落到 runtimeStore.auth.currentUserId，行为不变。
 */
export function resolveActingUserId(): string | undefined {
    const focusedUserId = useAccountScopeStore.getState().focusedUserId;
    if (!focusedUserId) {
        return undefined;
    }
    const multiAccountUiVisible = isMultiAccountUiVisible(
        useMultiAccountStore.getState().enabled,
        useAccountRegistryStore.getState().accounts.length
    );
    if (!multiAccountUiVisible) {
        return undefined;
    }
    const activeUserId = normalizeUserId(resolveActiveAccountUserId());
    // 聚焦的就是活跃账号自己：走主会话，不传 actingUserId。
    if (activeUserId && focusedUserId === activeUserId) {
        return undefined;
    }
    return focusedUserId;
}

/** 只有确实要切身份时才带 `actingUserId` 字段（缺省必须整个字段不存在）。 */
export function actingUserIdFields(actingUserId: string | undefined): {
    actingUserId?: string;
} {
    return actingUserId ? { actingUserId } : {};
}

/**
 * 动作失败 toast 文案。
 *
 * 切身份（聚焦副号）时必须原样透出后端文案：凭据过期
 * （`该账号凭据已过期，请重新登录`）这类错误只有后端知道原因。
 * 命令错误会被平台层包成 `Tauri command failed: <命令>: <后端文案>`，
 * 这里取结构化 payload（`PlatformCommandError.cause`）里的原始 message。
 *
 * 未切身份时保持今天的解析逻辑（Error.message，否则兜底文案），零回归。
 */
export function actionErrorTitle(
    error: unknown,
    fallback: string,
    actingUserId?: string
): string {
    if (actingUserId) {
        const backendText = backendErrorText(error);
        if (backendText) {
            return backendText;
        }
    }
    return error instanceof Error && error.message ? error.message : fallback;
}

function backendErrorText(error: unknown): string | null {
    if (error instanceof PlatformCommandError) {
        const cause = error.cause;
        if (isRecord(cause) && typeof cause.message === 'string') {
            const text = cause.message.trim();
            if (text) {
                return text;
            }
        }
    }
    return null;
}

function normalizeUserId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}
