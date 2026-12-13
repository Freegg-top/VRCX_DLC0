import { GENERIC_WEBHOOK_FIELDS } from '@/shared/constants/webhook';

import type { NotificationWebhookFormat } from '../../../bindings';

/**
 * 「通知补全」区块的纯逻辑（无 React / 无 IPC）。
 *
 * 口径全部照桌面 + 后端：
 * - `desktopToast`（桌面「何时显示」）在安卓上就是**系统通知的总开关** ——
 *   `MobileDesktopNotifier` 接在桌面分发器上，`decide_notification_plan` 先按这个
 *   条件决定投不投递；安卓上没有 VRChat / SteamVR 进程，所以「游戏运行时 / VR 内 /
 *   桌面模式」这三个条件在手机上永远不成立，「游戏未运行时 / VR 未运行时」永远成立。
 * - Webhook 的字段集合、落库格式（JSON 数组字符串）与桌面 `WebhookSettingsGroup` 一致；
 *   后端 `parse_webhook_fields` 会把不在白名单里的字段丢掉，全空时回落到全量。
 */

/** 手机上等价的投递条件：只有「始终 / 从不」两种结果。 */
export type MobileToastCondition = 'Never' | 'Always';

const TOAST_CONDITION_LABEL_KEYS: Record<string, string> = {
    Never: 'settings.notifications_extra_condition_never',
    'Desktop Mode': 'settings.notifications_extra_condition_desktop',
    'Inside VR': 'settings.notifications_extra_condition_inside_vr',
    'Outside VR': 'settings.notifications_extra_condition_outside_vr',
    'Game Running': 'settings.notifications_extra_condition_game_running',
    'Game Closed': 'settings.notifications_extra_condition_game_closed',
    Always: 'settings.notifications_extra_condition_always'
};

/**
 * 已落盘的条件在手机上等不等于「始终」。
 *
 * 后端 `NotificationDeliveryCondition::from_config` 认不出的值一律按 `Never`。
 */
export function mobileToastEquivalent(stored: unknown): MobileToastCondition {
    const value = String(stored ?? '').trim();
    return value === 'Always' ||
        value === 'Game Closed' ||
        value === 'Outside VR'
        ? 'Always'
        : 'Never';
}

/** 已落盘的条件是不是手机端能直接选的那两个（不是的话界面要补一句说明）。 */
export function isCanonicalToastCondition(stored: unknown): boolean {
    const value = String(stored ?? '').trim();
    return value === 'Never' || value === 'Always';
}

/** 已落盘条件的文案键（未知值给一个兜底键）。 */
export function toastConditionLabelKey(stored: unknown): string {
    const value = String(stored ?? '').trim();
    return (
        TOAST_CONDITION_LABEL_KEYS[value] ??
        'settings.notifications_extra_condition_unknown'
    );
}

/** 手机端可选的两个条件（顺序固定：先关后开）。 */
export const MOBILE_TOAST_CONDITIONS: readonly MobileToastCondition[] = [
    'Never',
    'Always'
];

export function normalizeWebhookFormat(
    value: unknown
): NotificationWebhookFormat {
    return String(value ?? '').trim() === 'discord' ? 'discord' : 'generic';
}

/** 后端白名单里的字段（顺序与 `webhook-generic-fields.json` 一致）。 */
export const WEBHOOK_FIELDS: readonly string[] = GENERIC_WEBHOOK_FIELDS;

const WEBHOOK_FIELD_LABEL_KEYS: Record<string, string> = {
    version: 'settings.notifications_extra_webhook_field_version',
    event: 'settings.notifications_extra_webhook_field_event',
    category: 'settings.notifications_extra_webhook_field_category',
    title: 'settings.notifications_extra_webhook_field_title',
    message: 'settings.notifications_extra_webhook_field_message',
    user: 'settings.notifications_extra_webhook_field_user',
    location: 'settings.notifications_extra_webhook_field_location',
    locationId: 'settings.notifications_extra_webhook_field_location_id',
    worldId: 'settings.notifications_extra_webhook_field_world_id',
    worldName: 'settings.notifications_extra_webhook_field_world_name',
    timestamp: 'settings.notifications_extra_webhook_field_timestamp',
    localTime: 'settings.notifications_extra_webhook_field_local_time'
};

export function webhookFieldLabelKey(field: string): string {
    return (
        WEBHOOK_FIELD_LABEL_KEYS[field] ??
        'settings.notifications_extra_webhook_field_unknown'
    );
}

/** 已落盘的字段（JSON 数组或逗号分隔）→ 当前选中的字段（空 / 非法 = 全选）。 */
export function parseWebhookFields(value: unknown): string[] {
    const raw = String(value ?? '').trim();
    let parsed: unknown[] = [];
    if (raw.startsWith('[')) {
        try {
            const json: unknown = JSON.parse(raw);
            parsed = Array.isArray(json) ? json : [];
        } catch {
            parsed = [];
        }
    } else if (raw) {
        parsed = raw.split(',');
    }
    const selected = parsed
        .map((field) => String(field ?? '').trim())
        .filter((field) => WEBHOOK_FIELDS.includes(field));
    return selected.length
        ? Array.from(new Set(selected))
        : [...WEBHOOK_FIELDS];
}

/** 选中的字段 → 落库字符串（只保留白名单里的字段）。 */
export function formatWebhookFields(fields: readonly string[]): string {
    return JSON.stringify(
        fields.filter((field) => WEBHOOK_FIELDS.includes(field))
    );
}

/** 勾 / 取消一个字段（保持白名单顺序；一个都不选时回落到全选，与桌面一致）。 */
export function updateWebhookFields(
    fields: readonly string[],
    field: string,
    checked: boolean
): string[] {
    const current = new Set(fields);
    if (checked) {
        current.add(field);
    } else {
        current.delete(field);
    }
    const ordered = WEBHOOK_FIELDS.filter((item) => current.has(item));
    return ordered.length ? ordered : [...WEBHOOK_FIELDS];
}
