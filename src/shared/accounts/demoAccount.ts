/**
 * 示例账号（demo account）的固定标识。
 *
 * 示例账号由 Rust 端注册并写入示例数据；前端只依赖这几个固定值做判重、
 * 切换路径分流（不走真实登录流程）与标注展示。纯常量 + 纯函数，
 * 不依赖任何上层模块（shared 边界）。
 */

/** 示例账号的固定 user id（Rust 端约定）。 */
export const DEMO_ACCOUNT_USER_ID = 'usr_demo_0001';

/** 示例账号的用户名（Rust 端约定）。 */
export const DEMO_ACCOUNT_USERNAME = 'demo_user';

/** 示例账号的默认显示名（展示资料缺失时兜底）。 */
export const DEMO_ACCOUNT_DISPLAY_NAME = '示例用户 · 星野';

/** 构建期开关：只有内部测试构建（`VITE_DEMO_ACCOUNT=1`）才启用示例账号入口。 */
export const DEMO_ACCOUNT_BUILD_ENABLED =
    import.meta.env.VITE_DEMO_ACCOUNT === '1';

function normalizeText(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/** 是否示例账号（按固定 user id 判定）。 */
export function isDemoAccountUserId(userId: unknown): boolean {
    return normalizeText(userId) === DEMO_ACCOUNT_USER_ID;
}

/** 是否示例账号记录（按记录上的 userId 判定）。 */
export function isDemoAccountRecord(
    account: { userId?: unknown } | null | undefined
): boolean {
    return isDemoAccountUserId(account?.userId);
}

/** 示例账号的当前用户快照（进入示例会话后写入 runtimeStore 的最小资料）。 */
export function buildDemoAccountUserSnapshot(): {
    id: string;
    displayName: string;
    username: string;
} {
    return {
        id: DEMO_ACCOUNT_USER_ID,
        displayName: DEMO_ACCOUNT_DISPLAY_NAME,
        username: DEMO_ACCOUNT_USERNAME
    };
}
