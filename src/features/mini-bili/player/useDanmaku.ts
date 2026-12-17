// 按 cid 拉弹幕（`bili__danmaku`），失败不打扰播放：面板里给一个「重新加载」。

import { useCallback, useEffect, useState } from 'react';

import { commands } from '@/platform/tauri/bindings';

import { normalizeDanmakuItems, type DanmakuItem } from './danmakuEngine';

export type DanmakuLoad = {
    items: DanmakuItem[];
    loading: boolean;
    failed: boolean;
    reload: () => void;
};

const IDLE: Omit<DanmakuLoad, 'reload'> = {
    items: [],
    loading: false,
    failed: false
};

export function useDanmakuItems(cid: number | null | undefined): DanmakuLoad {
    const [state, setState] = useState(IDLE);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (
            cid === null ||
            cid === undefined ||
            !Number.isFinite(cid) ||
            cid <= 0
        ) {
            setState(IDLE);
            return;
        }
        let active = true;
        setState({ items: [], loading: true, failed: false });
        const load = async () => {
            try {
                const result = await commands.biliDanmaku(cid);
                if (active) {
                    setState({
                        items: normalizeDanmakuItems(result),
                        loading: false,
                        failed: false
                    });
                }
            } catch {
                if (active) {
                    setState({ items: [], loading: false, failed: true });
                }
            }
        };
        void load();
        return () => {
            active = false;
        };
    }, [cid, attempt]);

    const reload = useCallback(() => {
        setAttempt((previous) => previous + 1);
    }, []);

    return { ...state, reload };
}
