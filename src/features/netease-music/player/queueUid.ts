// 队列记录 id：每条入队的记录都要有一个稳定且唯一的 id。
//
// 同一首歌可以在队列里出现多次，所以不能用歌曲 id；拖拽排序后位置会变，所以不能用位置。
// 这里负责生成 id，以及把「还没有 id / id 撞了」的记录补齐（旧的本地数据就是这种情况）。

import type { NeteaseTrack } from '../client/types';
import type { NeteaseQueueItem } from './playerTypes';

let seed = 0;

/**
 * 新生成一个记录 id。
 * 同一进程里靠自增数保证不撞；跨进程（重启后）靠时间戳 + 随机数。
 */
export function createQueueUid(): string {
    seed += 1;
    const random = Math.random().toString(36).slice(2, 8);
    return `q${Date.now().toString(36)}-${seed.toString(36)}-${random}`;
}

/** 读出一条记录上已有的 id；没有 / 不是字符串时返回空串。 */
function savedUid(track: NeteaseTrack, fallback: string | undefined): string {
    const own = (track as { uid?: unknown }).uid;
    if (typeof own === 'string' && own !== '') {
        return own;
    }
    return fallback ?? '';
}

/**
 * 把一批歌曲变成队列记录。
 * 已经有、且没和前面的记录撞上的 id 原样保留（比如在队列面板里点某一首重新播放）；
 * 其余的（没有 id、或者 id 重复）补一个新的。返回的都是新对象，不改调用方手里的歌曲。
 */
export function toQueueItems(
    tracks: readonly NeteaseTrack[],
    uids?: readonly string[]
): NeteaseQueueItem[] {
    const seen = new Set<string>();
    return tracks.map((track, position) => {
        const saved = savedUid(track, uids?.[position]);
        const uid = saved !== '' && !seen.has(saved) ? saved : createQueueUid();
        seen.add(uid);
        return { ...track, uid };
    });
}

/** 新入队的记录（下一首播放 / 追加到末尾）：一律给新 id，不沿用歌曲上带着的旧 id。 */
export function newQueueItems(
    tracks: readonly NeteaseTrack[]
): NeteaseQueueItem[] {
    return tracks.map((track) => ({ ...track, uid: createQueueUid() }));
}
