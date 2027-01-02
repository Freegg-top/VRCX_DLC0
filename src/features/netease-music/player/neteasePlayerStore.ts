// 网易云播放核心：队列、取播放地址、驱动 `<audio>`、歌词、预取、持久化都在这里。
//
// 界面（播放条 / 队列面板 / 歌词页）只读 `useNeteasePlayer()` 的状态、直接调它的动作；
// `<audio>` 元素由 `NeteasePlayerHost` 创建后交给这里（`attachNeteasePlayerAudio`），
// 换源、试听片段、播完换歌这些事都在这里按事件推进。

import { create } from 'zustand';

import i18n from '@/services/i18nService';

import { fetchLyricLines, fetchSongUrl } from '../client/neteaseClient';
import type {
    LyricLine,
    NeteaseTrack,
    SongLevel,
    SongUrl
} from '../client/types';
import {
    DEFAULT_PLAYER_LEVEL,
    DEFAULT_PLAYER_VOLUME,
    RECENT_LIMIT,
    readPersistedPlayerState,
    writePersistedLevel,
    writePersistedMode,
    writePersistedMuted,
    writePersistedPosition,
    writePersistedQueue,
    writePersistedRecent,
    writePersistedVolume
} from './playerStorage';
import type {
    NeteasePlayerState,
    NeteasePlayerStore,
    PlayMode
} from './playerTypes';
import { newQueueItems, toQueueItems } from './queueUid';

/** 连续这么多首都拿不到播放地址就停下来，别一直往下跳。 */
const MAX_CONSECUTIVE_FAILURES = 5;
/** 播放到还剩这么多毫秒时，预取下一首的播放地址。 */
const PREFETCH_REMAINING_MS = 5000;
/** 播放地址缓存上限（按「音质 + 歌曲 id」记）。 */
const URL_CACHE_LIMIT = 50;
/** 歌词缓存上限（按歌曲 id 记）。 */
const LYRIC_CACHE_LIMIT = 100;
/** 播放位置每变化这么多毫秒才写一次本地存储。 */
const POSITION_WRITE_STEP_MS = 1000;

const MODE_CYCLE: readonly PlayMode[] = ['loop', 'one', 'shuffle'];

const TEXT_KEYS = {
    vip: 'view.netease_client.player_error_vip',
    copyright: 'view.netease_client.player_error_copyright',
    unknown: 'view.netease_client.player_error_unknown',
    clickToPlay: 'view.netease_client.player_click_to_play'
} as const;

type TrialRange = { startMs: number; endMs: number };

/** 不属于界面状态、只给播放逻辑自己用的东西。 */
type Engine = {
    audio: HTMLAudioElement | null;
    /** 每次换歌 +1：过期的取地址 / 播放结果回来时靠它丢弃。 */
    loadToken: number;
    /** 每次调用 `play()` +1，用户暂停 / 换源时作废在途的播放结果。 */
    playSeq: number;
    /** 正在换源：期间的 pause / timeupdate / ended 事件都不算数。 */
    switching: boolean;
    /** 当前这首歌的播放地址还在取（取回来之前不重复发起加载）。 */
    loading: boolean;
    /** 用户想不想播（换源期间的 pause 事件不可靠，用它兜底）。 */
    wantPlaying: boolean;
    /** 已经交给 `<audio>` 的播放地址；空串表示当前没有可播的源。 */
    src: string;
    /** 加载完成后要跳到的位置（恢复队列、试听起点）。 */
    pendingSeekMs: number | null;
    /** 试听片段的范围。 */
    trial: TrialRange | null;
    /** 连续拿不到播放地址的次数。 */
    failCount: number;
    /** 这首歌已经预取过下一首。 */
    prefetched: boolean;
    /** 玩 VRChat 自动暂停期间：禁止任何路径重新开始播放 / 取地址 / 预取。 */
    suspended: boolean;
    /** 歌词请求代次：暂停时 +1，让在途歌词结果直接丢弃，不写缓存。 */
    lyricToken: number;
    /** 随机模式的播放顺序（队列下标），当前这首在 `shufflePos`。 */
    shuffleOrder: number[];
    shufflePos: number;
    urlCache: Map<string, SongUrl>;
    urlPending: Map<string, Promise<SongUrl>>;
    lyricCache: Map<number, LyricLine[]>;
};

function createEngine(): Engine {
    return {
        audio: null,
        loadToken: 0,
        playSeq: 0,
        switching: false,
        loading: false,
        wantPlaying: false,
        src: '',
        pendingSeekMs: null,
        trial: null,
        failCount: 0,
        prefetched: false,
        suspended: false,
        lyricToken: 0,
        shuffleOrder: [],
        shufflePos: 0,
        urlCache: new Map(),
        urlPending: new Map(),
        lyricCache: new Map()
    };
}

const engine = createEngine();

function clamp(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) {
        return min;
    }
    return Math.min(max, Math.max(min, value));
}

/** 元素还没准备好 / 环境不支持时静默跳过，不因为一次赋值让播放流程断掉。 */
function safeCall(run: () => void): void {
    try {
        run();
    } catch {
        // 忽略
    }
}

