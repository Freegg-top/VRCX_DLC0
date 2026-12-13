import { useEffect } from 'react';

import { requestMobileWorldNames } from '../../runtime/mobileWorldNameController';
import { useMobileWorldNameStore } from '../../state/mobileWorldNameStore';

/**
 * 读取（并按需请求）某个世界的名字。
 *
 * 只有渲染出来的行会触发请求：虚拟列表只挂载视口附近的行，
 * 所以滚动到哪里就解析到哪里，不会一次把整份名册的世界都查一遍。
 */
export function useMobileWorldName(worldId: string): string {
    const name = useMobileWorldNameStore((state) =>
        worldId ? (state.namesById[worldId] ?? '') : ''
    );

    useEffect(() => {
        if (worldId) {
            requestMobileWorldNames([worldId]);
        }
    }, [worldId]);

    return name;
}
