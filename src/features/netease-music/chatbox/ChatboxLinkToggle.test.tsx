// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hookMocks = vi.hoisted(() => ({
    state: {
        supported: true,
        linked: false,
        busy: false,
        error: null as string | null,
        setLinked: vi.fn(async () => undefined)
    }
}));

vi.mock('./useNeteaseChatboxLink', () => ({
    useNeteaseChatboxLink: () => hookMocks.state
}));

import { ChatboxLinkToggle } from './ChatboxLinkToggle';

function renderToggle() {
    const view = render(<ChatboxLinkToggle />);
    return {
        ...view,
        button: () => screen.getByTestId('ne-chatbox-link-toggle')
    };
}

beforeEach(() => {
    hookMocks.state = {
        supported: true,
        linked: false,
        busy: false,
        error: null,
        setLinked: vi.fn(async () => undefined)
    };
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('ChatboxLinkToggle', () => {
    it('未打开：图标按钮可点，提示「同步到聊天框」', async () => {
        const user = userEvent.setup();
        const { button } = renderToggle();

        expect(button().getAttribute('data-linked')).toBe('false');
        expect(button().title).toBe('view.netease_client.chatbox_link_off');
        expect((button() as HTMLButtonElement).disabled).toBe(false);
        expect(button().className).not.toContain('text-(--ne-accent)');

        await user.click(button());
        expect(hookMocks.state.setLinked).toHaveBeenCalledWith(true);
    });

    it('已打开：图标是网易云红，提示「已同步，点击关闭」', async () => {
        const user = userEvent.setup();
        hookMocks.state.linked = true;
        const { button } = renderToggle();

        expect(button().getAttribute('data-linked')).toBe('true');
        expect(button().getAttribute('aria-pressed')).toBe('true');
        expect(button().title).toBe('view.netease_client.chatbox_link_on');
        expect(button().className).toContain('text-(--ne-accent)');

        await user.click(button());
        expect(hookMocks.state.setLinked).toHaveBeenCalledWith(false);
    });

    it('环境不支持：按钮禁用，提示「当前环境不支持」', async () => {
        hookMocks.state.supported = false;
        const { button } = renderToggle();

        expect((button() as HTMLButtonElement).disabled).toBe(true);
        expect(button().title).toBe(
            'view.netease_client.chatbox_link_unsupported'
        );
    });

    it('切换中显示小转圈', () => {
        hookMocks.state.busy = true;
        const { button } = renderToggle();

        expect((button() as HTMLButtonElement).disabled).toBe(true);
        expect(button().querySelector('[data-slot="spinner"]')).toBeTruthy();
    });

    it('失败时在按钮下方显示一行小字，3 秒后消失', () => {
        vi.useFakeTimers();
        const { rerender } = render(<ChatboxLinkToggle />);
        expect(screen.queryByTestId('ne-chatbox-link-hint')).toBeNull();

        hookMocks.state.error = 'view.netease_client.chatbox_link_failed';
        rerender(<ChatboxLinkToggle />);
        expect(screen.getByTestId('ne-chatbox-link-hint').textContent).toBe(
            'view.netease_client.chatbox_link_failed'
        );

        act(() => {
            vi.advanceTimersByTime(3000);
        });
        expect(screen.queryByTestId('ne-chatbox-link-hint')).toBeNull();
    });
});