function text(key: string): string {
    return String(i18n.t(key));
}

function unavailableText(reason: SongUrl['reason']): string {
    if (reason === 'vip') {
        return text(TEXT_KEYS.vip);
    }
    if (reason === 'copyright') {
        return text(TEXT_KEYS.copyright);
    }
    return text(TEXT_KEYS.unknown);
}

function trialRange(freeTrial: SongUrl['freeTrial']): TrialRange | null {
    if (!freeTrial) {
        return null;
    }
    const startMs = Math.max(0, Math.floor(freeTrial.startMs));
    const endMs = Math.floor(freeTrial.endMs);
    return endMs > startMs ? { startMs, endMs } : null;
}

/** 元素上的地址是不是当前这一首的（过滤掉换源前后的过期事件）。 */
function srcMatches(audio: HTMLMediaElement): boolean {
    return (
        engine.src !== '' && (audio.getAttribute('src') ?? '') === engine.src
    );
}

function mediaDurationMs(audio: HTMLMediaElement, fallback: number): number {
    const duration = audio.duration;
    return typeof duration === 'number' &&
        Number.isFinite(duration) &&
        duration > 0
        ? Math.round(duration * 1000)
        : fallback;
}

function applyVolume(): void {
    const audio = engine.audio;
    if (!audio) {
        return;
    }
    const { volume, muted } = useNeteasePlayer.getState();
    safeCall(() => {
        audio.volume = clamp(volume, 0, 100) / 100;
    });
    safeCall(() => {
        audio.muted = muted;
    });
}

function applyPendingSeek(): void {
    const audio = engine.audio;
    const pending = engine.pendingSeekMs;
    if (!audio || pending === null || pending <= 0) {
        return;
    }
    safeCall(() => {
        audio.currentTime = pending / 1000;
    });
}

/** 把 `<audio>` 停下来并摘掉地址：当前这首歌不再可播（清空队列、删掉当前歌、连续失败）。 */
function detachAudio(): void {
    const audio = engine.audio;
    engine.src = '';
    engine.trial = null;
    engine.pendingSeekMs = null;
    engine.loading = false;
    engine.playSeq += 1;
    if (!audio) {
        return;
    }
    // 自己调 pause() 触发的 pause 事件不算「用户暂停」
    engine.switching = true;
    safeCall(() => audio.pause());
    safeCall(() => {
        audio.removeAttribute('src');
        audio.load();
    });
    engine.switching = false;
}

function shuffledIndices(length: number): number[] {
    const order = Array.from({ length }, (_, index) => index);
    for (let index = order.length - 1; index > 0; index -= 1) {
        const target = Math.floor(Math.random() * (index + 1));
        [order[index], order[target]] = [order[target], order[index]];
    }
    return order;
}

/** 让随机顺序从当前这首开始：当前歌排第一，其余随机。 */
function syncShuffleOrder(currentIndex: number, queueLength: number): void {
    const rest = shuffledIndices(queueLength).filter(
        (index) => index !== currentIndex
    );
    engine.shuffleOrder =
        currentIndex >= 0 && currentIndex < queueLength
            ? [currentIndex, ...rest]
            : rest;
    engine.shufflePos = 0;
}

/** 把 `from` 位置的记录挪到 `to` 位置（和 `@dnd-kit/sortable` 的 `arrayMove` 同一套语义）。 */
function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    return next;
}

/**
 * 队列结构或播放顺序变了：之前预取的那一首可能已经不是「下一首」了，
 * 把标记清掉，下一次 timeupdate 会按新的下一首重新预取。
 */
function resetPrefetch(): void {
    engine.prefetched = false;
}

type Step = { index: number; shufflePos: number };

/**
 * 下一首 / 上一首在队列里的位置；null 表示到头了（循环模式会回到另一端）。
 * 只算不动：随机模式的位置由调用方传回 `startTrack`。
 */
function stepTarget(state: NeteasePlayerState, direction: 1 | -1): Step | null {
    const { queue, index, mode } = state;
    if (queue.length === 0) {
        return null;
    }
    if (index < 0) {
        return { index: 0, shufflePos: 0 };
    }
    if (mode === 'shuffle') {
        if (engine.shuffleOrder.length !== queue.length) {
            syncShuffleOrder(index, queue.length);
        }
        const position = engine.shufflePos + direction;
        if (position < 0 || position >= engine.shuffleOrder.length) {
            return null;
        }
        return { index: engine.shuffleOrder[position], shufflePos: position };
    }
    const target = index + direction;
    if (target >= 0 && target < queue.length) {
        return { index: target, shufflePos: 0 };
    }
    if (mode === 'loop') {
        return { index: direction > 0 ? 0 : queue.length - 1, shufflePos: 0 };
    }
    return null;
}

