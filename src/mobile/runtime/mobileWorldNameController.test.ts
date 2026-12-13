import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useMobileWorldNameStore } from '../state/mobileWorldNameStore';

const appWorldSummariesGet = vi.fn();

vi.mock('../bindings', () => ({
    commands: {
        appWorldSummariesGet: (...args: unknown[]) =>
            appWorldSummariesGet(...args)
    }
}));

const { requestMobileWorldNames } = await import('./mobileWorldNameController');

function summaries(names: Record<string, string>) {
    return Object.fromEntries(
        Object.entries(names).map(([id, name]) => [id, { name }])
    );
}

async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('mobileWorldNameController', () => {
    beforeEach(() => {
        appWorldSummariesGet.mockReset();
        useMobileWorldNameStore.getState().reset();
    });

    it('batches ids from the same tick into one local lookup', async () => {
        appWorldSummariesGet.mockResolvedValue(
            summaries({ wrld_a: 'World A', wrld_b: 'World B' })
        );

        requestMobileWorldNames(['wrld_a']);
        requestMobileWorldNames(['wrld_b', '']);
        await settle();

        expect(appWorldSummariesGet).toHaveBeenCalledTimes(1);
        expect(appWorldSummariesGet).toHaveBeenCalledWith(
            ['wrld_a', 'wrld_b'],
            null
        );
        const { namesById } = useMobileWorldNameStore.getState();
        expect(namesById.wrld_a).toBe('World A');
        expect(namesById.wrld_b).toBe('World B');
    });

    it('does not re-request resolved worlds or recent misses', async () => {
        appWorldSummariesGet.mockResolvedValue(
            summaries({ wrld_a: 'World A' })
        );

        requestMobileWorldNames(['wrld_a', 'wrld_miss']);
        await settle();
        requestMobileWorldNames(['wrld_a', 'wrld_miss']);
        await settle();

        expect(appWorldSummariesGet).toHaveBeenCalledTimes(1);
    });

    it('splits large requests into batches', async () => {
        appWorldSummariesGet.mockResolvedValue({});
        const ids = Array.from({ length: 45 }, (_, index) => `wrld_${index}`);

        requestMobileWorldNames(ids);
        await settle();

        expect(appWorldSummariesGet).toHaveBeenCalledTimes(2);
        expect(appWorldSummariesGet.mock.calls[0][0]).toHaveLength(40);
        expect(appWorldSummariesGet.mock.calls[1][0]).toHaveLength(5);
    });

    it('degrades to no world name when the command fails', async () => {
        appWorldSummariesGet.mockRejectedValue(new Error('command missing'));

        requestMobileWorldNames(['wrld_a']);
        await settle();

        expect(useMobileWorldNameStore.getState().namesById).toEqual({});
        // 失败也记一次尝试：滚动列表时不会反复重试打爆后端。
        requestMobileWorldNames(['wrld_a']);
        await settle();
        expect(appWorldSummariesGet).toHaveBeenCalledTimes(1);
    });
});
