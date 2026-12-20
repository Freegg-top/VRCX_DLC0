// @vitest-environment jsdom

// 频道设置对话框（仅群主）：频道名 + 「加入频道前核实群成员身份」开关——默认关、说明文字
// 随开关切换、每次打开按频道当前值重置、保存时把两项一起交给控制器，成功后提示「频道设置已更新」。
//
// 核心模块（store / controller）由另一位同事并行实现，这里 mock 掉桥接模块 `./core`。

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    controller: {
        updateChannel: vi.fn(() => Promise.resolve())
    },
    toast: { add: vi.fn(), close: vi.fn() }
}));

vi.mock('./core', () => ({
    useGroupChannelStore: <T,>(selector: (state: unknown) => T): T =>
        selector({}),
    runGroupChannelAction: async (action: (controller: unknown) => unknown) =>
        action(mocks.controller),
    runGroupChannelActionDetailed: async (
        action: (controller: unknown) => unknown
    ) => {
        try {
            return { ok: true, value: await action(mocks.controller) };
        } catch (error) {
            return { ok: false, error };
        }
    }
}));

vi.mock('@/services/toastService', () => ({ toast: mocks.toast }));

import type { GroupChannelInfo } from './core';
import { GroupChannelSettingsDialog } from './GroupChannelSettingsDialog';
import { makeSnapshot } from './groupChannelTestFixtures';

function renderDialog(
    channelOverrides: Partial<GroupChannelInfo> = {},
    onOpenChange: (open: boolean) => void = vi.fn()
) {
    const channel: GroupChannelInfo = {
        ...makeSnapshot().channel,
        ...channelOverrides
    };
    const view = render(
        <GroupChannelSettingsDialog
            open
            onOpenChange={onOpenChange}
            channel={channel}
        />
    );
    return { view, channel, onOpenChange };
}

function verifySwitch(): HTMLElement {
    return screen.getByTestId('group-settings-verify');
}

function hintText(): string | null {
    return screen.getByTestId('group-settings-verify-hint').textContent;
}

beforeEach(() => {
    mocks.controller.updateChannel.mockImplementation(() => Promise.resolve());
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe('GroupChannelSettingsDialog 核实开关', () => {
    it('频道没带 verifyRequired（旧服务器）：不显示开关，保存时只提交频道名', async () => {
        const user = userEvent.setup();
        renderDialog({ verifyRequired: undefined });
        expect(screen.queryByTestId('group-settings-verify')).toBeNull();
        expect(screen.queryByTestId('group-settings-verify-hint')).toBeNull();

        await user.click(screen.getByTestId('group-settings-save'));

        await waitFor(() => {
            expect(mocks.controller.updateChannel).toHaveBeenCalledWith({
                title: '摸鱼群频道'
            });
        });
    });

    it('频道 verifyRequired 为 false：开关未选中，说明是「关闭」那条', () => {
        renderDialog({ verifyRequired: false });
        expect(verifySwitch().getAttribute('aria-checked')).toBe('false');
        expect(hintText()).toBe('view.channel_group.settings_verify_off_hint');
    });

    it('频道已经开着核实：打开对话框时开关是选中的，说明是「打开」那条', () => {
        renderDialog({ verifyRequired: true });
        expect(verifySwitch().getAttribute('aria-checked')).toBe('true');
        expect(hintText()).toBe('view.channel_group.settings_verify_on_hint');
    });

    it('点开关：选中状态与说明文字跟着换', async () => {
        const user = userEvent.setup();
        renderDialog();

        await user.click(verifySwitch());
        expect(verifySwitch().getAttribute('aria-checked')).toBe('true');
        expect(hintText()).toBe('view.channel_group.settings_verify_on_hint');

        await user.click(verifySwitch());
        expect(verifySwitch().getAttribute('aria-checked')).toBe('false');
        expect(hintText()).toBe('view.channel_group.settings_verify_off_hint');
    });

    it('每次打开都重置成频道当前的值（上次点过也不留）', async () => {
        const user = userEvent.setup();
        const { view, channel } = renderDialog({ verifyRequired: true });

        await user.click(verifySwitch());
        expect(verifySwitch().getAttribute('aria-checked')).toBe('false');

        view.rerender(
            <GroupChannelSettingsDialog
                open={false}
                onOpenChange={vi.fn()}
                channel={channel}
            />
        );
        view.rerender(
            <GroupChannelSettingsDialog
                open
                onOpenChange={vi.fn()}
                channel={channel}
            />
        );
        expect(verifySwitch().getAttribute('aria-checked')).toBe('true');
    });
});

describe('GroupChannelSettingsDialog 保存', () => {
    it('打开核实后保存：频道名与 verifyRequired 一起交给控制器，成功后提示并关闭', async () => {
        const user = userEvent.setup();
        const { onOpenChange } = renderDialog();

        await user.click(verifySwitch());
        await user.click(screen.getByTestId('group-settings-save'));

        await waitFor(() => {
            expect(mocks.controller.updateChannel).toHaveBeenCalledWith({
                title: '摸鱼群频道',
                verifyRequired: true
            });
        });
        expect(mocks.controller.updateChannel).toHaveBeenCalledTimes(1);
        expect(mocks.toast.add).toHaveBeenCalledWith({
            type: 'success',
            title: 'view.channel_group.settings_saved'
        });
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('没碰开关就保存：按频道当前的值提交（关）', async () => {
        const user = userEvent.setup();
        renderDialog({ verifyRequired: false });

        const name = screen.getByTestId('group-settings-name');
        await user.clear(name);
        await user.type(name, '新名字');
        await user.click(screen.getByTestId('group-settings-save'));

        await waitFor(() => {
            expect(mocks.controller.updateChannel).toHaveBeenCalledWith({
                title: '新名字',
                verifyRequired: false
            });
        });
    });

    it('频道名是空的：不提交，只在对话框里报错', async () => {
        const user = userEvent.setup();
        renderDialog();

        await user.clear(screen.getByTestId('group-settings-name'));
        await user.click(screen.getByTestId('group-settings-save'));

        expect(mocks.controller.updateChannel).not.toHaveBeenCalled();
        expect(screen.getByTestId('group-settings-error').textContent).toBe(
            'view.channel_group.settings_name_empty'
        );
    });

    it('保存失败：对话框里报错、弹错误提示，不关对话框', async () => {
        const user = userEvent.setup();
        mocks.controller.updateChannel.mockImplementation(() =>
            Promise.reject({ code: 'forbidden' })
        );
        const { onOpenChange } = renderDialog();

        await user.click(screen.getByTestId('group-settings-save'));

        await waitFor(() => {
            expect(screen.getByTestId('group-settings-error').textContent).toBe(
                'view.channel_group.errors.forbidden'
            );
        });
        expect(mocks.toast.add).toHaveBeenCalledWith({
            type: 'error',
            title: 'view.channel_group.errors.forbidden'
        });
        expect(onOpenChange).not.toHaveBeenCalledWith(false);
    });
});
