// @vitest-environment jsdom

import {
    cleanup,
    render,
    screen,
    waitFor,
    within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createInstance } from 'i18next';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import {
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import en from '@/localization/en.json';
import {
    FEED_FILTER_OPTIONS,
    FEED_MUTUAL_FILTER_TYPES,
    type FeedFilterOptionKey
} from '@/repositories/feedRepository';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { usePreferencesStore } from '@/state/preferencesStore';

import type { FeedViewMode } from '../feedColumnsState';
import { useFeedFilters } from '../useFeedFilters';
import { FeedToolbar } from './FeedToolbar';
import { FeedViewModeToggle } from './FeedViewModeToggle';

vi.unmock('react-i18next');

const preferenceMocks = vi.hoisted(() => ({
    addFeedHiddenUserPreference: vi.fn(),
    removeFeedHiddenUserPreference: vi.fn(),
    setBoolConfigPreference: vi.fn()
}));

// 排除用户直接编辑 feedHiddenUsers 名单；测试里把「写配置」换成直接补偏好仓库，
// 组件侧的分组 / 计数 / 开关逻辑仍走真实实现。
vi.mock('@/services/preferencesService', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('@/services/preferencesService')>();
    const { usePreferencesStore: useStore } =
        await import('@/state/preferencesStore');
    return {
        ...actual,
        addFeedHiddenUserPreference: async (userId: string) => {
            preferenceMocks.addFeedHiddenUserPreference(userId);
            const current = useStore.getState().feedHiddenUsers;
            const next = current.includes(userId)
                ? current
                : [...current, userId];
            useStore.getState().patchPreferences({ feedHiddenUsers: next });
            return next;
        },
        removeFeedHiddenUserPreference: async (userId: string) => {
            preferenceMocks.removeFeedHiddenUserPreference(userId);
            const current = useStore.getState().feedHiddenUsers;
            const next = current.filter((id) => id !== userId);
            useStore.getState().patchPreferences({ feedHiddenUsers: next });
            return next;
        },
        setBoolConfigPreference: async (key: string, value: boolean) => {
            preferenceMocks.setBoolConfigPreference(key, value);
            if (key === 'feedHiddenUsersHideAll') {
                useStore
                    .getState()
                    .patchPreferences({ feedHiddenUsersHideAll: value });
            }
        }
    };
});

const i18n = createInstance();

beforeAll(async () => {
    await i18n.init({
        lng: 'en',
        resources: { en: { translation: en } },
        interpolation: { prefix: '{', suffix: '}', escapeValue: false }
    });
});

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 7, 30, 12));
    useFriendRosterStore.getState().resetRoster();
    usePreferencesStore.setState({
        feedHiddenUsers: [],
        feedHiddenUsersHideAll: false
    });
    preferenceMocks.addFeedHiddenUserPreference.mockClear();
    preferenceMocks.removeFeedHiddenUserPreference.mockClear();
    preferenceMocks.setBoolConfigPreference.mockClear();
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

// 开关项标签与组件用同一个 i18n 实例解析：别的代理往 FEED_FILTER_OPTIONS 里
// 新增的开关项如果还没补 en 文案，这里拿到的是同一个回落值。
const filterLabel = (key: FeedFilterOptionKey) =>
    i18n.t(`view.feed.filters.${key}`);
const typesGroupLabel = en.view.feed.columns.types;
const allTypesLabel = en.view.feed.toolbar.all_types;

function FilterHarness({ userIds = [] }: { userIds?: string[] }) {
    const filters = useFeedFilters({ routeScopedUserIds: userIds });

    return (
        <>
            <FeedToolbar
                filterModel={filters}
                filterCommands={{
                    onDateRangeChange: filters.setDateRange,
                    onClearSearch: filters.clearSearch,
                    onCommitSearch: filters.commitSearch,
                    onScopeChange: filters.setUserScope,
                    onSearchDraftChange: filters.setSearchDraft,
                    onFeedFiltersChange: filters.setFeedFilters,
                    onToggleFavoritesOnly: () =>
                        filters.setFavoritesOnly((value) => !value)
                }}
                isSearching={false}
                onViewModeChange={() => undefined}
            />
            <output aria-label="Applied search">
                {filters.deferredSearchQuery}
            </output>
            <output aria-label="Applied dates">
                {filters.dateFrom}/{filters.dateTo}
            </output>
            <output aria-label="Applied friends">
                {filters.scopedUserIds.join(',')}
            </output>
            <output aria-label="Applied types">
                {filters.activeFilters.join(',')}
            </output>
            <output aria-label="Applied grouped friends">
                {String(filters.favoritesOnly)}
            </output>
        </>
    );
}

