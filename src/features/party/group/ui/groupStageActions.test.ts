// 群组频道左栏入口用的小动作：参加一起听后跳网易云、进放映厅。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const controllerMocks = vi.hoisted(() => ({
    setStage: vi.fn()
}));

const toastMocks = vi.hoisted(() => ({ add: vi.fn(), close: vi.fn() }));

vi.mock('../groupChannelController', () => ({
    groupChannelController: {
        setStage: (groupId: string, stage: 'listen' | 'watch' | null) =>
            controllerMocks.setStage(groupId, stage)
    }
}));

vi.mock('@/services/toastService', () => ({ toast: toastMocks }));

import {
    GROUP_CHANNEL_CINEMA_ROUTE,
    buildGroupChannelCinemaRoute,
    joinGroupListen,
    openGroupCinema
} from './groupStageActions';

beforeEach(() => {
    controllerMocks.setStage.mockReset();
    controllerMocks.setStage.mockResolvedValue({});
    toastMocks.add.mockReset();
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('groupStageActions', () => {
    it('放映厅路由：/channel/group/:groupId/cinema', () => {
        expect(GROUP_CHANNEL_CINEMA_ROUTE).toBe(
            '/channel/group/:groupId/cinema'
        );
        expect(buildGroupChannelCinemaRoute('grp_1')).toBe(
            '/channel/group/grp_1/cinema'
        );
    });

    it('openGroupCinema：跳到放映厅，不自己发请求（页面自己参加放映厅）', () => {
        const navigate = vi.fn();
        openGroupCinema('grp_1', navigate);

        expect(navigate).toHaveBeenCalledWith('/channel/group/grp_1/cinema');
        expect(controllerMocks.setStage).not.toHaveBeenCalled();
    });

    it('joinGroupListen：参加群组频道的一起听，然后跳网易云', async () => {
        const navigate = vi.fn();
        const ok = await joinGroupListen('grp_1', navigate);

        expect(ok).toBe(true);
        expect(controllerMocks.setStage).toHaveBeenCalledWith(
            'grp_1',
            'listen'
        );
        expect(navigate).toHaveBeenCalledWith('/netease-music');
        expect(toastMocks.add).not.toHaveBeenCalled();
    });

    it('joinGroupListen：失败时弹提示、不跳转', async () => {
        controllerMocks.setStage.mockRejectedValueOnce({ code: 'busy' });
        const navigate = vi.fn();
        const ok = await joinGroupListen('grp_1', navigate);

        expect(ok).toBe(false);
        expect(navigate).not.toHaveBeenCalled();
        // 提示走群组频道现成的提示函数：按错误码翻译成一句话（这里用真实的 i18n）。
        expect(toastMocks.add).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'error',
                title: expect.any(String)
            })
        );
        expect(toastMocks.add.mock.calls[0][0].title).not.toBe('');
    });

    it('没有群 id 时什么都不做', async () => {
        const navigate = vi.fn();
        openGroupCinema('  ', navigate);
        expect(await joinGroupListen('', navigate)).toBe(false);

        expect(navigate).not.toHaveBeenCalled();
        expect(controllerMocks.setStage).not.toHaveBeenCalled();
    });
});
