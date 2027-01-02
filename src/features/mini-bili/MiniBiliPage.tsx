// 小B站页面（路由 `/mini-bili`）。
// 自动暂停时直接卸载整个会话视图（播放器、弹幕订阅、列表与在途结果随组件释放），
// 只在退出卸载时暂存极小的位置引用，退出 VRChat 后恢复原来的页签 / 详情位置。

import { useEffect, useRef, useState } from 'react';

import { MediaAutoPausedPlaceholder } from '@/features/media-auto-pause/MediaAutoPausedPlaceholder';
import { useIsMediaAutoPaused } from '@/features/media-auto-pause/mediaAutoPauseStore';

import {
    clearMiniBiliPauseSnapshot,
    consumeMiniBiliPauseSnapshot,
    isBiliAutoPauseActiveNow,
    saveMiniBiliPauseSnapshot,
    type MiniBiliRestorableView
} from './miniBiliPauseSnapshot';
import { MiniBiliView } from './MiniBiliView';

function MiniBiliSessionPage() {
    // 该组件在自动暂停期间卸载、解除暂停后重新挂载，因此只在这里取一次暂存位置。
    const [initialView] = useState<MiniBiliRestorableView | null>(() =>
        consumeMiniBiliPauseSnapshot()
    );
    const latestViewRef = useRef<MiniBiliRestorableView | null>(initialView);

    useEffect(() => {
        return () => {
            if (isBiliAutoPauseActiveNow() && latestViewRef.current) {
                saveMiniBiliPauseSnapshot(latestViewRef.current);
            }
        };
    }, []);

    return (
        <MiniBiliView
            initialView={initialView}
            onViewChange={(view) => {
                latestViewRef.current = view;
            }}
        />
    );
}

export function MiniBiliPage() {
    const isPaused = useIsMediaAutoPaused('bili');

    // 整个路由页卸载（离开页面）时丢弃暂存的恢复位置，避免以后再打开时恢复过期的视频。
    useEffect(() => {
        return () => {
            clearMiniBiliPauseSnapshot();
        };
    }, []);

    if (isPaused) {
        return <MediaAutoPausedPlaceholder target="bili" />;
    }

    return <MiniBiliSessionPage />;
}

export default MiniBiliPage;