function pushRecent(
    recent: NeteaseTrack[],
    song: NeteaseTrack
): NeteaseTrack[] {
    // 最近播放只记歌曲本身：队列记录 id（如果有）不带进去
    const track: NeteaseTrack & { uid?: string } = { ...song };
    delete track.uid;
    return [track, ...recent.filter((item) => item.id !== track.id)].slice(
        0,
        RECENT_LIMIT
    );
}

function cacheSongUrl(key: string, result: SongUrl): void {
    engine.urlCache.delete(key);
    engine.urlCache.set(key, result);
    while (engine.urlCache.size > URL_CACHE_LIMIT) {
        const oldest = engine.urlCache.keys().next().value;
        if (oldest === undefined) {
            break;
        }
        engine.urlCache.delete(oldest);
    }
}

function cacheLyrics(id: number, lines: LyricLine[]): void {
    engine.lyricCache.delete(id);
    engine.lyricCache.set(id, lines);
    while (engine.lyricCache.size > LYRIC_CACHE_LIMIT) {
        const oldest = engine.lyricCache.keys().next().value;
        if (oldest === undefined) {
            break;
        }
        engine.lyricCache.delete(oldest);
    }
}

/** 取播放地址：命中缓存直接给，预取在途的请求也复用；只缓存能播的结果。 */
function resolveSongUrl(id: number, level: SongLevel): Promise<SongUrl> {
    const key = `${level}:${id}`;
    const cached = engine.urlCache.get(key);
    if (cached) {
        engine.urlCache.delete(key);
        engine.urlCache.set(key, cached);
        return Promise.resolve(cached);
    }
    const pending = engine.urlPending.get(key);
    if (pending) {
        return pending;
    }
    const request = fetchSongUrl(id, level)
        .then((result) => {
            // 自动暂停期间地址请求仍然可能从程序侧返回：不缓存，避免恢复前又占内存。
            if (result.url && !engine.suspended) {
                cacheSongUrl(key, result);
            }
            return result;
        })
        .finally(() => {
            engine.urlPending.delete(key);
        });
    engine.urlPending.set(key, request);
    return request;
}

/** 当前歌曲的歌词：按 id 缓存；失败就当没有，不影响播放。 */
function loadLyrics(trackId: number): void {
    if (engine.suspended) {
        return;
    }
    const cached = engine.lyricCache.get(trackId);
    if (cached) {
        engine.lyricCache.delete(trackId);
        engine.lyricCache.set(trackId, cached);
        useNeteasePlayer.setState({ lyrics: cached, lyricsLoading: false });
        return;
    }
    const token = engine.lyricToken;
    useNeteasePlayer.setState({ lyrics: null, lyricsLoading: true });
    fetchLyricLines(trackId).then(
        (lines) => {
            if (engine.suspended || token !== engine.lyricToken) {
                return;
            }
            cacheLyrics(trackId, lines);
            if (useNeteasePlayer.getState().current?.id !== trackId) {
                return;
            }
            useNeteasePlayer.setState({ lyrics: lines, lyricsLoading: false });
        },
        () => {
            if (
                engine.suspended ||
                token !== engine.lyricToken ||
                useNeteasePlayer.getState().current?.id !== trackId
            ) {
                return;
            }
            useNeteasePlayer.setState({ lyrics: null, lyricsLoading: false });
        }
    );
}

function startPlayback(token: number): void {
    const audio = engine.audio;
    if (!audio || !engine.src || engine.suspended) {
        return;
    }
    engine.playSeq += 1;
    const seq = engine.playSeq;
    let promise: Promise<void> | null = null;
    try {
        promise = audio.play() ?? null;
    } catch {
        promise = null;
    }
    if (!promise || typeof promise.then !== 'function') {
        // 老环境 play() 不返回 Promise：只能靠元素自己的状态
        engine.switching = false;
        useNeteasePlayer.setState({
            playing: !audio.paused,
            loading: false
        });
        return;
    }
    promise.then(
        () => {
            if (token !== engine.loadToken || seq !== engine.playSeq) {
                return;
            }
            engine.switching = false;
            useNeteasePlayer.setState({
                playing: true,
                loading: false,
                error: null
            });
        },
        () => {
            if (token !== engine.loadToken || seq !== engine.playSeq) {
                return;
            }
            // 浏览器不让带声音自动播放：保持暂停，等用户点播放，不反复重试
            engine.switching = false;
            engine.wantPlaying = false;
            useNeteasePlayer.setState({
                playing: false,
                loading: false,
                error: text(TEXT_KEYS.clickToPlay)
            });
        }
    );
}

type StartOptions = {
    /** 加载好之后要不要直接播。 */
    autoPlay: boolean;
    /** 用户主动点的：清掉上一次的失败原因，连续失败计数归零。 */
    userInitiated?: boolean;
    /** 随机模式下走到第几个；不给就按这一首重新排随机顺序。 */
    shufflePos?: number;
    /** 加载完要跳到的位置（恢复队列、试听起点）。 */
    seekMs?: number | null;
};

