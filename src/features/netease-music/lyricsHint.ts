// 歌词入口的引导动效：用户第一次打开歌词页之后就不再提示。
//
// 标记存在本地存储里（键名沿用播放器的 `VRCX_0_` 前缀风格）。
// 播放条和歌词页通过这个很小的 store 同步：歌词页一挂载就写标记，播放条立刻收掉动效，
// 不用等下一次启动。

import { create } from 'zustand';

import { readStoredText, writeStoredText } from '@/lib/browserStorage';

export const LYRICS_HINT_SEEN_KEY = 'VRCX_0_LyricsHintSeen';

function readSeen(): boolean {
    try {
        return readStoredText(LYRICS_HINT_SEEN_KEY) === '1';
    } catch {
        return false;
    }
}

function writeSeen(): void {
    try {
        writeStoredText(LYRICS_HINT_SEEN_KEY, '1');
    } catch {
        // 存储不可用：本次运行里照样按「已看过」处理，只是不跨启动记住
    }
}

type LyricsHintState = {
    /** 用户是否已经打开过歌词页。 */
    seen: boolean;
    markSeen: () => void;
};

export const useLyricsHint = create<LyricsHintState>()((set) => ({
    seen: readSeen(),
    markSeen() {
        writeSeen();
        set({ seen: true });
    }
}));
