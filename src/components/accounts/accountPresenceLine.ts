import type { TFunction } from 'i18next';

import type { AccountPresence } from '@/platform/tauri/bindings';
import { isRealInstance } from '@/shared/utils/location';

/**
 * 实时在场副行文案：`状态描述 · 位置`。
 *
 * 数据源是 B 线契约 `appAccountPresenceList()`（见 services/accountPresenceService）。
 * presence 缺失（该账号无在场数据）时返回 null ——
 * 调用方回退到账号同步状态文案（accountSyncStatusText）。
 *
 * `worldName` 由服务层用 worldId 查本地 world 缓存补齐；查不到时回退位置原文。
 * 非实例位置（offline / offline:offline / traveling / private 等引导期瞬态）
 * 不是可读地点，不拼进副行 —— 否则聚合卡会出现「在线 · offline:offline」。
 */
export function accountPresenceLine(
    t: TFunction,
    presence: AccountPresence | null | undefined
): string | null {
    if (!presence) {
        return null;
    }
    // 状态描述优先（用户自定义签名），为空时退回在场三态文案。
    const stateText =
        presence.statusDescription ||
        t(`accounts.aggregate.presence.${presence.state}`);
    const place =
        presence.worldName ||
        (isRealInstance(presence.location) ? presence.location : '');
    return place ? `${stateText} · ${place}` : stateText;
}
