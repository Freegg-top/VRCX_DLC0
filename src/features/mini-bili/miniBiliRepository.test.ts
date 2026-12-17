import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { commands } from '@/platform/tauri/bindings';

import { biliLiveRooms, biliLiveSearch } from './miniBiliRepository';

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        biliLiveRooms: vi.fn(),
        biliLiveSearch: vi.fn()
    }
}));

const liveRooms = vi.mocked(commands.biliLiveRooms);
const liveSearch = vi.mocked(commands.biliLiveSearch);

beforeEach(() => {
    liveRooms.mockReset();
    liveSearch.mockReset();
});

afterEach(() => {
    vi.clearAllMocks();
});

const rawRoom = {
    roomId: 7734200,
    title: '直播间标题',
    uname: '主播甲',
    cover: 'https://i0.hdslb.com/room.jpg',
    online: 12_345,
    areaName: '虚拟主播',
    liveStatus: 1
};

describe('biliLiveSearch', () => {
    it('把命令的原始返回映射成界面用的房间列表', async () => {
        liveSearch.mockResolvedValue({ hasMore: true, rooms: [rawRoom] });

        await expect(biliLiveSearch({ keyword: '虚拟主播' })).resolves.toEqual({
            hasMore: true,
            rooms: [rawRoom]
        });
        expect(liveSearch).toHaveBeenCalledWith('虚拟主播', 1);
    });

    it('页码原样传给命令', async () => {
        liveSearch.mockResolvedValue({ hasMore: false, rooms: [] });

        await biliLiveSearch({ keyword: 'a', page: 3 });

        expect(liveSearch).toHaveBeenCalledWith('a', 3);
    });

    it('缺字段与脏数据不会把整页搞崩', async () => {
        liveSearch.mockResolvedValue({
            hasMore: 0,
            rooms: [
                { roomId: 0, title: '没有房间号' },
                { roomId: '42', title: 123, uname: null, online: '7' },
                null,
                'x'
            ]
        });

        await expect(biliLiveSearch({ keyword: 'a' })).resolves.toEqual({
            hasMore: false,
            rooms: [
                {
                    roomId: 42,
                    title: '123',
                    uname: '',
                    cover: null,
                    online: 7,
                    areaName: '',
                    liveStatus: 1
                }
            ]
        });
    });

    it('命令返回的不是对象时给空列表', async () => {
        liveSearch.mockResolvedValue(null);

        await expect(biliLiveSearch({ keyword: 'a' })).resolves.toEqual({
            hasMore: false,
            rooms: []
        });
    });
});

describe('biliLiveRooms 与搜索共用同一套映射', () => {
    it('房间列表的映射结果与搜索一致', async () => {
        liveRooms.mockResolvedValue({ hasMore: true, rooms: [rawRoom] });

        await expect(biliLiveRooms({ areaId: 0, page: 2 })).resolves.toEqual({
            hasMore: true,
            rooms: [rawRoom]
        });
        expect(liveRooms).toHaveBeenCalledWith(0, 2, null);
    });
});
