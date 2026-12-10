import configRepository from '@/repositories/configRepository';
import { safeJsonParse } from '@/shared/utils/json';

/**
 * 「已从列表移除」的账号 id 集合（配置 `removedAccounts`，JSON 数组）。
 *
 * 语义（用户定案）：移除账号 = 该账号从一切界面消失 + 删除保存凭据，
 * 但数据库里的历史数据表一律保留 —— 重新添加同一账号即可无缝恢复。
 *
 * 因此这里只维护一份「隐藏名单」，不做任何数据删除：
 * - 账号注册表 / 概览 / 名册索引 / 好友条目 / presence 全部按这份名单过滤；
 * - 删除凭据由 authSnapshotService.deleteSavedAuthSnapshot 负责（Rust 侧
 *   `app__vrchat_auth_saved_credential_delete`）；
 * - 重新添加成功时由 AddAccountDialog 成功链把 id 从名单里摘掉。
 *
 * 名单真值在配置里（跨启动生效），这里不做内存缓存 —— configRepository
 * 自带写入后同步的缓存，读到的永远是最新的值。
 */

/** 配置键：已移除账号 id 数组（JSON）。 */
export const REMOVED_ACCOUNTS_CONFIG_KEY = 'removedAccounts';

function normalizeUserId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * 清洗名单：非数组 / 非字符串 / 空白串一律剔除，重复 id 只留一个。
 *
 * 配置被写坏（不是合法 JSON）时按空名单处理 —— 宁可多显示一个账号，
 * 也不因为脏数据把整个账号区清空。
 */
export function sanitizeRemovedAccountIds(value: unknown): string[] {
    const parsed = typeof value === 'string' ? safeJsonParse(value) : value;
    if (!Array.isArray(parsed)) {
        return [];
    }
    const ids: string[] = [];
    for (const entry of parsed) {
        const userId = normalizeUserId(entry);
        if (userId && !ids.includes(userId)) {
            ids.push(userId);
        }
    }
    return ids;
}

/** 读取当前名单（每次都走配置，拿到的是最新值）。 */
export async function readRemovedAccountIds(): Promise<string[]> {
    const raw = await configRepository.getString(
        REMOVED_ACCOUNTS_CONFIG_KEY,
        '[]'
    );
    return sanitizeRemovedAccountIds(raw);
}

/** 该账号是否已被移除（隐藏）。 */
export async function isAccountRemoved(userId: string): Promise<boolean> {
    const normalized = normalizeUserId(userId);
    if (!normalized) {
        return false;
    }
    return (await readRemovedAccountIds()).includes(normalized);
}

async function writeRemovedAccountIds(ids: string[]): Promise<string[]> {
    const next = sanitizeRemovedAccountIds(ids);
    await configRepository.setString(
        REMOVED_ACCOUNTS_CONFIG_KEY,
        JSON.stringify(next)
    );
    return next;
}

/** 把账号记入移除名单（幂等），返回写入后的名单。 */
export async function markAccountRemoved(userId: string): Promise<string[]> {
    const normalized = normalizeUserId(userId);
    const current = await readRemovedAccountIds();
    if (!normalized || current.includes(normalized)) {
        return current;
    }
    return writeRemovedAccountIds([...current, normalized]);
}

/**
 * 把账号从移除名单里摘掉（重新添加成功时调用），返回写入后的名单。
 *
 * 名单里本来就没有该 id 时不写配置，避免无谓的 IPC。
 */
export async function restoreRemovedAccount(userId: string): Promise<string[]> {
    const normalized = normalizeUserId(userId);
    const current = await readRemovedAccountIds();
    if (!normalized || !current.includes(normalized)) {
        return current;
    }
    return writeRemovedAccountIds(
        current.filter((candidate) => candidate !== normalized)
    );
}
