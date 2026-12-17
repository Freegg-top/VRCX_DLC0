// 播放器的两种全屏：
// - 网页全屏：播放器铺满应用窗口的内容区，窗口本身不动（纯布局，由 BiliPlayer 负责）；
// - 全屏：把应用窗口切成系统全屏（走 Tauri 窗口 API），同时套用网页全屏的布局。
//
// 这里只管「窗口全屏」这一半：进入 / 退出、窗口被别的途径退出全屏时同步状态、
// 组件卸载时还原。拿不到 Tauri 窗口 API（例如在普通浏览器里）时退回元素全屏。

import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type RefObject
} from 'react';

export type VideoFullscreenMode = 'normal' | 'web' | 'window';

type HostWindow = {
    setFullscreen: (fullscreen: boolean) => Promise<void>;
    isFullscreen: () => Promise<boolean>;
    onResized?: (handler: () => void) => Promise<() => void>;
};

async function loadHostWindow(): Promise<HostWindow | null> {
    try {
        const module = await import('@tauri-apps/api/window');
        const current = module.getCurrentWindow() as Partial<HostWindow> | null;
        if (
            typeof current?.setFullscreen !== 'function' ||
            typeof current.isFullscreen !== 'function'
        ) {
            return null;
        }
        return {
            setFullscreen: (fullscreen) =>
                (current.setFullscreen as HostWindow['setFullscreen']).call(
                    current,
                    fullscreen
                ),
            isFullscreen: () =>
                (current.isFullscreen as HostWindow['isFullscreen']).call(
                    current
                ),
            onResized: current.onResized
                ? (handler) =>
                      (
                          current.onResized as NonNullable<
                              HostWindow['onResized']
                          >
                      ).call(current, handler)
                : undefined
        };
    } catch {
        return null;
    }
}

export type VideoFullscreen = {
    mode: VideoFullscreenMode;
    /** 布局是否要铺满窗口（网页全屏与窗口全屏都是）。 */
    layoutFullscreen: boolean;
    toggleWebFullscreen: () => void;
    toggleWindowFullscreen: () => void;
    /** Esc：先退窗口全屏，再退网页全屏；普通状态下什么也不做。 */
    exitFullscreen: () => void;
};

