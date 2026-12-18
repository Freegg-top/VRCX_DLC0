// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { LoginRow } from './LoginRow';
import type { BiliSessionSummary } from './miniBiliRepository';

const account: BiliSessionSummary = {
    loggedIn: true,
    uid: 1,
    uname: '测试账号',
    face: null,
    vip: false,
    level: 6
};

afterEach(cleanup);

describe('LoginRow', () => {
    it('shows the premium badge next to the name for a vip account', () => {
        render(
            <LoginRow
                session={{ ...account, vip: true }}
                onLogin={() => undefined}
                onLogout={() => undefined}
            />
        );
        // 测试环境里文案可能显示为键名，这里只要求标签存在且有文字。
        expect(
            screen.getByTestId('mini-bili-vip-badge').textContent?.trim()
        ).not.toBe('');
    });

    it('does not show the premium badge for a normal account', () => {
        render(
            <LoginRow
                session={account}
                onLogin={() => undefined}
                onLogout={() => undefined}
            />
        );
        expect(screen.queryByTestId('mini-bili-vip-badge')).toBeNull();
    });

    it('does not show the premium badge when logged out', () => {
        render(
            <LoginRow
                session={{ ...account, loggedIn: false, vip: true }}
                onLogin={() => undefined}
                onLogout={() => undefined}
            />
        );
        expect(screen.queryByTestId('mini-bili-vip-badge')).toBeNull();
    });
});
