import { useEffect } from 'react';
import { create } from 'zustand';

import configRepository from '@/repositories/configRepository';
import {
    normalizePreferenceKey,
    onPreferenceChanged,
    publishPreferenceChanged
} from '@/shared/events/preferenceEvents';
import { useRuntimeStore } from '@/state/runtimeStore';

export const MEDIA_AUTO_PAUSE_CONFIG_KEY = 'VRCX_pauseMediaOnVrchat';
export const MEDIA_BACKGROUND_PLAYBACK_CONFIG_KEY =
    'VRCX_mediaBackgroundPlayback';

export const DEFAULT_MEDIA_AUTO_PAUSE_ENABLED = true;
export const DEFAULT_MEDIA_BACKGROUND_PLAYBACK = false;

export type MediaPauseTarget = 'bili' | 'netease';

type MediaAutoPauseState = {
    /** 玩 VRChat 时自动暂停 B 站和网易云（默认开启）。 */
    autoPauseEnabled: boolean;
    /** 后台播放：开启后即使 VRChat 在运行也继续播放（默认关闭）。 */
    backgroundPlayback: boolean;
    loaded: boolean;
    /** 网易云被自动暂停前正在播放：恢复后提示「已恢复」并提供播放按钮。 */
    neteaseResumeNotice: boolean;
    /** 「立即恢复」只对本次游戏会话有效，不改「后台播放」开关。 */
    sessionResumed: Record<MediaPauseTarget, boolean>;
    hydrate(): Promise<void>;
    setAutoPauseEnabled(value: boolean): void;
    setBackgroundPlayback(value: boolean): void;
    resumeForSession(target: MediaPauseTarget): void;
    clearSessionResumed(): void;
    setNeteaseResumeNotice(value: boolean): void;
};

let loadPromise: Promise<void> | null = null;
let stopPreferenceSubscription: (() => void) | null = null;
let generation = 0;

async function persistBool(key: string, value: boolean): Promise<void> {
    publishPreferenceChanged(key, value);
    await configRepository.setBool(key, value);
}

function ensurePreferenceSubscription(): void {
    if (stopPreferenceSubscription) {
        return;
    }
    stopPreferenceSubscription = onPreferenceChanged(
        [MEDIA_AUTO_PAUSE_CONFIG_KEY, MEDIA_BACKGROUND_PLAYBACK_CONFIG_KEY],
        (value, detail) => {
            if (typeof value !== 'boolean') {
                return;
            }
            const normalizedKey = detail.normalizedKey ?? '';
            if (
                normalizedKey ===
                normalizePreferenceKey(MEDIA_AUTO_PAUSE_CONFIG_KEY)
            ) {
                useMediaAutoPauseStore.setState({
                    autoPauseEnabled: value,
                    ...(value
                        ? {}
                        : { sessionResumed: { bili: false, netease: false } })
                });
            } else if (
                normalizedKey ===
                normalizePreferenceKey(MEDIA_BACKGROUND_PLAYBACK_CONFIG_KEY)
            ) {
                useMediaAutoPauseStore.setState({
                    backgroundPlayback: value,
                    ...(value
                        ? {}
                        : { sessionResumed: { bili: false, netease: false } })
                });
            }
        }
    );
}

