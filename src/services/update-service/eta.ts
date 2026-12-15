/**
 * 下载预计时间（ETA）。
 *
 * 这里只做纯计算：字节数 ÷ 实测速度 → 秒 → 分钟档位。
 * **没有实测速度就不给时间**（返回 `null`），界面不显示，绝不编造。
 */

/** ETA 文案 key（`dialog.vrcx_updater.eta.*`）。 */
export const ETA_KEYS = {
    underMinute: 'dialog.vrcx_updater.eta.under_minute',
    minutes: 'dialog.vrcx_updater.eta.minutes',
    hours: 'dialog.vrcx_updater.eta.hours'
} as const;

export type EtaLabel =
    | { key: (typeof ETA_KEYS)['underMinute']; count?: undefined }
    | {
          key: (typeof ETA_KEYS)['minutes'] | (typeof ETA_KEYS)['hours'];
          count: number;
      };

const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;

/** 字节数 ÷ 速度（bytes/s）→ 秒；任一输入不可用时返回 `null`。 */
export function estimateDownloadSeconds(
    bytes: number | null | undefined,
    bytesPerSecond: number | null | undefined
): number | null {
    if (
        typeof bytes !== 'number' ||
        !Number.isFinite(bytes) ||
        bytes <= 0 ||
        typeof bytesPerSecond !== 'number' ||
        !Number.isFinite(bytesPerSecond) ||
        bytesPerSecond <= 0
    ) {
        return null;
    }
    return bytes / bytesPerSecond;
}

/**
 * 秒 → 文案档位。
 *
 * - 不足 1 分钟：`不到 1 分钟`
 * - 1 ~ 59 分钟：`约 N 分钟`（向上取整到分钟）
 * - ≥ 60 分钟：`约 N 小时`（四舍五入到小时，至少 1）
 */
export function toEtaLabel(
    seconds: number | null | undefined
): EtaLabel | null {
    if (
        typeof seconds !== 'number' ||
        !Number.isFinite(seconds) ||
        seconds < 0
    ) {
        return null;
    }
    if (seconds < SECONDS_PER_MINUTE) {
        return { key: ETA_KEYS.underMinute };
    }
    const minutes = Math.ceil(seconds / SECONDS_PER_MINUTE);
    if (minutes >= MINUTES_PER_HOUR) {
        return {
            key: ETA_KEYS.hours,
            count: Math.max(1, Math.round(minutes / MINUTES_PER_HOUR))
        };
    }
    return { key: ETA_KEYS.minutes, count: minutes };
}

/** 一步到位：字节数 + 实测速度 → 文案档位；缺实测值时返回 `null`。 */
export function resolveDownloadEta(
    bytes: number | null | undefined,
    bytesPerSecond: number | null | undefined
): EtaLabel | null {
    return toEtaLabel(estimateDownloadSeconds(bytes, bytesPerSecond));
}

/**
 * 下载源选项文案：知道当前安装包大小 **且** 该源有上次实测速度时才带预计时间，
 * 否则回退到不带时间的版本（不编造时间）。
 *
 * 更新对话框与设置页共用，避免两处各写一份导致文案漂移。
 */
export function formatUpdateSourceLabel(
    t: (key: string, values?: Record<string, unknown>) => string,
    source: 's3' | 'github',
    installerSizeBytes: number | null | undefined,
    bytesPerSecond: number | null | undefined
): string {
    const eta = resolveDownloadEta(installerSizeBytes, bytesPerSecond);
    if (!eta) {
        return t(`dialog.vrcx_updater.source.${source}_no_eta`);
    }
    const etaText =
        eta.count === undefined ? t(eta.key) : t(eta.key, { count: eta.count });
    return t(`dialog.vrcx_updater.source.${source}_eta`, { eta: etaText });
}
