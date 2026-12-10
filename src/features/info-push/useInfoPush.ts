import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useActingUserId } from '@/features/tools/useActingUserId';

import {
    buildInfoPushCategories,
    getInfoPushCategory,
    INFO_PUSH_CATEGORY_ORDER,
    type InfoPushCategoryName,
    type InfoPushCategorySummary,
    type InfoPushEntry
} from './infoPushModel';
import { fetchInfoPushList } from './infoPushRequests';

export type InfoPushLoadStatus = 'idle' | 'running' | 'ready' | 'error';

/**
 * 官方信息推送页的状态与取数。
 *
 * 机制照旧版 `InfoPushDialog.vue`：
 * - 打开 / 刷新时清空列表与展开态，再整表重取；
 * - 分类按当前列表现算（计数 + 排序），当前分类不存在时回落到第一个；
 * - `OpenHelpArticle` 链接 = 切到目标所在分类 + 展开 + 滚动到位。
 *
 * 多账号：InfoPush 是纯读、且内容是 VRChat 全局公告（`require=user-all`），
 * 因此不做整页门控 —— 聚合态以会话账号读取；聚焦其它账号时以该账号身份读取
 * （`resolveActingUserId()`，聚焦切换会自动重取）。
 */
export function useInfoPush() {
    const actingUserId = useActingUserId() ?? null;
    const [entries, setEntries] = useState<InfoPushEntry[]>([]);
    const [status, setStatus] = useState<InfoPushLoadStatus>('idle');
    const [error, setError] = useState<unknown>(null);
    const [activeCategory, setActiveCategory] = useState<InfoPushCategoryName>(
        INFO_PUSH_CATEGORY_ORDER[0]
    );
    const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
        () => new Set()
    );
    const [pendingFocusId, setPendingFocusId] = useState('');
    const loadSequenceRef = useRef(0);

    const load = useCallback(async (nextActingUserId: string | null) => {
        const sequence = loadSequenceRef.current + 1;
        loadSequenceRef.current = sequence;
        setEntries([]);
        setExpandedIds(new Set());
        setError(null);
        setStatus('running');
        try {
            const rows = await fetchInfoPushList(nextActingUserId);
            if (loadSequenceRef.current !== sequence) {
                return;
            }
            const nextCategories = buildInfoPushCategories(rows);
            setEntries(rows);
            setActiveCategory((current) =>
                nextCategories.some((category) => category.name === current)
                    ? current
                    : (nextCategories[0]?.name ?? INFO_PUSH_CATEGORY_ORDER[0])
            );
            setStatus('ready');
        } catch (loadError) {
            if (loadSequenceRef.current !== sequence) {
                return;
            }
            setError(loadError);
            setStatus('error');
        }
    }, []);

    useEffect(() => {
        void load(actingUserId);
    }, [actingUserId, load]);

    const itemsById = useMemo(
        () => new Map(entries.map((entry) => [entry.id, entry])),
        [entries]
    );
    const categoryById = useMemo(
        () =>
            new Map(
                entries.map((entry) => [entry.id, getInfoPushCategory(entry)])
            ),
        [entries]
    );
    const categories: InfoPushCategorySummary[] = useMemo(
        () => buildInfoPushCategories(entries),
        [entries]
    );
    const visibleEntries = useMemo(
        () =>
            entries.filter(
                (entry) => categoryById.get(entry.id) === activeCategory
            ),
        [activeCategory, categoryById, entries]
    );

    // 旧版 `await nextTick()` 后滚动；这里等目标分类 / 展开态提交完再滚。
    useEffect(() => {
        if (!pendingFocusId) {
            return;
        }
        const element = document.getElementById(`info-push-${pendingFocusId}`);
        element?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        setPendingFocusId('');
    }, [pendingFocusId]);

    const toggleExpanded = useCallback((id: string) => {
        setExpandedIds((current) => {
            const next = new Set(current);
            if (!next.delete(id)) {
                next.add(id);
            }
            return next;
        });
    }, []);

    const focusEntry = useCallback(
        (id: string) => {
            const category = categoryById.get(id);
            if (category) {
                setActiveCategory(category);
            }
            setExpandedIds((current) => new Set(current).add(id));
            setPendingFocusId(id);
        },
        [categoryById]
    );

    const reload = useCallback(() => {
        void load(actingUserId);
    }, [actingUserId, load]);

    return {
        activeCategory,
        categories,
        categoryById,
        entries,
        error,
        expandedIds,
        focusEntry,
        itemsById,
        reload,
        setActiveCategory,
        status,
        toggleExpanded,
        visibleEntries
    };
}
