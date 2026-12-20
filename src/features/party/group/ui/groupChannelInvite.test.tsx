// @vitest-environment jsdom

// 群组频道页「按用户 ID 邀请进频道」：输入框收集 VRChat 用户 ID，提交后发「进入频道」的邀请
// （与「邀请好友」浮层同一套行为），成功 / 失败各给一句本地化提示；输入框打开期间切了账号
// 就不再发请求。

import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    prompt: vi.fn(
        (): Promise<{ ok: boolean; reason: string; value?: string }> =>
            Promise.resolve({
                ok: true,
                reason: 'confirm',
                value: 'usr_target'
            })
    ),
    // 只用来断言「不再发 VRChat 入群邀请」。
    sendGroupInvite: vi.fn(() => Promise.resolve()),
    inviteToChannel: vi.fn(
        (): Promise<{ ok: true } | { ok: false; error: unknown }> =>
            Promise.resolve({ ok: true })
    ),
    toastAdd: vi.fn()
}));

vi.mock('@/repositories/groupProfileRepository', () => ({
    default: { sendGroupInvite: mocks.sendGroupInvite }
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd, close: vi.fn() }
}));

vi.mock('@/state/modalStore', () => ({
    useModalStore: <T,>(selector: (state: unknown) => T): T =>
        selector({ prompt: mocks.prompt })
}));

// 会话层由 `./core` 桥接：这里只给「邀请进入频道」。
vi.mock('./core', () => ({
    runGroupChannelAction: async (action: (controller: unknown) => unknown) => {
        try {
            return await action({
                inviteToChannel: mocks.inviteToChannel
            });
        } catch {
            return null;
        }
    }
}));

import { useRuntimeStore } from '@/state/runtimeStore';

import { useGroupChannelInvite } from './groupChannelInvite';

/** 让频道邀请以某个错误码失败。 */
function failWith(code: string) {
    mocks.inviteToChannel.mockImplementation(() =>
        Promise.resolve({
            ok: false,
            error: Object.assign(new Error(code), { code })
        })
    );
}

async function invite() {
    const { result } = renderHook(() => useGroupChannelInvite('grp_1'));
    result.current();

    await waitFor(() => {
        expect(mocks.toastAdd).toHaveBeenCalled();
    });
    return mocks.toastAdd.mock.calls.at(-1)?.[0];
}

beforeEach(() => {
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: 'usr_me' }
    }));
    mocks.sendGroupInvite.mockReset();
    mocks.sendGroupInvite.mockResolvedValue(undefined);
    mocks.inviteToChannel.mockReset();
    mocks.inviteToChannel.mockResolvedValue({ ok: true });
    mocks.toastAdd.mockReset();
    mocks.prompt.mockReset();
    mocks.prompt.mockResolvedValue({
        ok: true,
        reason: 'confirm',
        value: 'usr_target'
    });
});

describe('useGroupChannelInvite 按用户 ID 邀请进频道', () => {
    it('输入 ID 后发「进入频道」的邀请（不再发 VRChat 入群邀请）', async () => {
        const { result } = renderHook(() => useGroupChannelInvite('grp_1'));
        result.current();

        await waitFor(() => {
            expect(mocks.inviteToChannel).toHaveBeenCalledWith(
                'grp_1',
                'usr_target'
            );
        });
        expect(mocks.sendGroupInvite).not.toHaveBeenCalled();
        // 输入框标题用「按用户 ID 邀请进频道」。
        expect(mocks.prompt).toHaveBeenCalledWith(
            expect.objectContaining({
                title: 'view.channel_group.invite_by_user_id_title'
            })
        );
    });

    it('成功 → 「已邀请进频道」', async () => {
        await expect(invite()).resolves.toEqual({
            type: 'success',
            title: 'view.channel_group.invite_channel_invited'
        });
    });

    it('target_offline → 专门的原因', async () => {
        failWith('target_offline');
        await expect(invite()).resolves.toEqual({
            type: 'error',
            title: 'view.channel_group.invite_target_offline'
        });
    });

    it('其它失败原因 → 通用错误文案', async () => {
        failWith('rate_limited');
        await expect(invite()).resolves.toEqual({
            type: 'error',
            title: 'view.channel_group.errors.rate_limited'
        });
    });

    it('取消输入框：不发任何请求', async () => {
        mocks.prompt.mockResolvedValue({ ok: false, reason: 'cancel' });
        const { result } = renderHook(() => useGroupChannelInvite('grp_1'));
        result.current();

        await waitFor(() => {
            expect(mocks.prompt).toHaveBeenCalled();
        });
        expect(mocks.inviteToChannel).not.toHaveBeenCalled();
        expect(mocks.sendGroupInvite).not.toHaveBeenCalled();
        expect(mocks.toastAdd).not.toHaveBeenCalled();
    });

    it('输入框打开期间切换账号：不再发请求，只给一条提示', async () => {
        let resolvePrompt:
            | ((value: { ok: boolean; reason: string; value: string }) => void)
            | undefined;
        mocks.prompt.mockImplementation(
            () =>
                new Promise<{
                    ok: boolean;
                    reason: string;
                    value: string;
                }>((resolve) => {
                    resolvePrompt = resolve;
                })
        );
        const { result } = renderHook(() => useGroupChannelInvite('grp_1'));
        result.current();
        await waitFor(() => {
            expect(mocks.prompt).toHaveBeenCalled();
        });

        act(() => {
            useRuntimeStore.setState((state) => ({
                auth: { ...state.auth, currentUserId: 'usr_other_account' }
            }));
        });
        await act(async () => {
            resolvePrompt?.({
                ok: true,
                reason: 'confirm',
                value: 'usr_target'
            });
            await new Promise((resolve) => setTimeout(resolve, 0));
        });

        expect(mocks.inviteToChannel).not.toHaveBeenCalled();
        expect(mocks.sendGroupInvite).not.toHaveBeenCalled();
        expect(mocks.toastAdd).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'info',
                title: 'view.channel_group.invite_account_changed'
            })
        );
    });

    it('留空：不发任何请求', async () => {
        mocks.prompt.mockResolvedValue({
            ok: true,
            reason: 'confirm',
            value: '   '
        });
        const { result } = renderHook(() => useGroupChannelInvite('grp_1'));
        result.current();

        await waitFor(() => {
            expect(mocks.prompt).toHaveBeenCalled();
        });
        expect(mocks.inviteToChannel).not.toHaveBeenCalled();
        expect(mocks.toastAdd).not.toHaveBeenCalled();
    });
});
