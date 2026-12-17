// 播放页的吸顶播放器：大播放器正常跟着页面滚动；它快要滚出顶部时收成一条吸顶小栏，
// 滚回顶部再展开。
//
// 结构：一个零高度的吸顶锚点（始终吸在滚动区域顶部）+ 一个 16:9 的占位盒（在文档流里
// 占着大播放器的位置）。播放器本身画在锚点里的绝对定位层上，用 translateY 抵消滚动
// （锚点固定在顶部，层往上移同样的距离） —— 滚动距离没超过「大播放器高度 − 小栏高度」时，它看起来就和普通内容一样随页面
// 滚动，下面的标题和按钮不会被挡住；一旦超过，就固定在顶部并收成小栏。
//
// 大播放器和小栏是同一棵 DOM 子树：展开 / 收起只改内层的排版，所以播放器不重建、
// 播放不打断，下面的内容也不跳动。

import { useEffect, useRef, useState, type RefObject } from 'react';

/** 吸顶小栏的高度（与 `VideoPage` 里的 `h-24` 保持一致）。 */
export const VIDEO_COMPACT_BAR_HEIGHT = 96;

export function useStickyPlayer(scrollerRef: RefObject<HTMLElement | null>) {
    const anchorRef = useRef<HTMLDivElement | null>(null);
    /** 16:9 占位盒：用它量大播放器的高度（收成小栏后高度也不变）。 */
    const spacerRef = useRef<HTMLDivElement | null>(null);
    const [compact, setCompact] = useState(false);
    /** 播放器层相对锚点的下移距离（像素）。 */
    const [offset, setOffset] = useState(0);

    useEffect(() => {
        const scroller = scrollerRef.current;
        if (!scroller) {
            return;
        }
        const measure = () => {
            const scrollTop = scroller.scrollTop;
            const spacer = spacerRef.current;
            if (!spacer) {
                return;
            }
            const scrollerTop = scroller.getBoundingClientRect().top;
            // 锚点自己一直吸在顶部，量不出它的原始位置；占位盒在文档流里，
            // 它的原始位置就是锚点的原始位置（锚点在占位盒正前方、零高度）。
            const naturalTop =
                spacer.getBoundingClientRect().top - scrollerTop + scrollTop;
            const playerHeight = spacer.offsetHeight;
            const maxOffset = Math.max(
                0,
                playerHeight - VIDEO_COMPACT_BAR_HEIGHT
            );
            const scrolled = scrollTop - naturalTop;
            const nextCompact = scrolled > 0 && scrolled >= maxOffset;
            setCompact(nextCompact);
            // 锚点固定在顶部，而它的原始位置随页面上移：所以层要往上移同样的距离，
            // 看起来才像跟着页面滚动。收成小栏后小栏停在顶部（不再偏移）。
            setOffset(
                nextCompact ? 0 : -Math.max(0, Math.min(scrolled, maxOffset))
            );
        };
        measure();
        scroller.addEventListener('scroll', measure, { passive: true });
        window.addEventListener('resize', measure);
        return () => {
            scroller.removeEventListener('scroll', measure);
            window.removeEventListener('resize', measure);
        };
    }, [scrollerRef]);

    return { anchorRef, spacerRef, compact, offset };
}
