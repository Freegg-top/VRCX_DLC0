import { commands } from '@/platform/tauri/bindings';

/**
 * 单账号实时通道开关（Rust 侧 configs `accountRealtime_<userId>`，默认在线）。
 *
 * 键缺失 = 默认在线：多账号并行在线是既定形态，后端对没有写过开关的账号
 * 一律按「在线」恢复第二实时通道；只有显式写 false 的账号才真正离线。
 * 新添加账号的登录成功路径会显式写一次 true（不依赖「键缺失」的默认值）。
 *
 * 与 accountWarmSyncService 同构：设置页只依赖这条窄接口，测试里可以整体替换。
 */

/** 读取该账号的实时通道开关；命令不可用时按默认关处理。 */
export async function readAccountRealtimeEnabled(
    ownerUserId: string
): Promise<boolean> {
    const settings = await commands.appAccountRealtimeSettingsGet(ownerUserId);
    return settings?.enabled === true;
}

/** 写入开关并返回落库后的值；命令失败时抛给调用方回滚 UI。 */
export async function writeAccountRealtimeEnabled(
    ownerUserId: string,
    enabled: boolean
): Promise<boolean> {
    const settings = await commands.appAccountRealtimeSettingsSet(
        ownerUserId,
        enabled
    );
    return settings?.enabled === true;
}
