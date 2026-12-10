import type { FeedLiveStoreState } from '@/state/feedLiveStore';
import { useFeedLiveStore } from '@/state/feedLiveStore';

const FEED_LIVE_MERGE_WINDOW_MS = 250;

type FeedLiveMergeScheduler = {
    schedule(): void;
    cancel(): void;
};

function createFeedLiveMergeScheduler(
    runMerge: () => void
): FeedLiveMergeScheduler {
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let pending = false;

    function openWindow() {
        timerId = setTimeout(() => {
            timerId = null;
            if (!pending) {
                return;
            }
            pending = false;
            runMerge();
            openWindow();
        }, FEED_LIVE_MERGE_WINDOW_MS);
    }

    return {
        schedule() {
            if (timerId !== null) {
                pending = true;
                return;
            }
            runMerge();
            openWindow();
        },
        cancel() {
            if (timerId !== null) {
                clearTimeout(timerId);
                timerId = null;
            }
            pending = false;
        }
    };
}

export function subscribeFeedLiveMerge(
    runMerge: () => void,
    shouldMerge?: (state: FeedLiveStoreState) => boolean
): () => void {
    const scheduler = createFeedLiveMergeScheduler(runMerge);
    const unsubscribe = useFeedLiveStore.subscribe((state, previousState) => {
        // 多通道并行后 version 不再覆盖所有通道（sequence 空间各自独立），
        // revision 才是「有增量落地」的可靠信号；两者任一前进都触发归并。
        if (
            (state.version === previousState?.version &&
                state.revision === previousState?.revision) ||
            (shouldMerge && !shouldMerge(state))
        ) {
            return;
        }
        scheduler.schedule();
    });
    return () => {
        scheduler.cancel();
        unsubscribe();
    };
}
