import { commands } from '@/platform/tauri/bindings';

/**
 * 单账号实时通道开关（Rust 侧 configs `accountRealtime_<userId>`，默认关）。
 *
 * 与 accountWarmSyncService 同构：设置页只依赖这条窄接口，测试里可以整体替换。
 * 实验性质：同一 IP 上的多条 pipeline WS 连接未经过 VRChat 官方验证，
 * 因此默认关闭，只能按账号手动开启。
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
