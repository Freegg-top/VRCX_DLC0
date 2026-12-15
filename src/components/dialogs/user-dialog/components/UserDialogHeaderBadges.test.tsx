// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import type { PropsWithChildren, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// 悬停提示默认要悬停才挂载，这里让内容直接渲染出来好断言文案。
vi.mock('@/ui/shadcn/tooltip', () => ({
    Tooltip: ({ children }: PropsWithChildren) => <>{children}</>,
    TooltipTrigger: ({ render }: { render?: ReactNode }) => <>{render}</>,
    TooltipContent: ({ children }: PropsWithChildren) => (
        <div role="tooltip">{children}</div>
    )
}));

import { UserDialogHeaderAttributes } from './UserDialogHeaderBadges';

afterEach(cleanup);

function renderAttributes(friendNumberRemap: boolean) {
    return render(
        <UserDialogHeaderAttributes
            profile={{ id: 'usr_test', displayName: 'Map1en_' }}
            friendNumber={42}
            friendNumberRemap={friendNumberRemap}
            platform={{ icon: null, label: 'PC' }}
            PlatformIcon={null}
        />
    );
}

describe('UserDialogHeaderAttributes 好友序号徽标', () => {
    it('关闭重编序号时提示官方好友序号', () => {
        renderAttributes(false);

        expect(screen.getByText('#42')).toBeTruthy();
        expect(
            screen.getByText('view.friend_list.friend_number_mode_official')
        ).toBeTruthy();
        expect(
            screen.queryByText('view.friend_list.friend_number_mode_remapped')
        ).toBeNull();
    });

    it('开启重编序号时提示只重编显示编号', () => {
        renderAttributes(true);

        expect(screen.getByText('#42')).toBeTruthy();
        expect(
            screen.getByText('view.friend_list.friend_number_mode_remapped')
        ).toBeTruthy();
        expect(
            screen.queryByText('view.friend_list.friend_number_mode_official')
        ).toBeNull();
    });

    it('没有好友序号时不渲染徽标', () => {
        render(
            <UserDialogHeaderAttributes
                profile={{ id: 'usr_test', displayName: 'Map1en_' }}
                friendNumberRemap={false}
                platform={{ icon: null, label: 'PC' }}
                PlatformIcon={null}
            />
        );

        expect(screen.queryByText(/^#/)).toBeNull();
        expect(
            screen.queryByText('view.friend_list.friend_number_mode_official')
        ).toBeNull();
    });
});
