/**
 * 设置 · 界面页签（手机端）的偏好纯逻辑：配置键、默认值与读写归一。
 *
 * 手机端只搬桌面「界面」页签里**在安卓上真正生效**的四项，其余项（窗口缩放 /
 * 字体 / 表格 / 侧栏 / 资料装饰 / 用户颜色 / 昵称与备注……）在手机端没有任何
 * 渲染载体，画出来就是假开关，全部放弃（原因见报告）。
 *
 * 配置键与默认值照抄桌面（`src/services/preferences/preferenceGenericSetters.ts`
 * 与 `preferenceSnapshotLoader.ts`），因此手机端改的就是桌面那份配置：
 *
 * | 偏好键                      | 桌面配置键                        | configs 表键                           | 默认 |
 * | --------------------------- | --------------------------------- | -------------------------------------- | ---- |
 * | `reducedMotionAndBlur`      | `reducedMotionAndBlur`            | `config:vrcx_reducedmotionandblur`     | 关   |
 * | `accessibleStatusIndicators`| `VRCX_accessibleStatusIndicators` | `config:vrcx_accessiblestatusindicators` | 关 |
 * | `dtHour12`                  | `dtHour12`                        | `config:vrcx_dthour12`                 | 关   |
 * | `dtIsoFormat`               | `dtIsoFormat`                     | `config:vrcx_dtisoformat`              | 关   |
 */

export type MobileInterfacePreferenceKey =
    | 'reducedMotionAndBlur'
    | 'accessibleStatusIndicators'
    | 'dtHour12'
    | 'dtIsoFormat';

export type MobileInterfacePreferences = Record<
    MobileInterfacePreferenceKey,
    boolean
>;

/** 桌面调用点传给 `configRepository` 的键名（`VRCX_` 前缀的有无照抄桌面）。 */
export const MOBILE_INTERFACE_PREFERENCE_CONFIG_KEYS: Readonly<
    Record<MobileInterfacePreferenceKey, string>
> = Object.freeze({
    reducedMotionAndBlur: 'reducedMotionAndBlur',
    accessibleStatusIndicators: 'VRCX_accessibleStatusIndicators',
    dtHour12: 'dtHour12',
    dtIsoFormat: 'dtIsoFormat'
});

export const MOBILE_INTERFACE_PREFERENCE_KEYS: readonly MobileInterfacePreferenceKey[] =
    Object.freeze([
        'reducedMotionAndBlur',
        'accessibleStatusIndicators',
        'dtHour12',
        'dtIsoFormat'
    ]);

/** 桌面 `DEFAULT_PREFERENCES` / `preferenceSnapshotLoader` 的默认值：四项全关。 */
export const MOBILE_INTERFACE_PREFERENCE_DEFAULTS: MobileInterfacePreferences =
    Object.freeze({
        reducedMotionAndBlur: false,
        accessibleStatusIndicators: false,
        dtHour12: false,
        dtIsoFormat: false
    });

/**
 * 配置键 → configs 表键。
 *
 * 与桌面 `configRepository.#resolveKey` / 手机端 `mobileDlcxController.toConfigDbKey`
 * 同一口径：`VRCX_xxx` → `config:vrcx_xxx`，整体小写。
 */
export function toInterfaceConfigDbKey(key: string): string {
    const trimmed = key.trim();
    if (trimmed.startsWith('config:')) {
        return `config:${trimmed.slice(7).toLowerCase()}`;
    }
    const stripped = trimmed.startsWith('VRCX_') ? trimmed.slice(5) : trimmed;
    return `config:vrcx_${stripped.toLowerCase()}`;
}

/**
 * 读单条配置值。
 *
 * 与桌面 `configRepository.getBool` 同口径：键缺失或存着字符串 `'undefined'`
 * 时用默认值，其余一律 `value === 'true'`（空串按 false，不回退默认值）。
 */
export function parseInterfacePreferenceValue(
    value: string | null | undefined,
    fallback: boolean
): boolean {
    if (value === null || value === undefined || value === 'undefined') {
        return fallback;
    }
    return value === 'true';
}

/** 写配置值（桌面 `configRepository.setBool`：布尔落库成 `'true'` / `'false'`）。 */
export function serializeInterfacePreferenceValue(value: boolean): string {
    return value ? 'true' : 'false';
}

/** 从 `app__config_list_values` 的行里解出四项偏好（未落库的键走默认值）。 */
export function readInterfacePreferences(
    rows: ReadonlyArray<{ key: string; value: string }> | null | undefined
): MobileInterfacePreferences {
    const values = new Map<string, string>();
    for (const row of rows ?? []) {
        values.set(String(row?.key ?? ''), String(row?.value ?? ''));
    }

    const preferences = { ...MOBILE_INTERFACE_PREFERENCE_DEFAULTS };
    for (const key of MOBILE_INTERFACE_PREFERENCE_KEYS) {
        preferences[key] = parseInterfacePreferenceValue(
            values.get(
                toInterfaceConfigDbKey(
                    MOBILE_INTERFACE_PREFERENCE_CONFIG_KEYS[key]
                )
            ),
            MOBILE_INTERFACE_PREFERENCE_DEFAULTS[key]
        );
    }
    return preferences;
}

/** 单项写入要发给后端的 `app__config_set_values` 条目。 */
export function buildInterfacePreferenceWriteEntry(
    key: MobileInterfacePreferenceKey,
    value: boolean
): { key: string; value: string } {
    return {
        key: toInterfaceConfigDbKey(
            MOBILE_INTERFACE_PREFERENCE_CONFIG_KEYS[key]
        ),
        value: serializeInterfacePreferenceValue(value)
    };
}