function startTrack(index: number, options: StartOptions): void {
    const { queue, level } = useNeteasePlayer.getState();
    const track = queue[index];
    if (!track) {
        return;
    }
    if (engine.suspended) {
        // 自动暂停期间（一起听同步 / 系统媒体键等外部入口也可能调用）只切歌，不取地址、不播放。
        engine.loadToken += 1;
        engine.playSeq += 1;
        engine.loading = false;
        engine.wantPlaying = false;
        detachAudio();
        syncShuffleOrder(index, queue.length);
        useNeteasePlayer.setState({
            index,
            current: track,
            playing: false,
            loading: false,
            positionMs: 0,
            durationMs: track.durationMs,
            trial: null,
            lyrics: null,
            lyricsLoading: false
        });
        return;
    }
    const token = (engine.loadToken += 1);
    engine.playSeq += 1;
    engine.switching = true;
    engine.loading = true;
    engine.wantPlaying = options.autoPlay;
    engine.prefetched = false;
    engine.trial = null;
    engine.src = '';
    engine.pendingSeekMs = options.seekMs ?? null;
    if (options.userInitiated) {
        engine.failCount = 0;
    }
    if (options.shufflePos === undefined) {
        syncShuffleOrder(index, queue.length);
    } else {
        engine.shufflePos = options.shufflePos;
    }
    // 上一首立刻停掉，别让它在取新地址的这段时间里继续唱
    const audio = engine.audio;
    if (audio) {
        safeCall(() => audio.pause());
    }

    useNeteasePlayer.setState({
        index,
        current: track,
        playing: false,
        loading: true,
        positionMs: options.seekMs ?? 0,
        durationMs: track.durationMs,
        trial: null,
        ...(options.userInitiated ? { error: null } : {})
    });
    loadLyrics(track.id);
    void loadAndPlay(token, track, level);
}

async function loadAndPlay(
    token: number,
    track: NeteaseTrack,
    level: SongLevel
): Promise<void> {
    let result: SongUrl;
    try {
        result = await resolveSongUrl(track.id, level);
    } catch {
        // 取地址本身失败（命令报错）：按「无法播放」处理
        result = {
            id: track.id,
            url: '',
            br: 0,
            level: '',
            type: '',
            size: 0,
            code: 0,
            reason: 'unknown',
            freeTrial: null,
            message: null
        };
    }
    if (token !== engine.loadToken || engine.suspended) {
        return;
    }
    engine.loading = false;
    if (!result.url) {
        handleUnplayable(result.reason);
        return;
    }
    engine.failCount = 0;
    engine.trial =
        result.reason === 'trial' ? trialRange(result.freeTrial) : null;
    if (engine.trial && engine.pendingSeekMs === null) {
        engine.pendingSeekMs = engine.trial.startMs;
    }
    useNeteasePlayer.setState({
        loading: engine.wantPlaying,
        error: null,
        trial: engine.trial
    });

    const audio = engine.audio;
    if (!audio) {
        // 宿主还没挂载：地址已经在缓存里，等用户点播放时再加载
        engine.switching = false;
        useNeteasePlayer.setState({ loading: false });
        return;
    }
    engine.src = result.url;
    safeCall(() => {
        audio.src = result.url;
    });
    safeCall(() => audio.load());
    applyPendingSeek();
    if (engine.wantPlaying) {
        startPlayback(token);
    } else {
        engine.switching = false;
    }
}

/** 这首歌拿不到播放地址：写原因、自动播下一首；连续 5 首都不行就停下来。 */
function handleUnplayable(reason: SongUrl['reason']): void {
    engine.failCount += 1;
    useNeteasePlayer.setState({
        error: unavailableText(reason),
        loading: false,
        playing: false
    });
    if (engine.failCount >= MAX_CONSECUTIVE_FAILURES) {
        stopPlayback();
        return;
    }
    const step = stepTarget(useNeteasePlayer.getState(), 1);
    if (!step) {
        stopPlayback();
        return;
    }
    startTrack(step.index, { autoPlay: true, shufflePos: step.shufflePos });
}

function stopPlayback(): void {
    // 作废在途的取地址 / 播放结果，停在最后一首上
    engine.loadToken += 1;
    engine.switching = false;
    engine.wantPlaying = false;
    detachAudio();
    useNeteasePlayer.setState({ playing: false, loading: false, trial: null });
}

/** 队列播到末尾又不循环：停下来，播放位置归零（地址留着，点播放从头再放）。 */
function stopAtQueueEnd(): void {
    const audio = engine.audio;
    // 试听片段的「开头」是试听起点
    const startMs = engine.trial?.startMs ?? 0;
    engine.wantPlaying = false;
    engine.playSeq += 1;
    if (audio && engine.src) {
        engine.switching = true;
        safeCall(() => audio.pause());
        safeCall(() => {
            audio.currentTime = startMs / 1000;
        });
        engine.switching = false;
    } else {
        engine.switching = false;
    }
    useNeteasePlayer.setState({
        playing: false,
        loading: false,
        positionMs: startMs
    });
}

