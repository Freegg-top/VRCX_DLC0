import { useEffect, useState } from 'react';

import configRepository from '@/repositories/configRepository';
import {
    onPreferenceChanged,
    publishPreferenceChanged
} from '@/shared/events/preferenceEvents';

import type { UpdateSource } from './updateSource';

/**
 * 下载源上次**实测**的下载速度（bytes/s）。
 *
 * 下载完成时由 `updateInstallService` 用「总字节 ÷ 耗时」算出来并落库
 * （DB 键 `config:vrcx_updatesourcespeed_<源>`）。下载源文案里的预计时间只认真实
 * 测量值：没有记录就不显示时间。
 */
export const UPDATE_SOURCE_SPEED_CONFIG_KEY_PREFIX = 'updateSourceSpeed_';

export function updateSourceSpeedConfigKey(source: UpdateSource): string {
    return `${UPDATE_SOURCE_SPEED_CONFIG_KEY_PREFIX}${source}`;
}

export type UpdateSourceSpeeds = Record<UpdateSource, number | null>;

const NO_MEASURED_SPEEDS: UpdateSourceSpeeds = { s3: null, github: null };

export function normalizeUpdateSourceSpeed(value: unknown): number | null {
    const parsed =
        typeof value === 'number'
            ? value
            : Number.parseFloat(String(value ?? '').trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export async function loadUpdateSourceSpeed(
    source: UpdateSource
): Promise<number | null> {
    try {
        return normalizeUpdateSourceSpeed(
            await configRepository.getString(
                updateSourceSpeedConfigKey(source),
                ''
            )
        );
    } catch (error) {
        console.debug('[update-source-speed] read preference failed:', error);
        return null;
    }
}

/** 先落库、再广播，让下载源文案在下次下载完成后刷新。 */
export async function saveUpdateSourceSpeed(
    source: UpdateSource,
    bytesPerSecond: number
): Promise<void> {
    const speed = normalizeUpdateSourceSpeed(bytesPerSecond);
    if (speed === null) {
        return;
    }
    const key = updateSourceSpeedConfigKey(source);
    await configRepository.setString(key, String(Math.round(speed)));
    publishPreferenceChanged(key, speed);
}

export function useUpdateSourceSpeeds(): UpdateSourceSpeeds {
    const [speeds, setSpeeds] =
        useState<UpdateSourceSpeeds>(NO_MEASURED_SPEEDS);

    useEffect(() => {
        let active = true;
        const reload = () => {
            void Promise.all([
                loadUpdateSourceSpeed('s3'),
                loadUpdateSourceSpeed('github')
            ])
                .then(([s3, github]) => {
                    if (active) {
                        setSpeeds({ s3, github });
                    }
                })
                .catch((error: unknown) => {
                    console.debug(
                        '[update-source-speed] read preference failed:',
                        error
                    );
                });
        };

        reload();
        const unsubscribe = onPreferenceChanged(
            [
                updateSourceSpeedConfigKey('s3'),
                updateSourceSpeedConfigKey('github')
            ],
            reload
        );
        return () => {
            active = false;
            unsubscribe();
        };
    }, []);

    return speeds;
}
