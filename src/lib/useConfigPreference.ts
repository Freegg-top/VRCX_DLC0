import { useCallback, useEffect, useState } from 'react';

import configRepository from '@/repositories/configRepository';
import {
    onPreferenceChanged,
    publishPreferenceChanged
} from '@/shared/events/preferenceEvents';

/**
 * 机器级偏好（不跟随账号）的读写入口。
 *
 * 这些键不进 `preferencesStore`（那里只放启动时一次性水合的快照），
 * 而是直接落 `configRepository`，写回后广播 `vrcx:preference-changed`，
 * 让已挂载的功能组件即时跟随。键名带不带 `VRCX_` 前缀都指向同一行配置。
 */

export type ConfigBoolPreferenceSetter = (value: boolean) => void;

export function loadConfigBool(key: string, defaultValue: boolean) {
    return configRepository.getBool(key, defaultValue);
}

export function setConfigBoolPreference(key: string, value: boolean) {
    publishPreferenceChanged(key, value);
    return configRepository.setBool(key, value);
}

export function useConfigBoolPreference(
    key: string,
    defaultValue: boolean
): [boolean, ConfigBoolPreferenceSetter] {
    const [value, setValue] = useState(defaultValue);

    useEffect(() => {
        let active = true;
        loadConfigBool(key, defaultValue)
            .then((next) => {
                if (active) {
                    setValue(next);
                }
            })
            .catch((error) => {
                console.debug(
                    '[config-preference] read preference failed:',
                    error
                );
            });
        const unsubscribe = onPreferenceChanged(key, (next) => {
            if (active && typeof next === 'boolean') {
                setValue(next);
            }
        });
        return () => {
            active = false;
            unsubscribe();
        };
    }, [defaultValue, key]);

    const setPreference = useCallback(
        (next: boolean) => {
            setValue(next);
            void setConfigBoolPreference(key, next).catch((error) => {
                console.debug(
                    '[config-preference] save preference failed:',
                    error
                );
            });
        },
        [key]
    );

    return [value, setPreference];
}

export type ConfigFloatPreferenceSetter = (value: number) => void;

export function loadConfigFloat(key: string, defaultValue: number) {
    return configRepository.getFloat(key, defaultValue);
}

export function setConfigFloatPreference(key: string, value: number) {
    publishPreferenceChanged(key, value);
    return configRepository.setFloat(key, value);
}

export function useConfigFloatPreference(
    key: string,
    defaultValue: number
): [number, ConfigFloatPreferenceSetter] {
    const [value, setValue] = useState(defaultValue);

    useEffect(() => {
        let active = true;
        loadConfigFloat(key, defaultValue)
            .then((next) => {
                if (active) {
                    setValue(next);
                }
            })
            .catch((error) => {
                console.debug(
                    '[config-preference] read preference failed:',
                    error
                );
            });
        const unsubscribe = onPreferenceChanged(key, (next) => {
            if (active && typeof next === 'number') {
                setValue(next);
            }
        });
        return () => {
            active = false;
            unsubscribe();
        };
    }, [defaultValue, key]);

    const setPreference = useCallback(
        (next: number) => {
            setValue(next);
            void setConfigFloatPreference(key, next).catch((error) => {
                console.debug(
                    '[config-preference] save preference failed:',
                    error
                );
            });
        },
        [key]
    );

    return [value, setPreference];
}
