import { describe, expect, it } from 'vitest';

import {
    getDefaultHiddenSidePanelPath,
    isSidePanelForcedHiddenPath,
    resolveSidePanelPathname
} from './sidePanelRoutes';

describe('sidePanelRoutes', () => {
    it('群组频道页强制收起好友侧栏，并且命中的是它自己而不是 /channel', () => {
        expect(getDefaultHiddenSidePanelPath('/channel/group/grp_1')).toBe(
            '/channel/group'
        );
        expect(isSidePanelForcedHiddenPath('/channel/group/grp_1')).toBe(true);
    });

    it('群组频道的放映厅同样收起（命中 /channel/group 这个前缀）', () => {
        expect(isSidePanelForcedHiddenPath('/channel/group/grp_1/cinema')).toBe(
            true
        );
        expect(
            getDefaultHiddenSidePanelPath('/channel/group/grp_1/cinema')
        ).toBe('/channel/group');
    });

    it('频道页与放映厅仍然收起', () => {
        expect(getDefaultHiddenSidePanelPath('/channel')).toBe('/channel');
        expect(getDefaultHiddenSidePanelPath('/channel/cinema')).toBe(
            '/channel/cinema'
        );
    });

    it('其它页面不强制收起', () => {
        expect(isSidePanelForcedHiddenPath('/feed')).toBe(false);
        expect(isSidePanelForcedHiddenPath('/channeling')).toBe(false);
    });

    it('启动恢复上次页面时按「将要恢复到的页面」判断', () => {
        expect(
            resolveSidePanelPathname('/', '/channel/group/grp_1?tab=1')
        ).toBe('/channel/group/grp_1');
        expect(resolveSidePanelPathname('/feed', '/channel')).toBe('/feed');
    });
});
