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

import { useFriendNumberRemapStore } from './friendNumberRemapStore';

describe('friendNumberRemapStore', () => {
    beforeEach(() => {
        configValues.clear();
        getBool.mockClear();
        setBool.mockClear();
        useFriendNumberRemapStore.setState({
            hydratedUserId: null,
            friendNumberRemap: false
        });
    });

    it('默认关闭，并按账号读取持久化开关（账号隔离）', async () => {
        await useFriendNumberRemapStore.getState().loadFriendNumberRemap(null);
        expect(useFriendNumberRemapStore.getState().friendNumberRemap).toBe(
            false
        );

        configValues.set('VRCX_friendNumberRemap_usr_a', true);
        await useFriendNumberRemapStore
            .getState()
            .loadFriendNumberRemap('usr_a');
        expect(getBool).toHaveBeenLastCalledWith(
            'VRCX_friendNumberRemap_usr_a',
            false
        );
        expect(useFriendNumberRemapStore.getState().friendNumberRemap).toBe(
            true
        );

        // 切换到另一账号：读取该账号自己的持久化值。
        await useFriendNumberRemapStore
            .getState()
            .loadFriendNumberRemap('usr_b');
        expect(useFriendNumberRemapStore.getState().friendNumberRemap).toBe(
            false
        );
    });

    it('开关写入按账号隔离的配置键', async () => {
        await useFriendNumberRemapStore
            .getState()
            .loadFriendNumberRemap('usr_a');

        useFriendNumberRemapStore.getState().setFriendNumberRemap(true);
        await Promise.resolve();
        expect(setBool).toHaveBeenCalledWith(
            'VRCX_friendNumberRemap_usr_a',
            true
        );
        expect(useFriendNumberRemapStore.getState().friendNumberRemap).toBe(
            true
        );
        // usr_b 的配置不受影响。
        expect(configValues.has('VRCX_friendNumberRemap_usr_b')).toBe(false);
    });

    it('未加载账号时切换开关只更新内存，不写配置', async () => {
        useFriendNumberRemapStore.getState().setFriendNumberRemap(true);
        expect(setBool).not.toHaveBeenCalled();
        expect(useFriendNumberRemapStore.getState().friendNumberRemap).toBe(
            true
        );
    });

    it('读取失败时按默认关闭处理且不反复重试', async () => {
        getBool.mockRejectedValueOnce(new Error('db unavailable'));
        await useFriendNumberRemapStore
            .getState()
            .loadFriendNumberRemap('usr_c');
        expect(useFriendNumberRemapStore.getState().friendNumberRemap).toBe(
            false
        );
        expect(useFriendNumberRemapStore.getState().hydratedUserId).toBe(
            'usr_c'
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
        expect(useFriendNumberRemapStore.getState().friendNumberRemap).toBe(
            true
        );

        useFriendNumberRemapStore.getState().resetFriendNumberRemap();
        expect(useFriendNumberRemapStore.getState().friendNumberRemap).toBe(
            false
        );
        expect(useFriendNumberRemapStore.getState().hydratedUserId).toBeNull();
    });
});
