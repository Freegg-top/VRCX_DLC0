// DLCX 云数据库连接指示的状态机 (移植自旧版 statusBarUtils.js 的 getDLCXStatus)。
// 纯函数, 不触发任何请求: 授权态来自 dlcxSettingsStore, 实时流态来自 dlcxWatchStore。

import type { DLCXLicenseStatus } from '@/state/dlcxSettingsStore';

/**
 * 实时流连接态契约 (src/state/dlcxWatchStore.ts 的 connectionState):
 * off 未启用 / connecting 握手中 / live 流式接收中 / reconnecting 退避等待重连 /
 * error 网络或服务端异常 / expired 403 永久停止 / invalid 401 永久停止 /
 * notConfigured 未配置 license。
 */
export type DlcxWatchConnectionState =
    | 'off'
    | 'connecting'
    | 'live'
    | 'reconnecting'
    | 'error'
    | 'expired'
    | 'invalid'
    | 'notConfigured';

export const DLCX_WATCH_CONNECTION_STATES: readonly DlcxWatchConnectionState[] =
    [
        'off',
        'connecting',
        'live',
        'reconnecting',
        'error',
        'expired',
        'invalid',
        'notConfigured'
    ];

/** 底栏指示对外暴露的六种状态 (未配置 key 时为 null, 不渲染)。 */
export type DlcxIndicatorStatus =
    | 'invalid'
    | 'expired'
    | 'live'
    | 'connecting'
    | 'error'
    | 'paused';

export type DlcxStatusInput = {
    licenseKey?: unknown;
    licenseStatus?: DLCXLicenseStatus | string | null;
    connState?: DlcxWatchConnectionState | string | null;
};

/**
 * 归一化连接态: 契约外的值 (store 尚未落地 / 字段缺失) 一律按 off 处理。
 */
export function normalizeDlcxConnectionState(
    value: unknown
): DlcxWatchConnectionState {
    return DLCX_WATCH_CONNECTION_STATES.includes(
        value as DlcxWatchConnectionState
    )
        ? (value as DlcxWatchConnectionState)
        : 'off';
}

/**
 * 解析底栏唯一的云端指示状态。
 *
 * 优先级照旧版: 未配 key → 不显示; license invalid/expired 直接短路;
 * 否则看实时流: live → connecting(含 reconnecting) → error → 其余一律 paused。
 * 实时流握手阶段识别到 401/403 时永久停流, 与 license 状态同义, 同样短路。
 */
export function getDLCXStatus({
    licenseKey,
    licenseStatus,
    connState
}: DlcxStatusInput = {}): DlcxIndicatorStatus | null {
    if (!String(licenseKey ?? '').trim()) {
        return null;
    }
    if (licenseStatus === 'invalid' || licenseStatus === 'expired') {
        return licenseStatus;
    }
    const connectionState = normalizeDlcxConnectionState(connState);
    if (connectionState === 'invalid' || connectionState === 'expired') {
        return connectionState;
    }
    if (connectionState === 'live') {
        return 'live';
    }
    if (
        connectionState === 'connecting' ||
        connectionState === 'reconnecting'
    ) {
        return 'connecting';
    }
    if (connectionState === 'error') {
        return 'error';
    }
    return 'paused';
}

/** 指示文案 i18n key。 */
export function dlcxStatusLabelKey(status: DlcxIndicatorStatus): string {
    return `status_bar.dlcx_${status}`;
}

/**
 * 指示圆点配色 (照旧版 dlcxStatusColorClass):
 * live 绿 / connecting 橙 / invalid·expired·error 红 / paused 灰。
 * 返回 undefined 时沿用 StatusDot 的默认配色 (active 绿 / 非 active 灰)。
 */
export function dlcxStatusDotClassName(
    status: DlcxIndicatorStatus
): string | undefined {
    if (status === 'connecting') {
        return 'bg-[var(--status-askme)]';
    }
    if (status === 'invalid' || status === 'expired' || status === 'error') {
        return 'bg-destructive';
    }
    return undefined;
}