/** 单曲循环 / 在第一首按上一首：从头（或试听起点）再播这一首。 */
function replayCurrent(): void {
    const state = useNeteasePlayer.getState();
    const audio = engine.audio;
    const startMs = engine.trial?.startMs ?? 0;
    if (!audio || !engine.src) {
        startTrack(state.index, {
            autoPlay: engine.wantPlaying,
            seekMs: startMs,
            shufflePos: engine.shufflePos
        });
        return;
    }
    engine.pendingSeekMs = null;
    safeCall(() => {
        audio.currentTime = startMs / 1000;
    });
    useNeteasePlayer.setState({ positionMs: startMs });
    if (engine.wantPlaying) {
        startPlayback(engine.loadToken);
    }
}

function onEnded(): void {
    if (engine.switching || !engine.src) {
        return;
    }
    const state = useNeteasePlayer.getState();
    if (state.mode === 'one') {
        replayCurrent();
        return;
    }
    const step = stepTarget(state, 1);
    if (!step) {
        stopAtQueueEnd();
        return;
    }
    startTrack(step.index, { autoPlay: true, shufflePos: step.shufflePos });
}

/** 还剩 5 秒时预取下一首的播放地址（按「音质 + 歌曲 id」缓存）。 */
function maybePrefetch(): void {
    if (engine.prefetched || engine.suspended) {
        return;
    }
    const state = useNeteasePlayer.getState();
    if (state.mode === 'one' || !(state.durationMs > 0)) {
        return;
    }
    if (state.durationMs - state.positionMs > PREFETCH_REMAINING_MS) {
        return;
    }
    engine.prefetched = true;
    const step = stepTarget(state, 1);
    const track = step ? state.queue[step.index] : null;
    if (!track || track.id === state.current?.id) {
        return;
    }
    void resolveSongUrl(track.id, state.level).catch(() => undefined);
}

function onTimeUpdate(): void {
    if (engine.switching || !engine.src) {
        return;
    }
    const audio = engine.audio;
    if (!audio) {
        return;
    }
    const positionMs = Math.max(0, Math.floor(audio.currentTime * 1000));
    const state = useNeteasePlayer.getState();
    const durationMs = mediaDurationMs(audio, state.durationMs);
    if (positionMs === state.positionMs && durationMs === state.durationMs) {
        return;
    }
    useNeteasePlayer.setState({ positionMs, durationMs });
    if (engine.trial && positionMs >= engine.trial.endMs) {
        // 试听片段播到头：按播完处理
        onEnded();
        return;
    }
    maybePrefetch();
}

function onLoadedMetadata(): void {
    const audio = engine.audio;
    if (!audio || !srcMatches(audio)) {
        return;
    }
    const state = useNeteasePlayer.getState();
    useNeteasePlayer.setState({
        durationMs: mediaDurationMs(audio, state.durationMs)
    });
    const pending = engine.pendingSeekMs;
    engine.pendingSeekMs = null;
    if (pending !== null && pending > 0) {
        if (Math.abs(audio.currentTime * 1000 - pending) > 500) {
            safeCall(() => {
                audio.currentTime = pending / 1000;
            });
        }
    } else if (
        engine.trial &&
        audio.currentTime * 1000 < engine.trial.startMs
    ) {
        safeCall(() => {
            audio.currentTime = (engine.trial?.startMs ?? 0) / 1000;
        });
    }
    if (!engine.wantPlaying) {
        useNeteasePlayer.setState({ loading: false });
    }
}

function onPlaying(): void {
    const audio = engine.audio;
    if (!audio || !srcMatches(audio)) {
        return;
    }
    const state = useNeteasePlayer.getState();
    if (!state.current) {
        return;
    }
    // 真的开始播了：`play()` 的结果（成功或被拦）都不再需要
    engine.playSeq += 1;
    engine.switching = false;
    engine.wantPlaying = true;
    useNeteasePlayer.setState({
        playing: true,
        loading: false,
        error: null,
        recent: pushRecent(state.recent, state.current)
    });
}

function onPause(): void {
    if (engine.switching) {
        return;
    }
    engine.wantPlaying = false;
    useNeteasePlayer.setState({ playing: false, loading: false });
}

function onWaiting(): void {
    if (engine.switching || !engine.src) {
        return;
    }
    useNeteasePlayer.setState({ loading: true });
}

function onCanPlay(): void {
    const audio = engine.audio;
    if (!audio || !srcMatches(audio)) {
        return;
    }
    useNeteasePlayer.setState({ loading: false });
}

/** 媒体本身加载失败（地址失效、格式不支持）：按「无法播放」处理并跳过。 */
function onError(): void {
    const audio = engine.audio;
    if (!audio || !srcMatches(audio)) {
        return;
    }
    handleUnplayable('unknown');
}

/** 切换到队列里的某一首但不播放（删掉当前歌时播放器是暂停的）。 */
function selectPaused(index: number): void {
    const { queue } = useNeteasePlayer.getState();
    const track = queue[index];
    if (!track) {
        return;
    }
    engine.loadToken += 1;
    engine.failCount = 0;
    detachAudio();
    syncShuffleOrder(index, queue.length);
    useNeteasePlayer.setState({
        index,
        current: track,
        playing: false,
        loading: false,
        positionMs: 0,
        durationMs: track.durationMs,
        error: null,
        trial: null
    });
    loadLyrics(track.id);
}

