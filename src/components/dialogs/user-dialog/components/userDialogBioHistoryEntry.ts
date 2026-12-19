import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type RefObject
} from 'react';

/**
 * 收起态只露开头几行、超出部分用省略号截断；行数随面板宽度：
 * 窄面板（侧栏窗口、窄资料页）2 行，常规 3 行，宽面板 4 行。
 *
 * 列表节点带 `@container`（见两个面板里的 `<ul>`），所以宽度变化不占 JS。
 */
export const BIO_HISTORY_CLAMP_CLASS_NAME =
    'line-clamp-3 @max-[420px]:line-clamp-2 @min-[700px]:line-clamp-4';

const EMPTY_KEYS: ReadonlySet<string> = new Set();

export type BioHistoryExpandedOptions = {
    /** 定位到某一条历史（例如从好友动态点进来）：那一条自动展开。 */
    highlightRowId?: number | string | null;
    /** 换资料页的标识：变了就全部回到收起。 */
    resetKey?: string;
};

export type BioHistoryExpanded = {
    /** 是否有条目处于展开态（资料页卡片据此决定要不要放开列表高度）。 */
    hasExpanded: boolean;
    isExpanded: (rowId: number | string) => boolean;
    toggle: (rowId: number | string) => void;
};

/**
 * 「简介变更历史」每一条各自的展开 / 收起状态。
 *
 * 条目之间互不影响；定位到的那条自动展开，用户手动收起之后不再干预它。
 */
export function useBioHistoryExpanded({
    highlightRowId = null,
    resetKey = ''
}: BioHistoryExpandedOptions = {}): BioHistoryExpanded {
    const [expandedKeys, setExpandedKeys] =
        useState<ReadonlySet<string>>(EMPTY_KEYS);
    // 用户手动收起过的那条定位记录：收起之后就不再自动展开它。
    const [dismissedHighlightKey, setDismissedHighlightKey] = useState<
        string | null
    >(null);
    const highlightKey =
        highlightRowId === null ? null : String(highlightRowId);

    useEffect(() => {
        setExpandedKeys(EMPTY_KEYS);
        setDismissedHighlightKey(null);
    }, [resetKey]);

    const isExpanded = useCallback(
        (rowId: number | string) => {
            const key = String(rowId);
            if (expandedKeys.has(key)) {
                return true;
            }
            return key === highlightKey && key !== dismissedHighlightKey;
        },
        [dismissedHighlightKey, expandedKeys, highlightKey]
    );

    const toggle = useCallback(
        (rowId: number | string) => {
            const key = String(rowId);
            if (isExpanded(rowId)) {
                setExpandedKeys((current) => {
                    if (!current.has(key)) {
                        return current;
                    }
                    const next = new Set(current);
                    next.delete(key);
                    return next;
                });
                if (key === highlightKey) {
                    setDismissedHighlightKey(key);
                }
                return;
            }
            setExpandedKeys((current) => {
                if (current.has(key)) {
                    return current;
                }
                const next = new Set(current);
                next.add(key);
                return next;
            });
            if (key === highlightKey) {
                setDismissedHighlightKey(null);
            }
        },
        [highlightKey, isExpanded]
    );

    return {
        hasExpanded:
            expandedKeys.size > 0 ||
            (highlightKey !== null && highlightKey !== dismissedHighlightKey),
        isExpanded,
        toggle
    };
}

/**
 * 某一条的正文在收起态是否被截断（决定这条上要不要显示「展开」）。
 *
 * 用实际渲染尺寸判断：`scrollHeight` 超过可见高度就是被截断了。
 */
export function useBioHistoryTruncation<TElement extends HTMLElement>(
    collapsed: boolean
): {
    contentRef: RefObject<TElement | null>;
    isTruncated: boolean;
} {
    const contentRef = useRef<TElement | null>(null);
    const [isTruncated, setIsTruncated] = useState(false);

    // 布局阶段就量：按钮和条目在同一次绘制里出现，不会先闪一下没有按钮的样子。
    useLayoutEffect(() => {
        const element = contentRef.current;
        if (!element || !collapsed) {
            return undefined;
        }
        let active = true;
        const measure = () => {
            if (active) {
                setIsTruncated(element.scrollHeight > element.clientHeight + 1);
            }
        };
        measure();
        // 字体到位后行数会变：再量一次。
        const fontsReady = document.fonts?.ready;
        if (fontsReady && typeof fontsReady.then === 'function') {
            fontsReady.then(measure).catch(() => undefined);
        }
        if (typeof ResizeObserver === 'function') {
            const resizeObserver = new ResizeObserver(measure);
            resizeObserver.observe(element);
            return () => {
                active = false;
                resizeObserver.disconnect();
            };
        }

        window.addEventListener('resize', measure);
        return () => {
            active = false;
            window.removeEventListener('resize', measure);
        };
    }, [collapsed]);

    return { contentRef, isTruncated };
}

/**
 * 定位到某一条历史时，把那一条滚进可视区。
 *
 * 返回列表节点的 ref；`rows` 变了（加载完成 / 换人）会重新定位一次。
 */
export function useBioHistoryHighlightScroll<TRow>(
    highlightRowId: number | string | null,
    rows: readonly TRow[]
): RefObject<HTMLUListElement | null> {
    const listRef = useRef<HTMLUListElement | null>(null);

    useEffect(() => {
        if (highlightRowId === null) {
            return;
        }
        const element = listRef.current?.querySelector(
            '[data-bio-history-highlighted="true"]'
        );
        if (
            element instanceof HTMLElement &&
            typeof element.scrollIntoView === 'function'
        ) {
            element.scrollIntoView({ block: 'nearest' });
        }
    }, [highlightRowId, rows]);

    return listRef;
}