export function useVideoFullscreen(
    playerRef: RefObject<HTMLElement | null>
): VideoFullscreen {
    const [mode, setModeState] = useState<VideoFullscreenMode>('normal');
    const modeRef = useRef<VideoFullscreenMode>('normal');
    // 退出窗口全屏后回到哪种布局（进入窗口全屏之前的状态）。
    const returnModeRef = useRef<'normal' | 'web'>('normal');
    const hostRef = useRef<HostWindow | null>(null);
    const requestRef = useRef(0);

    const setMode = useCallback((next: VideoFullscreenMode) => {
        modeRef.current = next;
        setModeState(next);
    }, []);

    const releaseWindow = useCallback(() => {
        const host = hostRef.current;
        hostRef.current = null;
        if (host) {
            void host.setFullscreen(false).catch(() => undefined);
        }
        if (document.fullscreenElement) {
            void document.exitFullscreen().catch(() => undefined);
        }
    }, []);

    const leaveWindowFullscreen = useCallback(() => {
        // 作废还在路上的进入请求。
        requestRef.current++;
        releaseWindow();
        setMode(returnModeRef.current);
    }, [releaseWindow, setMode]);

    const enterWindowFullscreen = useCallback(async () => {
        const request = ++requestRef.current;
        const host = await loadHostWindow();
        if (host) {
            try {
                await host.setFullscreen(true);
                // 组件卸载后 ref 会被置空：此时要把窗口还原回去。
                if (request !== requestRef.current || !playerRef.current) {
                    // 请求期间用户已经退出或组件已卸载：把窗口还原回去。
                    void host.setFullscreen(false).catch(() => undefined);
                    return;
                }
                hostRef.current = host;
                setMode('window');
                return;
            } catch {
                // 窗口 API 失败：退回元素全屏。
            }
        }
        const element = playerRef.current;
        if (!element || typeof element.requestFullscreen !== 'function') {
            return;
        }
        try {
            await element.requestFullscreen();
            if (request !== requestRef.current || !playerRef.current) {
                if (document.fullscreenElement) {
                    void document.exitFullscreen().catch(() => undefined);
                }
                return;
            }
            setMode('window');
        } catch {
            // 用户拒绝或环境不支持：保持原样。
        }
    }, [playerRef, setMode]);

    const toggleWebFullscreen = useCallback(() => {
        if (modeRef.current === 'window') {
            // 窗口全屏下布局本来就是铺满的：点「网页全屏」等于退出窗口全屏，回到普通布局。
            requestRef.current++;
            releaseWindow();
            setMode('normal');
            return;
        }
        // 窗口全屏的请求还在路上时改点「网页全屏」：作废那个请求，别让它随后把窗口切走。
        requestRef.current++;
        setMode(modeRef.current === 'web' ? 'normal' : 'web');
    }, [releaseWindow, setMode]);

    const toggleWindowFullscreen = useCallback(() => {
        if (modeRef.current === 'window') {
            leaveWindowFullscreen();
            return;
        }
        returnModeRef.current = modeRef.current;
        void enterWindowFullscreen();
    }, [enterWindowFullscreen, leaveWindowFullscreen]);

    const exitFullscreen = useCallback(() => {
        if (modeRef.current === 'window') {
            leaveWindowFullscreen();
        } else if (modeRef.current === 'web') {
            setMode('normal');
        }
    }, [leaveWindowFullscreen, setMode]);

    // 窗口全屏期间：窗口被别的途径（系统快捷键、任务栏等）退出全屏时同步回来。
    useEffect(() => {
        if (mode !== 'window') {
            return;
        }
        const host = hostRef.current;
        if (!host) {
            return;
        }
        let active = true;
        let unlisten: (() => void) | null = null;
        const sync = () => {
            void host
                .isFullscreen()
                .then((fullscreen) => {
                    if (
                        active &&
                        !fullscreen &&
                        modeRef.current === 'window' &&
                        hostRef.current === host
                    ) {
                        hostRef.current = null;
                        setMode(returnModeRef.current);
                    }
                })
                .catch(() => undefined);
        };
        if (host.onResized) {
            void host
                .onResized(sync)
                .then((dispose) => {
                    if (active) {
                        unlisten = dispose;
                    } else {
                        void Promise.resolve(dispose()).catch(() => undefined);
                    }
                })
                .catch(() => undefined);
        }
        window.addEventListener('focus', sync);
        document.addEventListener('visibilitychange', sync);
        return () => {
            active = false;
            if (unlisten) {
                // 取消订阅也是异步的，失败不该冒泡成未处理的异常。
                void Promise.resolve(unlisten()).catch(() => undefined);
            }
            window.removeEventListener('focus', sync);
            document.removeEventListener('visibilitychange', sync);
        };
    }, [mode, setMode]);

    // 元素全屏（退路）：浏览器退出全屏时同步回来。
    useEffect(() => {
        const onChange = () => {
            if (
                modeRef.current === 'window' &&
                !hostRef.current &&
                !document.fullscreenElement
            ) {
                setMode(returnModeRef.current);
            }
        };
        document.addEventListener('fullscreenchange', onChange);
        return () => {
            document.removeEventListener('fullscreenchange', onChange);
        };
    }, [setMode]);

    // 离开窗口全屏（退出、被系统切回普通窗口、组件卸载 / 弹窗关闭）时确保窗口还原。
    useEffect(() => {
        if (mode !== 'window') {
            return;
        }
        return () => {
            releaseWindow();
        };
    }, [mode, releaseWindow]);

    return {
        mode,
        layoutFullscreen: mode !== 'normal',
        toggleWebFullscreen,
        toggleWindowFullscreen,
        exitFullscreen
    };
}
