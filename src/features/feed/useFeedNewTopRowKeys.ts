import { useEffect, useRef, useState } from 'react';

import { getFeedRowId, normalizeFeedId } from '@/components/feed/feedRows';
import type { FeedRow } from '@/components/feed/feedTypes';

const NEW_ROW_FEEDBACK_MS = 1600;
const NEW_ROW_ANIMATION_LIMIT = 6;

/**
 * 两行的行键入参是否完全一致。
 *
 * 比较项与 `getFeedRowId` 的拼键入参一一对应（owner / type，以及 rowId 分支的
 * sourceRank + rowId、无 rowId 分支的 created_at + userId + location），因此
 * 「判为相等 ⟹ 行键相等」。反向不成立也无所谓：判不相等时退回真实拼键，
 * 结果与全量重算逐位一致，不会把键不同的两行错配成同一个键。
 */
function sameFeedRowKeyInputs(
    left: FeedRow | null | undefined,
    right: FeedRow | null | undefined
): boolean {
    if (left === right) {
        return true;
    }
    if (
        left?.ownerUserId !== right?.ownerUserId &&
        normalizeFeedId(left?.ownerUserId) !==
            normalizeFeedId(right?.ownerUserId)
    ) {
        return false;
    }
    if ((left?.type ?? '') !== (right?.type ?? '')) {
        return false;
    }
    const leftHasRowId = left?.rowId != null;
    if (leftHasRowId !== (right?.rowId != null)) {
        return false;
    }
    if (leftHasRowId) {
        return (
            (left?.sourceRank ?? '') === (right?.sourceRank ?? '') &&
            left?.rowId === right?.rowId
        );
    }
    return (
        (left?.created_at ?? '') === (right?.created_at ?? '') &&
        (left?.userId ?? '') === (right?.userId ?? '') &&
        (left?.location ?? '') === (right?.location ?? '')
    );
}

/**
 * 增量求一批行的行键。
 *
 * 实时推送每 250ms 归并一次，行数组通常只是「顶部插入几条 + 其余原样」，
 * 全量 `rows.map(getFeedRowId)` 会为窗口内每一行重拼一次字符串。这里把上一帧的
 * 行与键作为基准，先按内容对齐出公共前缀（追加/原样）与公共后缀（顶部插入），
 * 只对中间真正变化的行拼键，其余直接复用上一帧已算好的键。
 *
 * 等价性：复用只在 `sameFeedRowKeyInputs` 判为相等时发生，而该判定蕴含键相等；
 * 中间段一旦出现空键（`filter(Boolean)` 会改变下标对齐）就整体回退全量重算，
 * 因此返回值与 `rows.map(getFeedRowId).filter(Boolean)` 恒等。
 */
export function resolveFeedRowKeys(
    rows: readonly FeedRow[],
    previousRows: readonly FeedRow[],
    previousKeys: readonly string[]
): string[] {
    const canReuse = previousKeys.length === previousRows.length;
    const rowCount = rows.length;
    const alignedCount = canReuse ? Math.min(rowCount, previousRows.length) : 0;
    let prefix = 0;
    while (
        prefix < alignedCount &&
        sameFeedRowKeyInputs(rows[prefix], previousRows[prefix])
    ) {
        prefix += 1;
    }
    let suffix = 0;
    while (
        suffix < alignedCount - prefix &&
        sameFeedRowKeyInputs(
            rows[rowCount - 1 - suffix],
            previousRows[previousRows.length - 1 - suffix]
        )
    ) {
        suffix += 1;
    }
    if (prefix + suffix > 0) {
        const changedKeys = rows
            .slice(prefix, rowCount - suffix)
            .map(getFeedRowId);
        if (changedKeys.every(Boolean)) {
            return [
                ...previousKeys.slice(0, prefix),
                ...changedKeys,
                ...previousKeys.slice(previousKeys.length - suffix)
            ];
        }
    }
    return rows.map(getFeedRowId).filter(Boolean);
}

export function useFeedNewTopRowKeys(
    rows: FeedRow[],
    resetKey: string
): Set<string> {
    const previousRowsRef = useRef<readonly FeedRow[]>([]);
    const previousRowKeysRef = useRef<string[]>([]);
    const previousResetKeyRef = useRef(resetKey);
    const clearTimersRef = useRef(new Map<string, number>());
    const [newRowKeys, setNewRowKeys] = useState<Set<string>>(() => new Set());

    useEffect(() => {
        const timers = clearTimersRef.current;
        const previousKeys = previousRowKeysRef.current;
        const nextKeys = resolveFeedRowKeys(
            rows,
            previousRowsRef.current,
            previousKeys
        );
        previousRowsRef.current = rows;
        previousRowKeysRef.current = nextKeys;
        if (previousResetKeyRef.current !== resetKey) {
            previousResetKeyRef.current = resetKey;
            timers.forEach((timer) => {
                window.clearTimeout(timer);
            });
            timers.clear();
            setNewRowKeys(new Set());
            return;
        }

        if (!previousKeys.length || !nextKeys.length) {
            return;
        }

        const previousFirstIndex = nextKeys.indexOf(previousKeys[0]);
        if (previousFirstIndex <= 0) {
            return;
        }

        const arrivedKeys = nextKeys.slice(
            0,
            Math.min(previousFirstIndex, NEW_ROW_ANIMATION_LIMIT)
        );
        setNewRowKeys((current) => {
            const next = new Set(current);
            for (const key of arrivedKeys) {
                next.add(key);
            }
            return next;
        });
        for (const key of arrivedKeys) {
            const runningTimer = timers.get(key);
            if (runningTimer) {
                window.clearTimeout(runningTimer);
            }
            timers.set(
                key,
                window.setTimeout(() => {
                    timers.delete(key);
                    setNewRowKeys((current) => {
                        if (!current.has(key)) {
                            return current;
                        }
                        const next = new Set(current);
                        next.delete(key);
                        return next;
                    });
                }, NEW_ROW_FEEDBACK_MS)
            );
        }
    }, [resetKey, rows]);

    useEffect(() => {
        const timers = clearTimersRef.current;
        return () => {
            timers.forEach((timer) => {
                window.clearTimeout(timer);
            });
            timers.clear();
        };
    }, []);

    return newRowKeys;
}
