// 播放核心对外的状态与动作形状。界面只认这里，`<audio>` 的细节都藏在 store 里。

import type { LyricLine, NeteaseTrack, SongLevel } from '../client/types';

/** 播放模式：列表循环 / 单曲循环 / 随机。 */
export type PlayMode = 'loop' | 'one' | 'shuffle';

/**
 * 队列里的一条记录：一首歌 + 这条记录自己的 id。
 *
 * 同一首歌可以在队列里出现多次，所以记录 id 不能用歌曲 id；也不能用位置
 * （拖拽排序后位置就变了）。`uid` 在入队时生成，之后跟着这条记录走，排序、删除都不变。
 */
export type NeteaseQueueItem = NeteaseTrack & {
    /** 队列记录 id：队列内唯一。 */
    uid: string;
};

export type NeteasePlayerState = {
    /** 播放队列（顺序即列表顺序）。 */
    queue: NeteaseQueueItem[];
    /** 当前歌曲在队列里的位置；-1 表示没有。 */
    index: number;
    current: NeteaseTrack | null;
    playing: boolean;
    /** 正在取播放地址或缓冲中。 */
    loading: boolean;
    positionMs: number;
    durationMs: number;
    mode: PlayMode;
    /** 0–100。 */
    volume: number;
    muted: boolean;
    level: SongLevel;
    /** 当前这首歌的歌词；没取到 / 失败时为 null。 */
    lyrics: LyricLine[] | null;
    lyricsLoading: boolean;
    /**
     * 当前这首歌拿不到播放地址时的原因（已经是可以直接显示的文字）。
     * 自动跳到下一首时保留到下一首真正开始播为止，连续失败停下来后一直留着。
     */
    error: string | null;
    /**
     * 当前这首歌只有试听片段时的可播范围（毫秒）；能完整播放 / 没有地址时为 null。
     * 「一起听」遇到 VIP 专属歌曲时靠它判断是不是只能试听。
     */
    trial: { startMs: number; endMs: number } | null;
    /** 最近播放：最多 100 首，同一首歌只保留最新一条。 */
    recent: NeteaseTrack[];
};

export type NeteasePlayerActions = {
    /** 把这个列表作为新的播放队列，并从 `index` 开始播放。 */
    playTracks(tracks: NeteaseTrack[], index: number): void;
    /**
     * 把这些歌追加到当前播放列表末尾（每条都生成新的记录 id），然后立刻播放
     * 其中第一条（视为用户主动播放）。播放列表原本为空时等同于 `playTracks`。
     */
    playNow(tracks: NeteaseTrack[]): void;
    playNext(): void;
    playPrevious(): void;
    togglePlay(): void;
    play(): void;
    pause(): void;
    seekTo(positionMs: number): void;
    setVolume(volume: number): void;
    setMuted(muted: boolean): void;
    setMode(mode: PlayMode): void;
    cycleMode(): void;
    /** 插到当前歌曲后面。 */
    queueAddNext(tracks: NeteaseTrack[]): void;
    queueAppend(tracks: NeteaseTrack[]): void;
    queueRemove(index: number): void;
    /** 把记录 `uid` 挪到记录 `overUid` 的位置上（拖拽排序用）。 */
    queueMove(uid: string, overUid: string): void;
    /**
     * 用 `items` 整体替换队列，并把当前歌曲定在 `currentIndex`（「一起听」同步用）。
     *
     * 每条记录自带的 `uid` 原样保留（缺的 / 重复的补新的）；`currentIndex` 越界时夹到有效范围，
     * 空队列时为 -1。`currentIndex` 指的还是替换前那条记录时只换队列和下标：
     * 不换源、不暂停、不重置加载令牌、不动播放位置；不是同一条记录时从这条记录开始播放。
     */
    queueReplace(items: NeteaseQueueItem[], currentIndex: number): void;
    queueClear(): void;
    setLevel(level: SongLevel): void;
};

export type NeteasePlayerStore = NeteasePlayerState & NeteasePlayerActions;
