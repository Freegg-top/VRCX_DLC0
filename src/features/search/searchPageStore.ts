import { useCallback } from 'react';
import { create } from 'zustand';

import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import type {
    AvatarSearchRequest,
    GroupSearchRequest,
    SearchActiveTab,
    SearchAvatarResult,
    SearchGroupResult,
    SearchPageTab,
    SearchUserResult,
    SearchWorldResult,
    UserSearchRequest,
    WorldSearchRequest
} from './searchTypes';

/** 「快捷搜索」的一次性请求：搜索页拿到后执行一次搜索并清掉。 */
export interface QuickSearchRequest {
    text: string;
    tab: SearchActiveTab;
    token: number;
}

interface SearchPageState {
    activeTab: SearchPageTab;
    searchText: string;
    quickSearchRequest: QuickSearchRequest | null;
    searchUserSortByLastLoggedIn: boolean;
    selectedWorldCategory: string;
    includeCommunityLabs: boolean;
    userRequest: UserSearchRequest | null;
    userResults: SearchUserResult[];
    isUserLoading: boolean;
    worldRequest: WorldSearchRequest | null;
    worldResults: SearchWorldResult[];
    isWorldLoading: boolean;
    groupRequest: GroupSearchRequest | null;
    groupResults: SearchGroupResult[];
    isGroupLoading: boolean;
    avatarRequest: AvatarSearchRequest | null;
    avatarResults: SearchAvatarResult[];
    isAvatarLoading: boolean;
    searchSequence: Record<SearchActiveTab, number>;
}

function createSearchPageState(): SearchPageState {
    return {
        activeTab: 'hot',
        searchText: '',
        quickSearchRequest: null,
        searchUserSortByLastLoggedIn: false,
        selectedWorldCategory: '',
        includeCommunityLabs: false,
        userRequest: null,
        userResults: [],
        isUserLoading: false,
        worldRequest: null,
        worldResults: [],
        isWorldLoading: false,
        groupRequest: null,
        groupResults: [],
        isGroupLoading: false,
        avatarRequest: null,
        avatarResults: [],
        isAvatarLoading: false,
        searchSequence: { user: 0, world: 0, group: 0, avatar: 0 }
    };
}

export const useSearchPageStore = create<SearchPageState>(() =>
    createSearchPageState()
);

/** 每次请求都换一个新 token：搜索页靠它判断「这条请求处理过没有」，避免重复触发。 */
let quickSearchToken = 0;

/**
 * 记下一次「快捷搜索」：把文字写进搜索框、切到指定页签（默认玩家），
 * 并留下一条一次性请求，搜索页渲染出对应状态后执行一次搜索。
 */
export function requestQuickSearch(
    text: string,
    tab: SearchActiveTab = 'user'
) {
    quickSearchToken += 1;
    useSearchPageStore.setState({
        searchText: text,
        activeTab: tab,
        quickSearchRequest: { text, tab, token: quickSearchToken }
    });
}

/** 处理完就清掉；期间若又来了新请求（token 不同），保留新的那条。 */
export function clearQuickSearchRequest(token: number) {
    useSearchPageStore.setState((state) =>
        state.quickSearchRequest?.token === token
            ? { quickSearchRequest: null }
            : state
    );
}

export function resetSearchPageState() {
    const sequence = useSearchPageStore.getState().searchSequence;
    sequence.user += 1;
    sequence.world += 1;
    sequence.group += 1;
    sequence.avatar += 1;
    useSearchPageStore.setState(createSearchPageState(), true);
}

useRuntimeStore.subscribe((state, previous) => {
    if (
        state.auth.currentUserId !== previous.auth.currentUserId ||
        state.auth.currentUserEndpoint !== previous.auth.currentUserEndpoint
    ) {
        resetSearchPageState();
    }
});

useSessionStore.subscribe((state, previous) => {
    if (previous.isLoggedIn && !state.isLoggedIn) {
        resetSearchPageState();
    }
});

export function useSearchPageField<K extends keyof SearchPageState>(key: K) {
    const value = useSearchPageStore((state) => state[key]);
    const setValue = useCallback(
        (nextValue: SearchPageState[K]) => {
            useSearchPageStore.setState((state) => ({
                ...state,
                [key]: nextValue
            }));
        },
        [key]
    );
    return [value, setValue] as const;
}
