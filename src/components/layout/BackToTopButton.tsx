import { ArrowUpToLineIcon } from 'lucide-react';
import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type RefObject
} from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { HintTooltip } from '@/ui/hint-tooltip';
import { Button } from '@/ui/shadcn/button';

/** 滚动超过该距离才出现（与旧版 BackToTop.vue 的 visibilityHeight 一致）。 */
const VISIBILITY_THRESHOLD_PX = 400;
/** 按钮与滚动容器右下角的间距（与旧版 BackToTop.vue 的 right/bottom 一致）。 */
const EDGE_OFFSET_PX = 20;
/** `size="icon"` 的按钮尺寸（size-8），用于把右下角换算成 top/left。 */
const BUTTON_SIZE_PX = 32;

function prefersReducedMotion() {
    return (
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
    );
}

/**
 * 长列表页的「回到顶部」浮动按钮。
 *
 * 页面里的滚动容器不固定（虚拟列表视口 / 表格滚动区 / 通知列表各不相同），
 * 所以不绑定具体元素：监听页面根节点捕获阶段的 scroll 事件（scroll 不冒泡但可捕获），
 * 谁滚过了阈值就认谁作滚动容器，并把按钮钉在它的可见区域右下角——
 * 这样不会盖住页面底部的分页页脚。
 */
export function BackToTopButton({
    containerRef,
    threshold = VISIBILITY_THRESHOLD_PX,
    className = ''
}: {
    containerRef: RefObject<HTMLElement | null>;
    threshold?: number;
    className?: string;
}) {
    const { t } = useTranslation();
    const scrollerRef = useRef<HTMLElement | null>(null);
    const [position, setPosition] = useState<{
        top: number;
        left: number;
    } | null>(null);
    const label = t('view.feed.actions.back_to_top');

    const syncPosition = useCallback(() => {
        const container = containerRef.current;
        const scroller = scrollerRef.current;
        if (!container || !scroller?.isConnected) {
            setPosition(null);
            return;
        }
        const containerRect = container.getBoundingClientRect();
        const scrollerRect = scroller.getBoundingClientRect();
        setPosition({
            top:
                scrollerRect.bottom -
                containerRect.top -
                EDGE_OFFSET_PX -
                BUTTON_SIZE_PX,
            left:
                scrollerRect.right -
                containerRect.left -
                EDGE_OFFSET_PX -
                BUTTON_SIZE_PX
        });
    }, [containerRef]);

    useEffect(() => {
        const container = containerRef.current;
        if (!container) {
            return;
        }
        const handleScroll = (event: Event) => {
            const target = event.target;
            if (
                !(target instanceof HTMLElement) ||
                !container.contains(target)
            ) {
                return;
            }
            // 视图模式切换会换掉滚动容器：旧容器已卸载就当作没滚过。
            if (scrollerRef.current && !scrollerRef.current.isConnected) {
                scrollerRef.current = null;
                setPosition(null);
            }
            if (target.scrollTop > threshold) {
                scrollerRef.current = target;
                syncPosition();
                return;
            }
            if (scrollerRef.current === target) {
                setPosition(null);
            }
        };
        container.addEventListener('scroll', handleScroll, {
            capture: true,
            passive: true
        });
        return () =>
            container.removeEventListener('scroll', handleScroll, {
                capture: true
            });
    }, [containerRef, syncPosition, threshold]);

    const scrollToTop = useCallback(() => {
        const scroller = scrollerRef.current;
        if (!scroller?.isConnected) {
            return;
        }
        if (typeof scroller.scrollTo === 'function') {
            scroller.scrollTo({
                top: 0,
                behavior: prefersReducedMotion() ? 'auto' : 'smooth'
            });
            return;
        }
        scroller.scrollTop = 0;
    }, []);

    if (!position) {
        return null;
    }

    return (
        <div
            className={cn('pointer-events-none absolute z-30', className)}
            style={{ top: position.top, left: position.left }}
        >
            <HintTooltip label={label} side="top">
                <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    aria-label={label}
                    className="bg-popover/95 pointer-events-auto rounded-full border shadow-md backdrop-blur"
                    onClick={scrollToTop}
                >
                    <ArrowUpToLineIcon data-icon="icon" />
                </Button>
            </HintTooltip>
        </div>
    );
}