function emptyState(): NeteasePlayerState {
    return {
        queue: [],
        index: -1,
        current: null,
        playing: false,
        loading: false,
        positionMs: 0,
        durationMs: 0,
        mode: 'loop',
        volume: DEFAULT_PLAYER_VOLUME,
        muted: false,
        level: DEFAULT_PLAYER_LEVEL,
        lyrics: null,
        lyricsLoading: false,
        error: null,
        trial: null,
        recent: []
    };
}

function restoredState(): NeteasePlayerState {
    const persisted = readPersistedPlayerState();
    const current =
        persisted.index >= 0
            ? (persisted.queue[persisted.index] ?? null)
            : null;
    return {
        ...emptyState(),
        queue: persisted.queue,
        index: current ? persisted.index : -1,
        current,
        positionMs: current ? persisted.positionMs : 0,
        durationMs: current ? current.durationMs : 0,
        mode: persisted.mode,
        volume: persisted.volume,
        muted: persisted.muted,
        level: persisted.level,
        recent: persisted.recent
    };
}

/** 恢复队列时把随机顺序也排好（从保存的那一首开始）。 */
function restoreEngine(state: NeteasePlayerState): void {
    syncShuffleOrder(state.index, state.queue.length);
}

/** 启动时的初始状态：恢复队列并停在保存的位置，不自动播放。 */
const initialState = restoredState();
restoreEngine(initialState);

/**
 * 对外的 store 类型：`playerTypes.ts` 里的动作之外，再加一个「最近播放」页用的清空动作。
 */
export type NeteasePlayerStoreWithRecent = NeteasePlayerStore & {
    /** 清空最近播放记录（只动本地记录，不影响正在播放的队列）。 */
    clearRecent(): void;
};

