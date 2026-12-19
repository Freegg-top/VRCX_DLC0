// 待播清单记录 id：每条点播进来的视频都要有一个本地生成的唯一串。
//
// 同一个视频可以在清单里出现多次（不同的人点同一个视频、或者同一个视频的不同分 P），
// 所以不能用 BV 号；调整顺序后位置会变，所以不能用位置。

let seed = 0;

/**
 * 新生成一个清单记录 id。
 * 同一进程里靠自增数保证不撞；跨进程（重启后）靠时间戳 + 随机数。
 */
export function createWatchItemUid(): string {
    seed += 1;
    const random = Math.random().toString(36).slice(2, 8);
    return `w${Date.now().toString(36)}-${seed.toString(36)}-${random}`;
}