export const useMediaAutoPauseStore = create<MediaAutoPauseState>(
    (set, get) => ({
        autoPauseEnabled: DEFAULT_MEDIA_AUTO_PAUSE_ENABLED,
        backgroundPlayback: DEFAULT_MEDIA_BACKGROUND_PLAYBACK,
        loaded: false,
        neteaseResumeNotice: false,
        sessionResumed: { bili: false, netease: false },

        hydrate() {
            if (get().loaded) {
                ensurePreferenceSubscription();
                return Promise.resolve();
            }
            if (loadPromise) {
                return loadPromise;
            }
            const currentGeneration = generation;
            loadPromise = Promise.all([
                configRepository.getBool(
                    MEDIA_AUTO_PAUSE_CONFIG_KEY,
                    DEFAULT_MEDIA_AUTO_PAUSE_ENABLED
                ),
                configRepository.getBool(
                    MEDIA_BACKGROUND_PLAYBACK_CONFIG_KEY,
                    DEFAULT_MEDIA_BACKGROUND_PLAYBACK
                )
            ])
                .then(([autoPauseEnabled, backgroundPlayback]) => {
                    if (currentGeneration !== generation) {
                        return;
                    }
                    set({ autoPauseEnabled, backgroundPlayback, loaded: true });
                    ensurePreferenceSubscription();
                })
                .catch(() => {
                    // 配置读取失败（例如纯浏览器预览）时按默认开关继续工作。
                    if (currentGeneration === generation) {
                        set({ loaded: true });
                    }
                })
                .finally(() => {
                    loadPromise = null;
                });
            return loadPromise;
        },

        setAutoPauseEnabled(value) {
            const previous = get().autoPauseEnabled;
            set({
                autoPauseEnabled: value,
                ...(!value
                    ? { sessionResumed: { bili: false, netease: false } }
                    : {})
            });
            void persistBool(MEDIA_AUTO_PAUSE_CONFIG_KEY, value).catch(() => {
                set({ autoPauseEnabled: previous });
            });
        },

        setBackgroundPlayback(value) {
            const previous = get().backgroundPlayback;
            set({
                backgroundPlayback: value,
                ...(value
                    ? {}
                    : { sessionResumed: { bili: false, netease: false } })
            });
            void persistBool(MEDIA_BACKGROUND_PLAYBACK_CONFIG_KEY, value).catch(
                () => {
                    set({ backgroundPlayback: previous });
                }
            );
        },

        resumeForSession(target) {
            set((state) => ({
                sessionResumed: { ...state.sessionResumed, [target]: true }
            }));
        },

        clearSessionResumed() {
            set({ sessionResumed: { bili: false, netease: false } });
        },

        setNeteaseResumeNotice(value) {
            set({ neteaseResumeNotice: value });
        }
    })
);

/** 两个媒体页面与全局宿主共用：VRChat 运行 + 自动暂停开启 + 未开后台播放 + 本次未手动恢复。 */
export function useIsMediaAutoPaused(target: MediaPauseTarget): boolean {
    const hydrate = useMediaAutoPauseStore((state) => state.hydrate);
    const loaded = useMediaAutoPauseStore((state) => state.loaded);
    const autoPauseEnabled = useMediaAutoPauseStore(
        (state) => state.autoPauseEnabled
    );
    const backgroundPlayback = useMediaAutoPauseStore(
        (state) => state.backgroundPlayback
    );
    const sessionResumed = useMediaAutoPauseStore(
        (state) => state.sessionResumed[target]
    );
    const isGameRunning = useRuntimeStore(
        (state) => state.gameState.isGameRunning === true
    );

    useEffect(() => {
        void hydrate();
    }, [hydrate]);

    if (!isGameRunning) {
        return false;
    }
    // 设置尚未读完时先按「自动暂停」占位，避免游戏已在运行时先挂载重页面并发出第一批请求。
    if (!loaded) {
        return true;
    }
    return autoPauseEnabled && !backgroundPlayback && !sessionResumed;
}

/** 仅测试用：清空内存态与在途加载令牌，不读写配置。 */
export function resetMediaAutoPauseForTests(): void {
    generation += 1;
    loadPromise = null;
    stopPreferenceSubscription?.();
    stopPreferenceSubscription = null;
    useMediaAutoPauseStore.setState({
        autoPauseEnabled: DEFAULT_MEDIA_AUTO_PAUSE_ENABLED,
        backgroundPlayback: DEFAULT_MEDIA_BACKGROUND_PLAYBACK,
        loaded: false,
        neteaseResumeNotice: false,
        sessionResumed: { bili: false, netease: false }
    });
}