const playerStore = create<NeteasePlayerStoreWithRecent>()((set, get) => ({
    ...initialState,

    playTracks(tracks, index) {
        const queue = toQueueItems(
            tracks.filter((track) => track !== null && track !== undefined)
        );
        if (queue.length === 0) {
            get().queueClear();
            return;
        }
        const startIndex = clamp(Math.trunc(index), 0, queue.length - 1);
        set({ queue });
        startTrack(startIndex, { autoPlay: true, userInitiated: true });
    },

    playNow(tracks) {
        const items = tracks.filter(
            (track) => track !== null && track !== undefined
        );
        if (items.length === 0) {
            return;
        }
        const { queue } = get();
        const added = newQueueItems(items);
        const startIndex = queue.length;
        set({ queue: [...queue, ...added] });
        startTrack(startIndex, { autoPlay: true, userInitiated: true });
    },

    playNext() {
        const state = get();
        const step = stepTarget(state, 1);
        if (!step) {
            // 队列到头了又不循环：停下来，播放位置归零
            if (state.queue.length > 0 && state.index >= 0) {
                stopAtQueueEnd();
            }
            return;
        }
        startTrack(step.index, {
            autoPlay: true,
            userInitiated: true,
            shufflePos: step.shufflePos
        });
    },

    playPrevious() {
        const step = stepTarget(get(), -1);
        if (!step) {
            // 已经在第一首又不循环：从头再播这一首
            replayCurrent();
            return;
        }
        startTrack(step.index, {
            autoPlay: true,
            userInitiated: true,
            shufflePos: step.shufflePos
        });
    },

    togglePlay() {
        if (engine.wantPlaying) {
            get().pause();
        } else {
            get().play();
        }
    },

    play() {
        const state = get();
        if (engine.suspended || state.queue.length === 0) {
            return;
        }
        if (state.index < 0 || !state.current) {
            startTrack(0, { autoPlay: true, userInitiated: true });
            return;
        }
        engine.wantPlaying = true;
        if (engine.loading) {
            // 这一首的播放地址还在取：取回来会按「想播」自动开始，不重复发起
            return;
        }
        const audio = engine.audio;
        if (audio && engine.src) {
            startPlayback(engine.loadToken);
            return;
        }
        // 还没加载（刚恢复队列 / 之前停下来摘掉了地址）：带着保存的位置重新加载
        startTrack(state.index, {
            autoPlay: true,
            userInitiated: true,
            seekMs: state.positionMs,
            shufflePos: engine.shufflePos
        });
    },

    pause() {
        engine.wantPlaying = false;
        engine.switching = false;
        engine.playSeq += 1;
        const audio = engine.audio;
        if (audio) {
            safeCall(() => audio.pause());
        }
        set({ playing: false, loading: false });
    },

    seekTo(positionMs) {
        const state = get();
        if (state.index < 0 || !state.current) {
            return;
        }
        const max =
            state.durationMs > 0 ? state.durationMs : Number.MAX_SAFE_INTEGER;
        let target = clamp(positionMs, 0, max);
        if (engine.trial) {
            target = clamp(target, engine.trial.startMs, engine.trial.endMs);
        }
        const audio = engine.audio;
        if (audio && engine.src) {
            engine.pendingSeekMs = null;
            safeCall(() => {
                audio.currentTime = target / 1000;
            });
        } else {
            // 还没加载好：记下来，加载完再跳
            engine.pendingSeekMs = target;
        }
        set({ positionMs: target });
    },

    setVolume(volume) {
        const next = clamp(Math.round(volume), 0, 100);
        // 拖动音量滑条时顺手取消静音
        set({ volume: next, muted: next > 0 ? false : get().muted });
        applyVolume();
    },

    setMuted(muted) {
        set({ muted });
        applyVolume();
    },

    setMode(mode) {
        set({ mode });
        // 随机顺序重新排了：预取的那一首可能已经不是下一首
        resetPrefetch();
        syncShuffleOrder(get().index, get().queue.length);
    },

    cycleMode() {
        const current = MODE_CYCLE.indexOf(get().mode);
        get().setMode(MODE_CYCLE[(current + 1) % MODE_CYCLE.length]);
    },

    queueAddNext(tracks) {
        if (tracks.length === 0) {
            return;
        }
        const { queue, index } = get();
        const insertAt = index < 0 ? queue.length : index + 1;
        set({
            queue: [
                ...queue.slice(0, insertAt),
                ...newQueueItems(tracks),
                ...queue.slice(insertAt)
            ]
        });
        resetPrefetch();
        syncShuffleOrder(get().index, get().queue.length);
    },

    queueAppend(tracks) {
        if (tracks.length === 0) {
            return;
        }
        set({ queue: [...get().queue, ...newQueueItems(tracks)] });
        resetPrefetch();
        syncShuffleOrder(get().index, get().queue.length);
    },

    queueRemove(removeIndex) {
        const { queue, index } = get();
        if (removeIndex < 0 || removeIndex >= queue.length) {
            return;
        }
        resetPrefetch();
        const next = queue.filter((_, position) => position !== removeIndex);
        if (next.length === 0) {
            get().queueClear();
            return;
        }
        if (removeIndex !== index) {
            const nextIndex = removeIndex < index ? index - 1 : index;
            set({ queue: next, index: nextIndex, current: next[nextIndex] });
            syncShuffleOrder(nextIndex, next.length);
            return;
        }
        // 删的就是当前这首：播下一首（原来的后一首），暂停中就只切换过去
        set({ queue: next });
        const nextIndex = Math.min(removeIndex, next.length - 1);
        if (engine.wantPlaying) {
            startTrack(nextIndex, { autoPlay: true, userInitiated: true });
        } else {
            selectPaused(nextIndex);
        }
    },

    queueMove(uid, overUid) {
        const { queue, index } = get();
        const from = queue.findIndex((item) => item.uid === uid);
        const to = queue.findIndex((item) => item.uid === overUid);
        if (from < 0 || to < 0 || from === to) {
            return;
        }
        const next = moveItem(queue, from, to);
        // 当前这首歌跟着它的记录走：只改下标，不重播、不换源
        const currentItem = index >= 0 ? queue[index] : undefined;
        if (currentItem) {
            const nextIndex = next.findIndex(
                (item) => item.uid === currentItem.uid
            );
            set({ queue: next, index: nextIndex, current: next[nextIndex] });
        } else {
            set({ queue: next });
        }
        // 顺序变了：随机顺序按新队列重排（当前这首仍然排第一）
        resetPrefetch();
        syncShuffleOrder(get().index, get().queue.length);
    },

    queueReplace(items, currentIndex) {
        // 记录自带的 id 原样保留；缺的 / 重复的补新的，保证队列内唯一
        const queue = toQueueItems(
            items.filter((item) => item !== null && item !== undefined)
        );
        if (queue.length === 0) {
            // 没有记录可播：按清空队列处理（和 `playTracks([])` 一样）
            get().queueClear();
            return;
        }
        const nextIndex = clamp(Math.trunc(currentIndex), 0, queue.length - 1);
        const { queue: previousQueue, index: previousIndex } = get();
        const previous =
            previousIndex >= 0 ? previousQueue[previousIndex] : undefined;
        if (previous && previous.uid === queue[nextIndex].uid) {
            // 还是同一条记录：只换队列和下标，不换源、不暂停、不动播放位置
            // （`current` 指向新队列里的这条记录，音频上播的还是它）
            set({ queue, index: nextIndex, current: queue[nextIndex] });
            // 顺序变了：随机顺序按新队列重排（当前这首仍然排第一）
            resetPrefetch();
            syncShuffleOrder(nextIndex, queue.length);
            return;
        }
        // 不是同一条记录：按现有的方式从这条记录开始播放
        // （`startTrack` 自己会重建随机顺序、清掉预取标记）
        set({ queue });
        startTrack(nextIndex, { autoPlay: true, userInitiated: true });
    },

    queueClear() {
        engine.loadToken += 1;
        engine.failCount = 0;
        detachAudio();
        engine.wantPlaying = false;
        resetPrefetch();
        syncShuffleOrder(-1, 0);
        set({
            ...emptyState(),
            mode: get().mode,
            volume: get().volume,
            muted: get().muted,
            level: get().level,
            recent: get().recent
        });
    },

    setLevel(level) {
        // 下一首按新音质取地址；当前这首不打断
        set({ level });
    },

    clearRecent() {
        // 只清本地记录；持久化交给下面的订阅
        set({ recent: [] });
    }
}));

