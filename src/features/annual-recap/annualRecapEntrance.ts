/**
 * 页面入场的「还要演多久」。
 *
 * 显式暂停不能把舞台冻在不可见状态：暂停时当前页的入场（页面淡入 + 逐项
 * 揭示）要先演完，冻结才生效。这里只负责找出入场动画，冻结时机由
 * `AnnualRecapOverlay` 决定。
 *
 * 入场分两类：
 *
 * - 揭示类（`ENTRANCE_ANIMATIONS` 里的 keyframes）：有限时长，必须演完；
 * - 环境类（跑马灯、漂浮、Ken Burns 缓推…）：无限循环或超长，暂停时照常
 *   立刻停，不等。
 *
 * 白名单是「不登记就当环境类」的保守方向：以后新加的动画忘了登记，最坏只是
 * 暂停时照旧冻结，不会把入场漏演。
 */
const ENTRANCE_ANIMATIONS: ReadonlySet<string> = new Set([
    'ar-page-in',
    'ar-page-out',
    'ar-fade-in',
    'ar-rise-in',
    'ar-pop-in',
    'ar-slide-in',
    'ar-remark-in',
    'ar-tile-in',
    'ar-dot-in',
    'ar-dot-glow',
    'ar-ray-in',
    'ar-pile-drop',
    'ar-stamp-in',
    'ar-stamp-caption',
    'ar-reel-world-in',
    'ar-dawn',
    'ar-card-flash'
]);

export type RecapEntranceAnimation = {
    animation: Animation;
    name: string;
    /** 按时间轴算还剩多久（含 delay；已经演完 = 0）。 */
    remainingMs: number;
};

/** 这条动画是不是「页面入场」的一部分（环境动效不算）。 */
export function isRecapEntranceAnimation(name: unknown): boolean {
    return typeof name === 'string' && ENTRANCE_ANIMATIONS.has(name);
}

/**
 * root 里正在演的入场动画。
 *
 * 返回动画本体而不是只返回剩余时长：动画可能还在 pending（下一帧才起跑），
 * 按「剩余时长」掐表会把冻结提前到起跑之前，舞台照样停在 opacity 0 上；
 * 调用方要等 `finished` 才靠谱。`remainingMs` 只用来兜底（动画迟迟不落地时
 * 也得让冻结生效）。
 */
export function recapEntranceAnimations(
    root: Element | null
): RecapEntranceAnimation[] {
    if (!root || typeof root.getAnimations !== 'function') {
        return [];
    }
    const found: RecapEntranceAnimation[] = [];
    for (const animation of root.getAnimations({ subtree: true })) {
        const name = (animation as CSSAnimation).animationName;
        if (!isRecapEntranceAnimation(name)) {
            continue;
        }
        const endTime = Number(
            animation.effect?.getComputedTiming().endTime ?? 0
        );
        // 无限循环的环境动效不参与等待。
        if (!Number.isFinite(endTime)) {
            continue;
        }
        found.push({
            animation,
            name,
            remainingMs: Math.max(
                0,
                endTime - Number(animation.currentTime ?? 0)
            )
        });
    }
    return found;
}
