// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    biliLiveRoomInfo: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({ commands: commandMocks }));

import { parseLiveRoomInfo, useLiveRoomInfo } from './useLiveRoomInfo';

const ROOM = 7734200;

const RAW = {
    roomId: ROOM,
    uid: 10086,
    liveStatus: 1,
    uname: '主播甲',
    face: 'https://i0.hdslb.com/face.jpg',
    fans: 123_456,
    officialDesc: '虚拟主播区 UP 主',
    medalName: '粉丝牌'
};

async function flush() {
    await act(async () => {
        await Promise.resolve();
    });
}

beforeEach(() => {
    commandMocks.biliLiveRoomInfo.mockReset();
    commandMocks.biliLiveRoomInfo.mockResolvedValue(RAW);
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('parseLiveRoomInfo', () => {
    it('parses the documented shape', () => {
        expect(parseLiveRoomInfo(RAW)).toEqual({
            roomId: ROOM,
            uid: 10086,
            liveStatus: 1,
            uname: '主播甲',
            face: 'https://i0.hdslb.com/face.jpg',
            fans: 123_456,
            officialDesc: '虚拟主播区 UP 主',
            medalName: '粉丝牌'
        });
    });

    it('accepts numeric strings and trims text', () => {
        expect(
            parseLiveRoomInfo({
                roomId: String(ROOM),
                uid: '10086',
                liveStatus: '2',
                uname: '  主播甲  ',
                face: ' https://i0.hdslb.com/face.jpg ',
                fans: '123456',
                officialDesc: ' 虚拟主播区 UP 主 ',
                medalName: ' 粉丝牌 '
            })
        ).toEqual({
            roomId: ROOM,
            uid: 10086,
            liveStatus: 2,
            uname: '主播甲',
            face: 'https://i0.hdslb.com/face.jpg',
            fans: 123_456,
            officialDesc: '虚拟主播区 UP 主',
            medalName: '粉丝牌'
        });
    });

    it('falls back to null for missing and null fields', () => {
        expect(parseLiveRoomInfo({ roomId: ROOM })).toEqual({
            roomId: ROOM,
            uid: 0,
            liveStatus: 0,
            uname: null,
            face: null,
            fans: null,
            officialDesc: null,
            medalName: null
        });
        expect(
            parseLiveRoomInfo({
                roomId: ROOM,
                uid: null,
                liveStatus: null,
                uname: null,
                face: null,
                fans: null,
                officialDesc: null,
                medalName: null
            })
        ).toEqual({
            roomId: ROOM,
            uid: 0,
            liveStatus: 0,
            uname: null,
            face: null,
            fans: null,
            officialDesc: null,
            medalName: null
        });
    });

    it('treats blank text and unusable numbers as no data', () => {
        expect(
            parseLiveRoomInfo({
                roomId: ROOM,
                uid: 'abc',
                liveStatus: Number.NaN,
                uname: '   ',
                face: '',
                fans: 'many',
                officialDesc: ' ',
                medalName: 42
            })
        ).toEqual({
            roomId: ROOM,
            uid: 0,
            liveStatus: 0,
            uname: null,
            face: null,
            fans: null,
            officialDesc: null,
            medalName: null
        });
    });

    it('rejects payloads that are not objects', () => {
        expect(parseLiveRoomInfo(undefined)).toBeNull();
        expect(parseLiveRoomInfo(null)).toBeNull();
        expect(parseLiveRoomInfo('nope')).toBeNull();
        expect(parseLiveRoomInfo([])).toBeNull();
        expect(parseLiveRoomInfo(42)).toBeNull();
    });
});

describe('useLiveRoomInfo', () => {
    it('requests the room once and exposes the parsed info', async () => {
        const { result } = renderHook(() => useLiveRoomInfo(ROOM));
        expect(result.current.loading).toBe(true);
        expect(result.current.info).toBeNull();

        await flush();

        expect(commandMocks.biliLiveRoomInfo).toHaveBeenCalledTimes(1);
        expect(commandMocks.biliLiveRoomInfo).toHaveBeenCalledWith(ROOM);
        expect(result.current.loading).toBe(false);
        expect(result.current.info).toEqual(parseLiveRoomInfo(RAW));
    });

    it('keeps null fields usable when the response misses them', async () => {
        commandMocks.biliLiveRoomInfo.mockResolvedValueOnce({ roomId: ROOM });
        const { result } = renderHook(() => useLiveRoomInfo(ROOM));
        await flush();

        expect(result.current.info).toEqual({
            roomId: ROOM,
            uid: 0,
            liveStatus: 0,
            uname: null,
            face: null,
            fans: null,
            officialDesc: null,
            medalName: null
        });
    });

    it('stays silent when the request fails', async () => {
        commandMocks.biliLiveRoomInfo.mockRejectedValueOnce(
            new Error('bili:api_error: 房间不存在')
        );
        const { result } = renderHook(() => useLiveRoomInfo(ROOM));
        await flush();

        expect(result.current.info).toBeNull();
        expect(result.current.loading).toBe(false);
    });

    it('stays silent when the response is not usable', async () => {
        commandMocks.biliLiveRoomInfo.mockResolvedValueOnce(null);
        const { result } = renderHook(() => useLiveRoomInfo(ROOM));
        await flush();

        expect(result.current.info).toBeNull();
        expect(result.current.loading).toBe(false);
    });

    it('requests again when the room changes and drops the old info', async () => {
        const { result, rerender } = renderHook(
            (room: number) => useLiveRoomInfo(room),
            { initialProps: ROOM }
        );
        await flush();
        expect(result.current.info?.uname).toBe('主播甲');

        commandMocks.biliLiveRoomInfo.mockResolvedValueOnce({
            ...RAW,
            roomId: ROOM + 1,
            uname: '主播乙',
            fans: 2
        });
        rerender(ROOM + 1);
        expect(result.current.info).toBeNull();
        await flush();

        expect(commandMocks.biliLiveRoomInfo).toHaveBeenCalledTimes(2);
        expect(commandMocks.biliLiveRoomInfo).toHaveBeenLastCalledWith(
            ROOM + 1
        );
        expect(result.current.info?.uname).toBe('主播乙');
        expect(result.current.info?.fans).toBe(2);
    });

    it('ignores a response that arrives after the room changed', async () => {
        let resolveFirst: () => void = () => undefined;
        commandMocks.biliLiveRoomInfo.mockImplementation((room: number) =>
            room === ROOM
                ? new Promise((resolve) => {
                      resolveFirst = () => {
                          resolve({ ...RAW, uname: '旧房间' });
                      };
                  })
                : Promise.resolve({ ...RAW, roomId: room, uname: '新房间' })
        );
        const { result, rerender } = renderHook(
            (room: number) => useLiveRoomInfo(room),
            { initialProps: ROOM }
        );

        rerender(ROOM + 1);
        await flush();
        expect(result.current.info?.uname).toBe('新房间');

        // 旧房间的响应现在才到：不能盖掉新房间的资料。
        await act(async () => {
            resolveFirst();
            await Promise.resolve();
        });

        expect(commandMocks.biliLiveRoomInfo).toHaveBeenLastCalledWith(
            ROOM + 1
        );
        expect(result.current.info?.roomId).toBe(ROOM + 1);
        expect(result.current.info?.uname).toBe('新房间');
    });

    it('asks again on reload', async () => {
        const { result } = renderHook(() => useLiveRoomInfo(ROOM));
        await flush();
        expect(commandMocks.biliLiveRoomInfo).toHaveBeenCalledTimes(1);

        act(() => {
            result.current.reload();
        });
        await flush();

        expect(commandMocks.biliLiveRoomInfo).toHaveBeenCalledTimes(2);
        expect(commandMocks.biliLiveRoomInfo).toHaveBeenLastCalledWith(ROOM);
    });

    it('does not call the command for an unusable room id', async () => {
        const { result } = renderHook(() => useLiveRoomInfo(0));
        await flush();

        expect(commandMocks.biliLiveRoomInfo).not.toHaveBeenCalled();
        expect(result.current.info).toBeNull();
        expect(result.current.loading).toBe(false);
    });
});