function renderFilters(userIds: string[] = []) {
    return render(
        <I18nextProvider i18n={i18n}>
            <FilterHarness userIds={userIds} />
        </I18nextProvider>
    );
}

describe('Feed toolbar filters', () => {
    it('toggles grouped friends from the toolbar star and shows its tooltip', async () => {
        const user = userEvent.setup();
        renderFilters();

        const star = screen.getByRole('button', {
            name: 'Grouped friends only'
        });
        expect(star.textContent).toBe('');
        expect(star.getAttribute('aria-pressed')).toBe('false');
        expect(
            screen.getByRole('status', { name: 'Applied grouped friends' })
                .textContent
        ).toBe('false');

        await user.hover(star);
        expect(
            (await screen.findByText('Grouped friends only')).hasAttribute(
                'data-open'
            )
        ).toBe(true);
        await user.unhover(star);

        await user.click(star);
        expect(
            screen
                .getByRole('button', { name: 'Grouped friends only' })
                .getAttribute('aria-pressed')
        ).toBe('true');
        expect(
            screen.getByRole('status', { name: 'Applied grouped friends' })
                .textContent
        ).toBe('true');

        await user.click(star);
        expect(
            screen
                .getByRole('button', { name: 'Grouped friends only' })
                .getAttribute('aria-pressed')
        ).toBe('false');
        expect(
            screen.getByRole('status', { name: 'Applied grouped friends' })
                .textContent
        ).toBe('false');
    });

    it('shows every toggle option at once and keeps the pressed state in sync with the applied filters', async () => {
        const user = userEvent.setup();
        renderFilters();

        const group = screen.getByRole('group', { name: typesGroupLabel });
        // 所有开关项一次可见：不需要先展开任何菜单就能挑到别的类型。
        for (const option of FEED_FILTER_OPTIONS) {
            expect(
                within(group).getByRole('button', {
                    name: filterLabel(option.key)
                })
            ).toBeTruthy();
        }
        const all = within(group).getByRole('button', { name: allTypesLabel });
        const avatar = within(group).getByRole('button', {
            name: filterLabel('Avatar')
        });
        const location = within(group).getByRole('button', {
            name: filterLabel('GPS')
        });
        expect(all.getAttribute('aria-pressed')).toBe('true');
        expect(avatar.getAttribute('aria-pressed')).toBe('false');
        expect(location.getAttribute('aria-pressed')).toBe('false');

        await user.click(avatar);
        await user.click(location);
        expect(avatar.getAttribute('aria-pressed')).toBe('true');
        expect(location.getAttribute('aria-pressed')).toBe('true');
        expect(all.getAttribute('aria-pressed')).toBe('false');
        // 应用到筛选的顺序按 FEED_FILTER_TYPES 归一（GPS 在 Avatar 之前）。
        expect(
            screen.getByRole('status', { name: 'Applied types' }).textContent
        ).toBe('GPS,Avatar');

        await user.click(location);
        expect(location.getAttribute('aria-pressed')).toBe('false');
        expect(
            screen.getByRole('status', { name: 'Applied types' }).textContent
        ).toBe('Avatar');

        await user.click(avatar);
        expect(avatar.getAttribute('aria-pressed')).toBe('false');
        expect(all.getAttribute('aria-pressed')).toBe('true');
        expect(
            screen.getByRole('status', { name: 'Applied types' }).textContent
        ).toBe('');
    });

    it('merges the four mutual friend types into one toggle', async () => {
        const user = userEvent.setup();
        renderFilters();
        const group = screen.getByRole('group', { name: typesGroupLabel });

        // 顶栏只有一个「共同好友」开关项，四个原始类型不再各占一项。
        const mutual = within(group).getByRole('button', {
            name: filterLabel('Mutual')
        });
        for (const type of FEED_MUTUAL_FILTER_TYPES) {
            expect(
                within(group).queryByRole('button', {
                    name: i18n.t(`view.feed.filters.${type}`)
                })
            ).toBeNull();
        }

        await user.click(mutual);
        // 选中 = 四个原始类型同时筛选（行内类型列仍按原始类型显示）。
        expect(
            screen.getByRole('status', { name: 'Applied types' }).textContent
        ).toBe(FEED_MUTUAL_FILTER_TYPES.join(','));
        expect(mutual.getAttribute('aria-pressed')).toBe('true');

        await user.click(mutual);
        expect(
            screen.getByRole('status', { name: 'Applied types' }).textContent
        ).toBe('');
        expect(mutual.getAttribute('aria-pressed')).toBe('false');
        expect(
            within(group)
                .getByRole('button', { name: allTypesLabel })
                .getAttribute('aria-pressed')
        ).toBe('true');
    });

    it('keeps multi-select in the group and lists pressed types in the established order', async () => {
        const user = userEvent.setup();
        renderFilters();
        const group = screen.getByRole('group', { name: typesGroupLabel });

        await user.click(
            within(group).getByRole('button', { name: filterLabel('Avatar') })
        );
        expect(
            screen.getByRole('status', { name: 'Applied types' }).textContent
        ).toBe('Avatar');

        await user.click(
            within(group).getByRole('button', { name: filterLabel('GPS') })
        );
        expect(
            screen.getByRole('status', { name: 'Applied types' }).textContent
        ).toBe('GPS,Avatar');
        expect(
            within(group)
                .getByRole('button', { name: filterLabel('Avatar') })
                .getAttribute('aria-pressed')
        ).toBe('true');
        expect(
            within(group)
                .getByRole('button', { name: filterLabel('GPS') })
                .getAttribute('aria-pressed')
        ).toBe('true');
        // 选中项按 FEED_FILTER_TYPES 的既定顺序排在组里（GPS 在 Avatar 之前）。
        expect(
            within(group)
                .getAllByRole('button', { pressed: true })
                .map((button) => button.textContent)
        ).toEqual([filterLabel('GPS'), filterLabel('Avatar')]);

        await user.click(
            within(group).getByRole('button', { name: allTypesLabel })
        );
        expect(
            screen.getByRole('status', { name: 'Applied types' }).textContent
        ).toBe('');
        expect(
            within(group)
                .getByRole('button', { name: filterLabel('Avatar') })
                .getAttribute('aria-pressed')
        ).toBe('false');
        expect(
            within(group)
                .getAllByRole('button', { pressed: true })
                .map((button) => button.textContent)
        ).toEqual([allTypesLabel]);
    });

    it('normalizes selecting every toggle option and removing the last one back to all', async () => {
        const user = userEvent.setup();
        renderFilters();
        const group = screen.getByRole('group', { name: typesGroupLabel });

        for (const option of FEED_FILTER_OPTIONS) {
            await user.click(
                within(group).getByRole('button', {
                    name: filterLabel(option.key)
                })
            );
        }

        expect(
            screen.getByRole('status', { name: 'Applied types' }).textContent
        ).toBe('');
        expect(
            within(group)
                .getByRole('button', { name: allTypesLabel })
                .getAttribute('aria-pressed')
        ).toBe('true');

        const online = within(group).getByRole('button', {
            name: filterLabel('Online')
        });
        await user.click(online);
        expect(
            screen.getByRole('status', { name: 'Applied types' }).textContent
        ).toBe('Online');
        expect(online.getAttribute('aria-pressed')).toBe('true');
        expect(
            within(group)
                .getByRole('button', { name: allTypesLabel })
                .getAttribute('aria-pressed')
        ).toBe('false');

        await user.click(online);
        expect(
            screen.getByRole('status', { name: 'Applied types' }).textContent
        ).toBe('');
        expect(
            within(group)
                .getByRole('button', { name: allTypesLabel })
                .getAttribute('aria-pressed')
        ).toBe('true');
        // 操作后焦点留在刚点过的开关上（原用例断言的是菜单关闭后焦点回到触发器）。
        expect(document.activeElement).toBe(online);
    });

    it('clears grouped friends when a specific friend scope arrives', async () => {
        const user = userEvent.setup();
        const view = renderFilters();
        await user.click(
            screen.getByRole('button', { name: 'Grouped friends only' })
        );
        expect(
            screen.getByRole('status', { name: 'Applied grouped friends' })
                .textContent
        ).toBe('true');

        view.rerender(
            <I18nextProvider i18n={i18n}>
                <FilterHarness userIds={['usr_scoped']} />
            </I18nextProvider>
        );

        await waitFor(() =>
            expect(
                screen.getByRole('status', { name: 'Applied grouped friends' })
                    .textContent
            ).toBe('false')
        );
        const star = screen.getByRole('button', {
            name: 'Grouped friends only'
        });
        expect(star.getAttribute('aria-pressed')).toBe('false');
        expect((star as HTMLButtonElement).disabled).toBe(true);
        expect(screen.getByRole('button', { name: 'Date range' })).toBeTruthy();
    });

    it('exposes the exclude users entry with a live count and the hide-all switch', async () => {
        const user = userEvent.setup();
        useFriendRosterStore.getState().setRosterSnapshot({
            friendsById: {
                usr_alpha: { id: 'usr_alpha', displayName: 'Alpha' },
                usr_beta: { id: 'usr_beta', displayName: 'Beta' }
            }
        });
        renderFilters();

        const trigger = screen.getByRole('button', { name: 'Exclude users' });
        expect(trigger.textContent).toBe('');
        await user.click(trigger);

        const popup = await screen.findByRole('dialog');
        const hideAllSwitch = within(popup).getByRole('switch', {
            name: 'Hide all activity'
        });
        expect(hideAllSwitch.getAttribute('aria-checked')).toBe('false');

        // 好友项的头像回退首字母也算进无障碍名，所以按名字片段匹配。
        await user.click(within(popup).getByRole('button', { name: /Alpha/ }));
        expect(
            preferenceMocks.addFeedHiddenUserPreference
        ).toHaveBeenCalledWith('usr_alpha');
        await waitFor(() =>
            expect(
                screen.getByRole('button', { name: '1 excluded' })
            ).toBeTruthy()
        );
        expect(
            screen.getByRole('button', { name: '1 excluded' }).textContent
        ).toBe('1');
        // 已排除的单独一组置顶（排在「离线」组之前）。
        const popupText = popup.textContent ?? '';
        expect(popupText).toContain('Excluded');
        expect(popupText.indexOf('Excluded')).toBeLessThan(
            popupText.indexOf('Offline')
        );

        await user.click(hideAllSwitch);
        expect(preferenceMocks.setBoolConfigPreference).toHaveBeenCalledWith(
            'feedHiddenUsersHideAll',
            true
        );
        await waitFor(() =>
            expect(
                within(popup)
                    .getByRole('switch', { name: 'Hide all activity' })
                    .getAttribute('aria-checked')
            ).toBe('true')
        );

        await user.click(within(popup).getByRole('button', { name: /Alpha/ }));
        expect(
            preferenceMocks.removeFeedHiddenUserPreference
        ).toHaveBeenCalledWith('usr_alpha');
        await waitFor(() =>
            expect(
                screen.getByRole('button', { name: 'Exclude users' })
            ).toBeTruthy()
        );
    });
});

