// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import {
    isSameNeteaseRoute,
    resetNeteaseNav,
    useNeteaseNav,
    useNeteaseNavStore
} from './neteaseNav';

describe('neteaseNav', () => {
    beforeEach(() => {
        resetNeteaseNav();
    });

    it('从我的歌单开始，不能后退也不能前进', () => {
        const { result } = renderHook(() => useNeteaseNav());

        expect(result.current.route).toEqual({ kind: 'myPlaylists' });
        expect(result.current.canGoBack).toBe(false);
        expect(result.current.canGoForward).toBe(false);
        expect(useNeteaseNavStore.getState().entries).toHaveLength(1);
    });

    it('压栈后可以后退；新的导航会清掉前进记录', () => {
        const { result } = renderHook(() => useNeteaseNav());

        act(() => result.current.navigate({ kind: 'playlist', id: 1 }));
        act(() => result.current.navigate({ kind: 'artist', id: 2 }));
        expect(result.current.route).toEqual({ kind: 'artist', id: 2 });
        expect(result.current.canGoBack).toBe(true);
        expect(result.current.canGoForward).toBe(false);

        act(() => result.current.back());
        expect(result.current.route).toEqual({ kind: 'playlist', id: 1 });
        expect(result.current.canGoForward).toBe(true);

        act(() => result.current.navigate({ kind: 'album', id: 3 }));
        expect(result.current.route).toEqual({ kind: 'album', id: 3 });
        expect(result.current.canGoForward).toBe(false);
        expect(useNeteaseNavStore.getState().entries).toHaveLength(3);
    });

    it('后退 / 前进到头之后不再动', () => {
        const { result } = renderHook(() => useNeteaseNav());

        act(() => result.current.back());
        expect(result.current.route).toEqual({ kind: 'myPlaylists' });

        act(() => result.current.navigate({ kind: 'fm' }));
        act(() => result.current.forward());
        expect(result.current.route).toEqual({ kind: 'fm' });
        expect(useNeteaseNavStore.getState().index).toBe(1);
    });

    it('replace 只换掉当前这一条：历史长度不变，滚动键换新', () => {
        const { result } = renderHook(() => useNeteaseNav());

        act(() => result.current.navigate({ kind: 'search', keyword: 'a' }));
        const before = useNeteaseNavStore.getState();
        const previousKey = before.entries[before.index].scrollKey;
        act(() => result.current.rememberScroll(previousKey, 100));

        act(() => result.current.replace({ kind: 'search', keyword: 'b' }));
        const after = useNeteaseNavStore.getState();
        expect(after.entries).toHaveLength(2);
        expect(after.index).toBe(1);
        expect(result.current.route).toEqual({ kind: 'search', keyword: 'b' });
        expect(after.entries[1].scrollKey).not.toBe(previousKey);
        // 被换掉的那条记录不再保留滚动位置
        expect(after.scroll[previousKey]).toBeUndefined();
        expect(result.current.canGoBack).toBe(true);
    });

    it('同一种详情页连续切换，各占一条历史', () => {
        const { result } = renderHook(() => useNeteaseNav());

        act(() => result.current.navigate({ kind: 'playlist', id: 1 }));
        act(() => result.current.navigate({ kind: 'playlist', id: 2 }));
        act(() => result.current.navigate({ kind: 'playlist', id: 3 }));
        expect(useNeteaseNavStore.getState().entries).toHaveLength(4);

        act(() => result.current.back());
        expect(result.current.route).toEqual({ kind: 'playlist', id: 2 });
        act(() => result.current.back());
        expect(result.current.route).toEqual({ kind: 'playlist', id: 1 });
        act(() => result.current.back());
        expect(result.current.route).toEqual({ kind: 'myPlaylists' });
    });

    it('同一个页面重复导航不压栈', () => {
        const { result } = renderHook(() => useNeteaseNav());

        act(() => result.current.navigate({ kind: 'playlist', id: 1 }));
        act(() => result.current.navigate({ kind: 'playlist', id: 1 }));
        act(() => result.current.navigate({ kind: 'search', keyword: 'x' }));
        act(() => result.current.navigate({ kind: 'search', keyword: 'x' }));
        act(() => result.current.navigate({ kind: 'category', category: '' }));
        act(() => result.current.navigate({ kind: 'category', category: '' }));

        expect(useNeteaseNavStore.getState().entries).toHaveLength(4);
    });

    it('记住每条记录的滚动位置；丢掉的历史记录不留滚动位置', () => {
        const { result } = renderHook(() => useNeteaseNav());

        act(() => result.current.navigate({ kind: 'playlist', id: 1 }));
        const listKey = result.current.scrollKey;
        act(() => result.current.rememberScroll(listKey, 320));

        act(() => result.current.navigate({ kind: 'artist', id: 2 }));
        const detailKey = result.current.scrollKey;
        act(() => result.current.rememberScroll(detailKey, 80));
        expect(useNeteaseNavStore.getState().scroll).toEqual({
            [listKey]: 320,
            [detailKey]: 80
        });

        // 回到列表：还是那条记录，位置也还在
        act(() => result.current.back());
        expect(result.current.scrollKey).toBe(listKey);
        expect(useNeteaseNavStore.getState().scroll[listKey]).toBe(320);

        // 在列表页再压一条新记录：原来的前进记录连同它的滚动位置一起丢掉
        act(() => result.current.navigate({ kind: 'album', id: 3 }));
        const scroll = useNeteaseNavStore.getState().scroll;
        expect(scroll[listKey]).toBe(320);
        expect(scroll[detailKey]).toBeUndefined();
    });

    it('详情页不会改变侧栏选中项', () => {
        const { result } = renderHook(() => useNeteaseNav());

        expect(result.current.selectedKind).toBe('myPlaylists');
        act(() => result.current.navigate({ kind: 'playlist', id: 1 }));
        expect(result.current.selectedKind).toBe('myPlaylists');
        act(() => result.current.navigate({ kind: 'artist', id: 2 }));
        expect(result.current.selectedKind).toBe('myPlaylists');

        act(() => result.current.navigate({ kind: 'fm' }));
        expect(result.current.selectedKind).toBe('fm');
        act(() => result.current.navigate({ kind: 'search', keyword: 'x' }));
        expect(result.current.selectedKind).toBe('fm');
        act(() => result.current.back());
        expect(result.current.selectedKind).toBe('fm');
    });

    it('isSameNeteaseRoute 按页面身份比较', () => {
        expect(
            isSameNeteaseRoute({ kind: 'discover' }, { kind: 'discover' })
        ).toBe(true);
        expect(isSameNeteaseRoute({ kind: 'discover' }, { kind: 'fm' })).toBe(
            false
        );
        expect(
            isSameNeteaseRoute(
                { kind: 'playlist', id: 1 },
                { kind: 'playlist', id: 2 }
            )
        ).toBe(false);
        expect(
            isSameNeteaseRoute(
                { kind: 'playlist', id: 1 },
                { kind: 'playlist', id: 1 }
            )
        ).toBe(true);
        expect(
            isSameNeteaseRoute(
                { kind: 'playlist', id: 1 },
                { kind: 'album', id: 1 }
            )
        ).toBe(false);
        expect(
            isSameNeteaseRoute(
                { kind: 'search', keyword: 'a' },
                { kind: 'search', keyword: 'b' }
            )
        ).toBe(false);
        expect(
            isSameNeteaseRoute(
                { kind: 'category', category: '' },
                { kind: 'category', category: '华语' }
            )
        ).toBe(false);
    });
});