export const useNeteasePlayer = playerStore;

// 持久化：哪一项变了写哪一项；播放位置限流，别每次 timeupdate 都写。
let lastWrittenPositionMs = useNeteasePlayer.getState().positionMs;
useNeteasePlayer.subscribe((state, previous) => {
    if (state.queue !== previous.queue || state.index !== previous.index) {
        writePersistedQueue(state.queue, state.index);
    }
    if (state.mode !== previous.mode) {
        writePersistedMode(state.mode);
    }
    if (state.volume !== previous.volume) {
        writePersistedVolume(state.volume);
    }
    if (state.muted !== previous.muted) {
        writePersistedMuted(state.muted);
    }
    if (state.level !== previous.level) {
        writePersistedLevel(state.level);
    }
    if (state.recent !== previous.recent) {
        writePersistedRecent(state.recent);
    }
    if (
        state.playing !== previous.playing ||
        Math.abs(state.positionMs - lastWrittenPositionMs) >=
            POSITION_WRITE_STEP_MS
    ) {
        lastWrittenPositionMs = state.positionMs;
        writePersistedPosition(state.positionMs);
    }
});

/**
 * 宿主把 `<audio>` 交给播放核心（返回解除函数）。
 * 换了一个元素（宿主重新挂载）时，之前的地址和播放结果都作废。
 */
export function attachNeteasePlayerAudio(audio: HTMLAudioElement): () => void {
    if (engine.audio !== audio) {
        engine.audio = audio;
        engine.src = '';
        engine.switching = false;
        engine.playSeq += 1;
    }
    applyVolume();

    const handlers: Record<string, () => void> = {
        timeupdate: onTimeUpdate,
        loadedmetadata: onLoadedMetadata,
        durationchange: onLoadedMetadata,
        playing: onPlaying,
        pause: onPause,
        waiting: onWaiting,
        canplay: onCanPlay,
        ended: onEnded,
        error: onError
    };
    const entries = Object.entries(handlers);
    for (const [type, handler] of entries) {
        audio.addEventListener(type, handler);
    }
    return () => {
        for (const [type, handler] of entries) {
            audio.removeEventListener(type, handler);
        }
        if (engine.audio === audio) {
            engine.audio = null;
            engine.src = '';
            engine.switching = false;
            engine.playSeq += 1;
        }
    };
}

/** 宿主挂载时补一次：恢复出来的队列还没有歌词。 */
export function ensureNeteaseLyrics(): void {
    if (engine.suspended) {
        return;
    }
    const state = useNeteasePlayer.getState();
    if (!state.current || state.lyricsLoading || state.lyrics !== null) {
        return;
    }
    loadLyrics(state.current.id);
}

/**
 * 玩 VRChat 时自动暂停：停掉 `<audio>`、摘掉地址并释放缓冲，作废在途取地址 / 播放 /
 * 歌词结果，清空地址与歌词缓存、取消预取。队列与当前歌曲元数据保留，恢复后由用户手动播放。
 *
 * 返回暂停前是否处于播放 / 缓冲状态（用于决定是否显示「已恢复」提示）。
 */
export function suspendNeteasePlayerForGame(): boolean {
    if (engine.suspended) {
        return false;
    }
    const state = useNeteasePlayer.getState();
    const wasActive = Boolean(
        state.current && (engine.wantPlaying || state.playing || state.loading)
    );
    engine.suspended = true;
    engine.lyricToken += 1;
    engine.loadToken += 1;
    engine.playSeq += 1;
    engine.failCount = 0;
    engine.wantPlaying = false;
    engine.loading = false;
    engine.prefetched = false;
    detachAudio();
    engine.urlCache.clear();
    engine.lyricCache.clear();
    engine.urlPending.clear();
    useNeteasePlayer.setState({
        playing: false,
        loading: false,
        lyrics: null,
        lyricsLoading: false,
        trial: null
    });
    return wasActive;
}

/** 解除自动暂停（退出 VRChat / 打开后台播放 / 本次手动恢复）。不自动续播。 */
export function resumeNeteasePlayerFromGame(): void {
    if (!engine.suspended) {
        return;
    }
    engine.suspended = false;
    engine.switching = false;
}

/** 仅测试用：把播放核心恢复成「什么都没播」的初始状态（不读本地存储）。 */
export function resetNeteasePlayerForTests(): void {
    Object.assign(engine, createEngine());
    const state = emptyState();
    useNeteasePlayer.setState(state);
    lastWrittenPositionMs = 0;
    syncShuffleOrder(-1, 0);
}
