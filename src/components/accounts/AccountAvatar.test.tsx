import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import {
    resolveWarmSessionState,
    type AccountRecord
} from '@/shared/accounts/identity';

import { AccountAvatar } from './AccountAvatar';

const identity = { slot: 2 as const, abbreviation: 'AB' };

/** 用真实推导出的会话态渲染头像（与注册表记录同一条路径）。 */
function renderAvatar(syncStatus: AccountRecord['syncStatus']) {
    return renderToStaticMarkup(
        <AccountAvatar
            account={{
                avatarUrl: null,
                displayName: 'Alice',
                session: resolveWarmSessionState(syncStatus),
                syncStatus
            }}
            identity={identity}
        />
    );
}

describe('AccountAvatar', () => {
    it('treats realtime accounts as active: full colour ring, no sync icon', () => {
        // realtime 经 resolveWarmSessionState 映射成 active，无需额外分支。
        const html = renderAvatar('realtime');

        expect(html).toContain('data-account-session="active"');
        expect(html).toContain('data-account-sync="realtime"');
        // 全彩环：1px 间隙 + 3px 槽位色（不是离线态的单 1px 环）。
        expect(html).toContain(
            '0 0 0 1px var(--vrcx-0-app-surface), 0 0 0 3px var(--account-slot-2)'
        );
        // 不去饱和、不挂同步图标。
        expect(html).not.toContain('saturate-0');
        expect(html).not.toContain('data-account-sync-icon');
    });

    it('treats syncing accounts as active without a sync icon', () => {
        // 新规格：在线即活跃——idle/syncing/realtime 全 active，
        // 同步图标只属于 offline 过渡前的短暂瞬间，不再常态显示。
        const html = renderAvatar('syncing');

        expect(html).toContain('data-account-session="active"');
        expect(html).not.toContain('data-account-sync-icon');
    });

    it('dims offline accounts with a single ring', () => {
        const html = renderAvatar('stale_credentials');

        expect(html).toContain('data-account-session="offline"');
        // 离线态：单 1px 环 + 头像去饱和/降透明度（无头像图时只有 opacity-55）。
        expect(html).toContain('box-shadow:0 0 0 1px var(--account-slot-2)');
        expect(html).toContain('opacity-55');
        expect(html).not.toContain('data-account-sync-icon');
    });
});
