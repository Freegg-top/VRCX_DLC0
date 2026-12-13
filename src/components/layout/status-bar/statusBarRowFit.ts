import { useLayoutEffect, useState, type RefObject } from 'react';

/**
 * 底栏段的宽度兜底：判断「把这一段的附加内容放回去」之后，所在的行还放不放得下。
 *
 * 底栏的行（主窗口的左侧组、侧栏窗口的底栏）是 `overflow-hidden` + 各段
 * `shrink-0` 的 flex 行：放不下时最右边的段会被静默裁掉，没有滚动条也没有
 * 渐隐提示。所以附加内容（sparkline + 每分钟均值）只在「放进去也不会挤掉
 * 任何一段」时显示，否则先隐藏，核心状态（圆点 + 字面文本）始终保留。
 *
 * 这里是动态判定而不是固定断点：行的可用宽度取决于右侧组和同排其它段
 * （实测同一段在不同配置下的临界底栏宽度从 1008px 到 1494px 不等），
 * 单一容器查询断点要么漏判（3 个时钟、排队、正在播放），要么过度隐藏。
 */

/**
 * 行内没有任何一段被行的内容区裁掉。
 *
 * 用 `scrollWidth`（含溢出到右侧的内容）对 `clientWidth`：同一个元素的布局值，
 * 不受祖先 transform / 缩放影响。两者都取整，所以不足 0.5px 的溢出会被忽略。
 */
export function rowFits(row: HTMLElement): boolean {
    return row.scrollWidth <= row.clientWidth;
}

/**
 * 附加内容（`extrasRef`）放进所在的行后是否还放得下。
 *
 * 结构约定：附加内容 → 段根节点（`StatusSegment` 的 div / button）→ 行。
 * 行内容变化（窗口缩放、右侧组变宽、排队 / 正在播放出现、文案变长）都会重新判定。
 *
 * 隐藏状态下量不到「放回去之后」的布局（同排可收缩的段，比如「正在播放」，
 * 会把省下的空间吃回去），所以判定时临时用内联 `display` 试放一次、量完再还原：
 * 整个过程在布局阶段同步完成，不会画出中间态，也不依赖 React 重渲染。
 * 判定只读当前布局，所以同一个布局下结论唯一，不会来回抖动。
 */
export function useRowFits(extrasRef: RefObject<HTMLElement | null>): boolean {
    const [fits, setFits] = useState(true);

    useLayoutEffect(() => {
        const initialExtras = extrasRef.current;
        const row = initialExtras?.parentElement?.parentElement;
        if (!initialExtras || !row) {
            return undefined;
        }

        const measure = () => {
            // 段根节点在 div / button 之间切换时，附加内容会被重新挂载：每次都重新取。
            const extras = extrasRef.current;
            const currentRow = extras?.parentElement?.parentElement ?? row;
            if (!extras) {
                return;
            }
            if (currentRow.clientWidth <= 0) {
                // 行还没布局或被整体隐藏：量不出来就先按放得下处理。
                setFits(true);
                return;
            }
            const hidden = extras.getClientRects().length === 0;
            if (hidden) {
                extras.style.display = 'inline-flex';
            }
            let fitsNow: boolean;
            try {
                fitsNow = rowFits(currentRow);
            } finally {
                if (hidden) {
                    extras.style.display = '';
                }
            }
            setFits(fitsNow);
        };

        measure();
        if (typeof ResizeObserver !== 'function') {
            return undefined;
        }

        const observer = new ResizeObserver(measure);
        const observeChildren = () => {
            for (const child of row.children) {
                observer.observe(child);
            }
        };
        observer.observe(row);
        observeChildren();

        // 段出现 / 消失、文案变化（排队人数、歌曲名、重连倒计时）都会改行内容。
        const mutations = new MutationObserver(() => {
            observeChildren();
            measure();
        });
        mutations.observe(row, {
            childList: true,
            subtree: true,
            characterData: true
        });

        return () => {
            observer.disconnect();
            mutations.disconnect();
        };
    }, [extrasRef]);

    return fits;
}
