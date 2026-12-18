// 软件自己（网易云音乐）正在播放的歌曲：给底栏的「正在播放」用的桥。
//
// 底栏在 `components/` 下，按分层约定不能直接引用 `features/`，所以由播放器那一侧
// 把歌曲信息、播放状态和控制动作写到这里，底栏只读这一个 store。
// 不依赖任何界面组件，也不会发起网络请求。

import { create } from 'zustand';

export type LocalNowPlayingTrack = {
    title: string;
    artist: string;
    /** 封面地址；没有就为 null */
    cover: string | null;
};

/** 底栏上的快捷操作：由播放器提供实现。 */
export type LocalNowPlayingApi = {
    /** 播放 / 暂停 */
    toggle: () => void;
    next: () => void;
    previous: () => void;
    /** 打开播放器所在的页面（网易云音乐） */
    open: () => void;
};

type LocalNowPlayingState = {
    /** 当前歌曲；null 表示软件里没有在播的歌（底栏不显示本软件的播放项） */
    track: LocalNowPlayingTrack | null;
    playing: boolean;
    positionMs: number;
    durationMs: number;
    api: LocalNowPlayingApi | null;
    setTrack: (track: LocalNowPlayingTrack | null) => void;
    setPlaying: (playing: boolean) => void;
    setProgress: (positionMs: number, durationMs: number) => void;
    setApi: (api: LocalNowPlayingApi | null) => void;
};

export const useLocalNowPlayingStore = create<LocalNowPlayingState>((set) => ({
    track: null,
    playing: false,
    positionMs: 0,
    durationMs: 0,
    api: null,
    setTrack(track) {
        set({ track });
    },
    setPlaying(playing) {
        set({ playing });
    },
    setProgress(positionMs, durationMs) {
        set({ positionMs, durationMs });
    },
    setApi(api) {
        set({ api });
    }
}));