async function selectDateRange(
    user: ReturnType<typeof userEvent.setup>,
    trigger = screen.getByRole('button', { name: /^Date range/ })
) {
    await user.click(trigger);
    const calendar = within(
        await screen.findByRole('dialog', { name: 'Date range' })
    );
    await user.click(calendar.getByRole('button', { name: /August 10.*2026/ }));
    await user.click(calendar.getByRole('button', { name: /August 12.*2026/ }));
    return calendar;
}

describe('Feed compound search', { timeout: 10_000 }, () => {
    it('discards unconfirmed date edits when the shared date picker reopens', async () => {
        const user = userEvent.setup();
        renderFilters();
        let calendar = await selectDateRange(user);
        await user.click(
            calendar.getByRole('button', { name: en.common.actions.confirm })
        );
        await user.click(screen.getByRole('button', { name: /^Date range:/ }));
        calendar = within(
            await screen.findByRole('dialog', { name: 'Date range' })
        );
        await user.click(
            calendar.getByRole('button', { name: /August 20.*2026/ })
        );
        await user.keyboard('{Escape}');
        await user.click(screen.getByRole('button', { name: /^Date range:/ }));
        calendar = within(
            await screen.findByRole('dialog', { name: 'Date range' })
        );
        await user.click(
            calendar.getByRole('button', { name: en.common.actions.confirm })
        );
        expect(
            screen.getByRole('status', { name: 'Applied dates' }).textContent
        ).toBe('2026-08-10/2026-08-12');
    });

    it('applies dates without a keyword and keeps the date trigger ahead of the friend search', async () => {
        const user = userEvent.setup();
        renderFilters();
        // 新布局（对齐 VRCX）：日期范围挪到左侧按钮组，排在搜索框之前，
        // 后面紧跟「仅已分组好友」星标，类型开关组夹在按钮组与搜索框之间。
        const dateTrigger = screen.getByRole('button', { name: 'Date range' });
        const star = screen.getByRole('button', {
            name: 'Grouped friends only'
        });
        const typesGroup = screen.getByRole('group', {
            name: typesGroupLabel
        });
        const search = screen.getByRole('combobox');
        const follows = (left: Element, right: Element) =>
            Boolean(
                left.compareDocumentPosition(right) &
                Node.DOCUMENT_POSITION_FOLLOWING
            );
        expect(follows(dateTrigger, star)).toBe(true);
        expect(follows(star, typesGroup)).toBe(true);
        expect(follows(typesGroup, search)).toBe(true);

        dateTrigger.focus();
        await user.tab();
        expect(document.activeElement).toBe(star);

        await user.click(search);
        expect(search.getAttribute('aria-expanded')).toBe('true');

        // 日期按钮现在排在搜索框之前（不再是搜索框的后一个可聚焦项），
        // 所以这里直接点左侧按钮组里的日期按钮：点外部会收起好友下拉。
        const calendar = await selectDateRange(user, dateTrigger);
        expect(search.getAttribute('aria-expanded')).toBe('false');
        expect(
            screen.getByRole('status', { name: 'Applied dates' }).textContent
        ).toBe('/');
        await user.click(
            calendar.getByRole('button', { name: en.common.actions.confirm })
        );

        expect(
            screen.getByRole('status', { name: 'Applied dates' }).textContent
        ).toBe('2026-08-10/2026-08-12');
        expect(
            screen.getByRole('status', { name: 'Applied search' }).textContent
        ).toBe('');
        const date = screen.getByRole('button', {
            name: 'Date range: 2026-08-10 - 2026-08-12'
        });
        await user.click(date);
        await user.keyboard('{Escape}');
        await waitFor(() => expect(document.activeElement).toBe(date));
        expect(search.getAttribute('aria-expanded')).toBe('false');
    });

    it('does not submit a keyword draft when confirming dates and clears only the requested scope', async () => {
        const user = userEvent.setup();
        renderFilters(['usr_scoped']);
        const search = screen.getByRole('combobox');
        const dateTrigger = screen.getByRole('button', { name: 'Date range' });
        await user.type(search, 'world');

        const calendar = await selectDateRange(user, dateTrigger);
        await user.click(
            calendar.getByRole('button', { name: en.common.actions.confirm })
        );
        expect(
            screen.getByRole('status', { name: 'Applied search' }).textContent
        ).toBe('');
        expect(search.getAttribute('value')).toBe('world');
        expect(
            screen.getByRole('status', { name: 'Applied friends' }).textContent
        ).toBe('usr_scoped');
        await user.click(search);
        await user.keyboard('{Enter}');
        expect(
            screen.getByRole('status', { name: 'Applied search' }).textContent
        ).toBe('world');
        expect(
            screen.getByRole('status', { name: 'Applied dates' }).textContent
        ).toBe('2026-08-10/2026-08-12');
        await user.click(screen.getByRole('button', { name: /^Date range/ }));
        await user.click(
            within(
                await screen.findByRole('dialog', { name: 'Date range' })
            ).getByRole('button', { name: en.common.actions.clear })
        );
        expect(
            screen.getByRole('status', { name: 'Applied dates' }).textContent
        ).toBe('/');
        expect(
            screen.getByRole('status', { name: 'Applied search' }).textContent
        ).toBe('world');
        expect(
            screen.getByRole('status', { name: 'Applied friends' }).textContent
        ).toBe('usr_scoped');

        const nextCalendar = await selectDateRange(user);
        await user.click(
            nextCalendar.getByRole('button', {
                name: en.common.actions.confirm
            })
        );
        const searchScope = within(
            screen.getByRole('toolbar', {
                name: en.view.feed.search_scope.aria_label
            })
        );
        await user.click(
            searchScope.getByRole('button', { name: en.common.actions.clear })
        );
        expect(
            screen.getByRole('status', { name: 'Applied search' }).textContent
        ).toBe('');
        expect(
            screen.getByRole('status', { name: 'Applied friends' }).textContent
        ).toBe('');
        expect(
            screen.getByRole('status', { name: 'Applied dates' }).textContent
        ).toBe('2026-08-10/2026-08-12');
    });

    it('keeps dates when selecting a friend and when cancelling an edited date draft', async () => {
        const user = userEvent.setup();
        useFriendRosterStore.getState().setRosterSnapshot({
            friendsById: {
                usr_alpha: { id: 'usr_alpha', displayName: 'Alpha' }
            }
        });
        renderFilters();
        const calendar = await selectDateRange(user);
        await user.click(
            calendar.getByRole('button', { name: en.common.actions.confirm })
        );

        await user.type(screen.getByRole('combobox'), 'Alpha');
        await user.click(await screen.findByRole('option', { name: /Alpha/ }));
        expect(
            screen.getByRole('status', { name: 'Applied friends' }).textContent
        ).toBe('usr_alpha');
        expect(screen.getByRole<HTMLInputElement>('combobox').value).toBe('');
        expect(
            screen.getByRole('status', { name: 'Applied dates' }).textContent
        ).toBe('2026-08-10/2026-08-12');
        expect(
            screen.getByRole('status', { name: 'Applied search' }).textContent
        ).toBe('');

        await user.click(screen.getByRole('button', { name: /^Date range/ }));
        const draft = within(
            await screen.findByRole('dialog', { name: 'Date range' })
        );
        await user.click(
            draft.getByRole('button', { name: /August 20.*2026/ })
        );
        await user.keyboard('{Escape}');
        expect(
            screen.getByRole('status', { name: 'Applied dates' }).textContent
        ).toBe('2026-08-10/2026-08-12');
        await user.click(screen.getByRole('button', { name: /^Date range/ }));
        const restored = within(
            await screen.findByRole('dialog', { name: 'Date range' })
        );
        await user.click(
            restored.getByRole('button', { name: en.common.actions.confirm })
        );
        expect(
            screen.getByRole('status', { name: 'Applied dates' }).textContent
        ).toBe('2026-08-10/2026-08-12');
    });
});

function ViewHarness() {
    const [mode, setMode] = useState<FeedViewMode>('table');
    return <FeedViewModeToggle value={mode} onValueChange={setMode} />;
}

describe('Feed view controls', () => {
    it('switches modes directly without allowing an empty selection', async () => {
        const user = userEvent.setup();
        render(
            <I18nextProvider i18n={i18n}>
                <ViewHarness />
            </I18nextProvider>
        );
        const table = screen.getByRole('button', { name: 'Table' });
        const columns = screen.getByRole('button', { name: 'Columns' });

        expect(table.getAttribute('aria-pressed')).toBe('true');
        expect(columns.getAttribute('aria-pressed')).toBe('false');

        await user.click(columns);
        expect(columns.getAttribute('aria-pressed')).toBe('true');
        expect(table.getAttribute('aria-pressed')).toBe('false');
        expect(screen.queryByRole('menu')).toBeNull();

        await user.click(columns);
        expect(columns.getAttribute('aria-pressed')).toBe('true');

        await user.keyboard('{ArrowLeft}');
        expect(document.activeElement).toBe(table);
        await user.keyboard(' ');
        expect(table.getAttribute('aria-pressed')).toBe('true');
        expect(columns.getAttribute('aria-pressed')).toBe('false');
    });
});
