import { beforeEach, describe, expect, it, vi } from 'vitest';

const { configValues, getBool, setBool } = vi.hoisted(() => {
    const configValues = new Map<string, boolean>();
    const getBool = vi.fn(async (key: string, defaultValue?: boolean) =>
        configValues.has(key) ? configValues.get(key) : (defaultValue ?? false)
    );
    const setBool = vi.fn(async (key: string, value: boolean) => {
        configValues.set(key, value);
        return null;
    });
    return { configValues, getBool, setBool };
});

vi.mock('@/repositories/configRepository', () => ({
    default: { getBool, setBool }
}));

import {
    selectFriendNumberRemap,
    useFriendNumberRemapStore
} from './friendNumberRemapStore';

function enabledFor(userId: string | null) {
    return selectFriendNumberRemap(userId)(
        useFriendNumberRemapStore.getState()
    );
}

describe('friendNumberRemapStore', () => {
    beforeEach(() => {
        configValues.clear();
        getBool.mockClear();
        setBool.mockClear();
        useFriendNumberRemapStore.getState().resetFriendNumberRemap();
    });

    it('默认关闭，并按账号读取持久化开关（账号隔离）', async () => {
        expect(enabledFor('usr_a')).toBe(false);
        expect(enabledFor(null)).toBe(false);

        configValues.set('VRCX_friendNumberRemap_usr_a', true);
        await useFriendNumberRemapStore
            .getState()
            .loadFriendNumberRemap('usr_a');
        expect(getBool).toHaveBeenLastCalledWith(
            'VRCX_friendNumberRemap_usr_a',
            false
        );
        expect(enabledFor('usr_a')).toBe(true);

        // 另一个账号读它自己的持久化值（默认关），互不影响。
        await useFriendNumberRemapStore
            .getState()
            .loadFriendNumberRemap('usr_b');
        expect(enabledFor('usr_b')).toBe(false);
        expect(enabledFor('usr_a')).toBe(true);
    });

    it('开关写入按账号隔离的配置键', async () => {
        await useFriendNumberRemapStore
            .getState()
            .loadFriendNumberRemap('usr_a');

        useFriendNumberRemapStore
            .getState()
            .setFriendNumberRemap('usr_a', true);
        await Promise.resolve();
        expect(setBool).toHaveBeenCalledWith(
            'VRCX_friendNumberRemap_usr_a',
            true
        );
        expect(enabledFor('usr_a')).toBe(true);
        expect(enabledFor('usr_b')).toBe(false);
        // usr_b 的配置不受影响。
        expect(configValues.has('VRCX_friendNumberRemap_usr_b')).toBe(false);
    });

    it('两个账号的开关值各存一份，互不串台', async () => {
        configValues.set('VRCX_friendNumberRemap_usr_a', true);
        configValues.set('VRCX_friendNumberRemap_usr_b', false);
        await useFriendNumberRemapStore
            .getState()
            .loadFriendNumberRemap('usr_a');
        await useFriendNumberRemapStore
            .getState()
            .loadFriendNumberRemap('usr_b');

        // 聚焦副号时列表写的是它自己的键，不会把另一个账号的开关改掉。
        useFriendNumberRemapStore
            .getState()
            .setFriendNumberRemap('usr_b', true);
        await Promise.resolve();
        expect(setBool).toHaveBeenLastCalledWith(
            'VRCX_friendNumberRemap_usr_b',
            true
        );
        expect(enabledFor('usr_a')).toBe(true);
        expect(enabledFor('usr_b')).toBe(true);
        expect(configValues.get('VRCX_friendNumberRemap_usr_a')).toBe(true);
    });

    it('没有账号时切换开关什么都不做', () => {
        useFriendNumberRemapStore.getState().setFriendNumberRemap(null, true);
        expect(setBool).not.toHaveBeenCalled();
        expect(enabledFor(null)).toBe(false);
    });

    it('读取失败时按默认关闭处理且不反复重试', async () => {
        getBool.mockRejectedValueOnce(new Error('db unavailable'));
        await useFriendNumberRemapStore
            .getState()
            .loadFriendNumberRemap('usr_c');
        expect(enabledFor('usr_c')).toBe(false);
        expect(useFriendNumberRemapStore.getState().hydratedUserIds.usr_c).toBe(
            true
        );

        // 相同账号的第二次加载直接短路（已 hydration）。
        await useFriendNumberRemapStore
            .getState()
            .loadFriendNumberRemap('usr_c');
        expect(getBool).toHaveBeenCalledTimes(1);
    });

    it('登出/切换账号时复位内存态', async () => {
        configValues.set('VRCX_friendNumberRemap_usr_a', true);
        await useFriendNumberRemapStore
            .getState()
            .loadFriendNumberRemap('usr_a');
        expect(enabledFor('usr_a')).toBe(true);

        useFriendNumberRemapStore.getState().resetFriendNumberRemap();
        expect(enabledFor('usr_a')).toBe(false);
        expect(useFriendNumberRemapStore.getState().hydratedUserIds).toEqual(
            {}
        );
    });
});
