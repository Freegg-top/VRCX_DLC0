import { ImageOffIcon } from 'lucide-react';
import { useEffect } from 'react';

import { cn } from '@/lib/utils';
import {
    buildEmojiKeyframes,
    getEmojiAnimationName,
    getEmojiFrameLayout
} from '@/shared/utils/gallery';

import type { ItemSlotsEntry } from './itemSlotsModel';

function ensureEmojiKeyframes(frameCount: number) {
    if (typeof document === 'undefined') {
        return;
    }
    const animationName = getEmojiAnimationName(frameCount);
    const styleId = `vrcx-${animationName}`;
    if (document.getElementById(styleId)) {
        return;
    }
    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = `@keyframes ${animationName}{${buildEmojiKeyframes(frameCount)}}`;
    document.head.appendChild(style);
}

/**
 * 栏位 / 候选区里的条目图。
 *
 * 旧版用 `components/Emoji.vue`：有 `frames` 的条目按翻页图集播放动画，否则静态图。
 * 新版没有可从 components 复用的表情组件（`features/**` 不能被 components 引用），
 * 这里用 `shared/utils/gallery` 的同一套关键帧工具本地实现，行为与旧版一致。
 */
export function ItemSlotsImage({
    entry,
    className
}: {
    entry: ItemSlotsEntry | null;
    className?: string;
}) {
    const imageUrl = entry?.imageUrl ?? '';
    const frameCount = entry?.frames ?? 0;
    const isAnimated =
        Boolean(imageUrl) && Number.isFinite(frameCount) && frameCount > 1;

    useEffect(() => {
        if (isAnimated) {
            ensureEmojiKeyframes(frameCount);
        }
    }, [frameCount, isAnimated]);

    if (!imageUrl) {
        return (
            <div
                className={cn(
                    'text-muted-foreground flex size-full items-center justify-center',
                    className
                )}
            >
                <ImageOffIcon className="size-5" />
            </div>
        );
    }

    if (!isAnimated) {
        return (
            <img
                src={imageUrl}
                alt=""
                loading="lazy"
                draggable={false}
                className={cn(
                    'pointer-events-none size-full rounded object-cover',
                    className
                )}
            />
        );
    }

    const { frameCount: normalizedFrameCount, framesPerLine } =
        getEmojiFrameLayout(frameCount);
    const fps = Math.min(64, Math.max(1, entry?.framesOverTime || 15));
    const durationMs = (1000 / fps) * normalizedFrameCount;
    const animationName = getEmojiAnimationName(normalizedFrameCount);
    const animationDirection =
        entry?.loopStyle === 'pingpong' ? 'alternate' : 'normal';

    return (
        <div className={cn('relative size-full overflow-hidden', className)}>
            <div
                className="absolute inset-0 bg-no-repeat"
                style={{
                    animation: `${durationMs}ms steps(1) 0s infinite ${animationDirection} running ${animationName}`,
                    backgroundImage: `url(${JSON.stringify(imageUrl)})`,
                    backgroundSize: `${framesPerLine * 100}% ${framesPerLine * 100}%`
                }}
            />
        </div>
    );
}
