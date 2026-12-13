// @vitest-environment jsdom

import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createInstance } from 'i18next';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import en from '@/localization/en.json';
import {
    FEED_FILTER_OPTIONS,
    FEED_MUTUAL_FILTER_TYPES,
    type FeedFilterType
} from '@/repositories/feedRepository';

import {
    FEED_FILTER_ALL_VALUE,
    FeedTypeFilterGroup,
    resolveNextFeedFilterTypes
} from './FeedTypeFilterGroup';

vi.unmock('react-i18next');

const i18n = createInstance();

beforeAll(async () => {
    await i18n.init({
        lng: 'en',
        resources: { en: { translation: en } },
        interpolation: { prefix: '{', suffix: '}', escapeValue: false }
    });
});

afterEach(() => {
    cleanup();
});

const filterLabel = (key: keyof typeof en.view.feed.filters) =>
    en.view.feed.filters[key];
const typesGroupLabel = en.view.feed.columns.types;
const allTypesLabel = en.view.feed.toolbar.all_types;
const mutualLabel = filterLabel('Mutual');

function FilterGroupHarness({
    initialFilters = []
}: {
    initialFilters?: FeedFilterType[];
}) {
    const [filters, setFilters] = useState<FeedFilterType[]>(initialFilters);

    return (
        <>
            <FeedTypeFilterGroup
                activeFilters={filters}
                feedFilterOptions={FEED_FILTER_OPTIONS}
                onChange={setFilters}
            />
            <output aria-label="Applied types">{filters.join(',')}</output>
        </>
    );
}

function renderGroup(initialFilters: FeedFilterType[] = []) {
    return render(
        <I18nextProvider i18n={i18n}>
            <FilterGroupHarness initialFilters={initialFilters} />
        </I18nextProvider>
    );
}

describe('resolveNextFeedFilterTypes', () => {
    it('expands the merged mutual toggle into the four raw types', () => {
        // 从「全部」点共同好友 → 只有那四个原始类型。
        expect(
            resolveNextFeedFilterTypes({
                activeFilters: [],
                feedFilterOptions: FEED_FILTER_OPTIONS,
                nextValues: [FEED_FILTER_ALL_VALUE, 'Mutual']
            })
        ).toEqual([...FEED_MUTUAL_FILTER_TYPES]);
    });

    it('adds and removes every type an option covers', () => {
        // 取消共同好友 → 四个类型一起移除。
        expect(
            resolveNextFeedFilterTypes({
                activeFilters: ['GPS', ...FEED_MUTUAL_FILTER_TYPES],
                feedFilterOptions: FEED_FILTER_OPTIONS,
                nextValues: ['GPS']
            })
        ).toEqual(['GPS']);
        // 筛选里残留单类型时，取消所在开关项同样带走整组。
        expect(
            resolveNextFeedFilterTypes({
                activeFilters: ['GPS', 'MutualFriendshipEnd'],
                feedFilterOptions: FEED_FILTER_OPTIONS,
                nextValues: ['GPS']
            })
        ).toEqual(['GPS']);
        // 其它开关项仍是一个类型一组。
        expect(
            resolveNextFeedFilterTypes({
                activeFilters: ['GPS', ...FEED_MUTUAL_FILTER_TYPES],
                feedFilterOptions: FEED_FILTER_OPTIONS,
                nextValues: ['GPS', 'Mutual', 'Avatar']
            })
        ).toEqual(['GPS', 'Avatar', ...FEED_MUTUAL_FILTER_TYPES]);
    });

    it('normalizes a full selection and the all toggle back to all', () => {
        // 选满所有开关项 → 归一为空（全部）。
        expect(
            resolveNextFeedFilterTypes({
                activeFilters: ['GPS'],
                feedFilterOptions: FEED_FILTER_OPTIONS,
                nextValues: FEED_FILTER_OPTIONS.map((option) => option.key)
            })
        ).toEqual([]);
        // 一个都不选 → 全部。
        expect(
            resolveNextFeedFilterTypes({
                activeFilters: ['GPS', ...FEED_MUTUAL_FILTER_TYPES],
                feedFilterOptions: FEED_FILTER_OPTIONS,
                nextValues: []
            })
        ).toEqual([]);
        // 点「全部」→ 清空。
        expect(
            resolveNextFeedFilterTypes({
                activeFilters: ['GPS', 'MutualFriend'],
                feedFilterOptions: FEED_FILTER_OPTIONS,
                nextValues: [FEED_FILTER_ALL_VALUE, 'GPS', 'Mutual']
            })
        ).toEqual([]);
    });

    it('keeps the raw type order stable regardless of click order', () => {
        expect(
            resolveNextFeedFilterTypes({
                activeFilters: ['Avatar'],
                feedFilterOptions: FEED_FILTER_OPTIONS,
                nextValues: ['Mutual', 'Avatar', 'GPS']
            })
        ).toEqual(['GPS', 'Avatar', ...FEED_MUTUAL_FILTER_TYPES]);
    });
});

describe('FeedTypeFilterGroup', () => {
    it('renders one toggle per option instead of the four mutual types', () => {
        renderGroup();
        const group = screen.getByRole('group', { name: typesGroupLabel });

        expect(
            within(group)
                .getAllByRole('button')
                .map((button) => button.textContent)
        ).toEqual([
            allTypesLabel,
            ...FEED_FILTER_OPTIONS.map((option) => filterLabel(option.key))
        ]);
        // 四个原始类型不再各占一个开关项（行内类型列仍用它们）。
        for (const type of FEED_MUTUAL_FILTER_TYPES) {
            expect(
                within(group).queryByRole('button', {
                    name: filterLabel(type)
                })
            ).toBeNull();
        }
    });

    it('applies the four raw types when the mutual toggle is picked', async () => {
        const user = userEvent.setup();
        renderGroup();
        const group = screen.getByRole('group', { name: typesGroupLabel });

        await user.click(
            within(group).getByRole('button', { name: mutualLabel })
        );

        expect(
            screen.getByRole('status', { name: 'Applied types' }).textContent
        ).toBe(FEED_MUTUAL_FILTER_TYPES.join(','));
        expect(
            within(group)
                .getByRole('button', { name: mutualLabel })
                .getAttribute('aria-pressed')
        ).toBe('true');
        expect(
            within(group)
                .getByRole('button', { name: allTypesLabel })
                .getAttribute('aria-pressed')
        ).toBe('false');
    });

    it('lights the mutual toggle for a leftover single mutual type', async () => {
        const user = userEvent.setup();
        // 持久化偏好 / 旧筛选可能留下单类型：开关项仍要亮着，取消时带走整组。
        renderGroup(['MutualFriendshipStart']);
        const group = screen.getByRole('group', { name: typesGroupLabel });
        const mutual = within(group).getByRole('button', { name: mutualLabel });

        expect(mutual.getAttribute('aria-pressed')).toBe('true');
        expect(
            within(group)
                .getByRole('button', { name: allTypesLabel })
                .getAttribute('aria-pressed')
        ).toBe('false');

        await user.click(mutual);

        expect(
            screen.getByRole('status', { name: 'Applied types' }).textContent
        ).toBe('');
        expect(
            within(group)
                .getByRole('button', { name: allTypesLabel })
                .getAttribute('aria-pressed')
        ).toBe('true');
    });

    it('normalizes selecting every option back to all', async () => {
        const user = userEvent.setup();
        renderGroup();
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
    });
});
