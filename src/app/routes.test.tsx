import { describe, expect, it } from 'vitest';

import { protectedRoutes } from './routes';

type RouteLike = {
    path?: string;
    element?: {
        props?: {
            to?: string;
        };
    };
};

describe('protectedRoutes', () => {
    it('redirects the charts landing route to mutual friends', () => {
        const chartsRoute = protectedRoutes.find(
            (route: RouteLike) => route.path === '/charts'
        );
        expect(chartsRoute?.element?.props?.to).toBe('/charts/mutual');
    });

    it('retires the instance-history route into a redirect component', () => {
        const legacyRoute = protectedRoutes.find(
            (route: RouteLike) => route.path === '/instance-history'
        );
        // 旧链接 / 书签仍然可用：路由保留，element 是带查询串的跳转组件。
        // 真正的跳转目标由 routes.instanceHistory.test.tsx 的渲染测试覆盖。
        expect(legacyRoute).toBeDefined();
        expect(legacyRoute?.titleKey).toBeUndefined();
        expect(legacyRoute?.element?.props?.to).toBeUndefined();
    });

    it('no longer registers the retired explore-instances route', () => {
        expect(
            protectedRoutes.some(
                (route: RouteLike) => route.path === '/explore-instances'
            )
        ).toBe(false);
    });

    it('keeps the friend activity route as a real page', () => {
        const friendActivityRoute = protectedRoutes.find(
            (route) => route.path === '/charts/friend-activity'
        );
        expect(friendActivityRoute?.titleKey).toBe(
            'view.charts.friend_activity.header'
        );
        // 不是跳转：element 是懒加载页面，没有 Navigate 的 to。
        expect(friendActivityRoute?.element?.props?.to).toBeUndefined();
    });

    it('registers the group channel page under /channel/group/:groupId', () => {
        const groupChannelRoute = protectedRoutes.find(
            (route) => route.path === '/channel/group/:groupId'
        );
        expect(groupChannelRoute).toBeDefined();
        expect(groupChannelRoute?.titleKey).toBe('view.channel_group.title');
        // 懒加载页面，不是跳转。
        expect(groupChannelRoute?.element?.props?.to).toBeUndefined();
    });

    it('registers the group channel cinema under /channel/group/:groupId/cinema', () => {
        const cinemaRoute = protectedRoutes.find(
            (route) => route.path === '/channel/group/:groupId/cinema'
        );
        expect(cinemaRoute).toBeDefined();
        expect(cinemaRoute?.titleKey).toBe('view.channel.common.cinema');
        expect(cinemaRoute?.element?.props?.to).toBeUndefined();
    });
});
