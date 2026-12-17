// 直播间的补充资料（`bili__live_room_info`）：主播头像 / 昵称 / 粉丝数 / 认证说明。
//
// 房间列表接口不带这些字段，进观看页时按房间号请求一次。
// 失败一律静默：页面照常显示（占位头像 + 列表里的昵称），不影响播放和弹幕。

import { useCallback, useEffect, useState } from 'react';

import { commands } from '@/platform/tauri/bindings';
import { isRecord } from '@/shared/utils/record';

export type LiveRoomInfo = {
    roomId: number;
    uid: number;
    /** 0 未开播、1 直播中、2 轮播。 */
    liveStatus: number;
    uname: string | null;
    /** 主播头像地址。 */
    face: string | null;
    /** 粉丝数。 */
    fans: number | null;
    /** 认证说明，例如「xx 区 UP 主」。 */
    officialDesc: string | null;
    medalName: string | null;
};

export type LiveRoomInfoState = {
    /** 解析后的资料；还没拿到或请求失败时为 null。 */
    info: LiveRoomInfo | null;
    loading: boolean;
    /** 再请求一次。 */
    reload: () => void;
};

function toNumber(value: unknown): number | null {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

function toText(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null;
    }
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
}

/** 把命令返回的原始 JSON 收敛成合法形状；认不出对象就整个丢掉。 */
export function parseLiveRoomInfo(value: unknown): LiveRoomInfo | null {
    if (!isRecord(value)) {
        return null;
    }
    return {
        roomId: toNumber(value.roomId) ?? 0,
        uid: toNumber(value.uid) ?? 0,
        liveStatus: toNumber(value.liveStatus) ?? 0,
        uname: toText(value.uname),
        face: toText(value.face),
        fans: toNumber(value.fans),
        officialDesc: toText(value.officialDesc),
        medalName: toText(value.medalName)
    };
}

export function useLiveRoomInfo(roomId: number): LiveRoomInfoState {
    const [info, setInfo] = useState<LiveRoomInfo | null>(null);
    const [loading, setLoading] = useState(false);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!Number.isFinite(roomId) || roomId <= 0) {
            setInfo(null);
            setLoading(false);
            return;
        }
        let active = true;
        // 换房间：上一个房间的资料作废。
        setInfo(null);
        setLoading(true);
        const load = async () => {
            try {
                const next = parseLiveRoomInfo(
                    await commands.biliLiveRoomInfo(roomId)
                );
                if (active) {
                    setInfo(next);
                    setLoading(false);
                }
            } catch {
                // 静默：页面照常显示，不打扰观看。
                if (active) {
                    setInfo(null);
                    setLoading(false);
                }
            }
        };
        void load();
        return () => {
            active = false;
        };
    }, [roomId, attempt]);

    const reload = useCallback(() => {
        setAttempt((value) => value + 1);
    }, []);

    return { info, loading, reload };
}
