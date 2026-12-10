import { AGGREGATE_ACTIONS_LOCKED_I18N_KEY } from '@/shared/accounts/aggregateActionPolicy';
import { isAccountBoundActionsLocked } from '@/state/aggregateActionPolicy';

/**
 * 账号绑定动作的聚合态拦截（服务层兜底）。
 *
 * 用户定案：聚合模式 = 纯只读聚合视图，不提供必须绑定账号身份的操作。
 * UI 入口已经全部禁用 + 提示；这里在真正发命令前再拦一道 ——
 * 聚合态下任何漏网的入口都**不允许**悄悄以内部会话账号（隐藏特权）执行。
 *
 * 聚焦态 / 单账号用户一律放行（`isAccountBoundActionsLocked()` 为 false），
 * 因此既有单账号路径零回归。
 *
 * 刻意不 import i18n / toast：这个模块被仓储层与动作封装广泛引用，
 * 静态拉进 i18n 实例会把 react-i18next 带进所有消费方的模块图
 * （部分单测只 mock 了 react-i18next 的一部分）。
 * 文案与提示通过 `configureAccountBoundActionGuard` 在应用入口注入。
 */

type AccountBoundActionGuardConfig = {
    /** i18n 键 → 文案（缺省回退到键本身）。 */
    translate?: (key: string) => string;
    /** 动作被拦下时的提示（缺省静默）。 */
    notify?: (message: string) => void;
};

let guardConfig: AccountBoundActionGuardConfig = {};

/** 应用入口注入文案与提示（见 services/accountBoundActionGuardSetup.ts）。 */
export function configureAccountBoundActionGuard(
    config: AccountBoundActionGuardConfig
): void {
    guardConfig = config;
}

/** 聚合态锁定文案（与 UI 提示同一个 i18n 键）。 */
export function accountBoundActionLockedMessage(): string {
    return guardConfig.translate
        ? guardConfig.translate(AGGREGATE_ACTIONS_LOCKED_I18N_KEY)
        : AGGREGATE_ACTIONS_LOCKED_I18N_KEY;
}

/**
 * 静默拦截：动作被拦下时返回 true（调用方直接 return）。
 * 适合「返回 void / null 即可」的封装（邀请 / Boop / 自我邀请 / 备注编辑）。
 */
export function blockAccountBoundAction(): boolean {
    if (!isAccountBoundActionsLocked()) {
        return false;
    }
    guardConfig.notify?.(accountBoundActionLockedMessage());
    return true;
}

/**
 * 抛错拦截：适合仓储层（调用方已有 `catch → toast error.message` 的既有链路，
 * 拦下时用户看到的就是「聚焦账号后可用」）。
 */
export function throwIfAccountBoundActionLocked(): void {
    if (isAccountBoundActionsLocked()) {
        throw new Error(accountBoundActionLockedMessage());
    }
}
