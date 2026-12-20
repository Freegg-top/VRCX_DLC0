// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen,
    within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    countUserBioHistory: vi.fn(),
    listUserBioHistory: vi.fn(),
    getSelfProfileBioHistory: vi.fn()
}));

vi.mock('@/repositories/selfProfileRepository', () => ({
    default: { getSelfProfileBioHistory: mocks.getSelfProfileBioHistory }
}));

vi.mock('@/repositories/userBioHistoryRepository', () => ({
    default: {
        countUserBioHistory: mocks.countUserBioHistory,
        listUserBioHistory: mocks.listUserBioHistory
    }
}));

import type { UserBioHistoryRow } from '@/platform/tauri/bindings';

import { EntityDialogTabs } from '../../EntityDialogScaffold';
import { UserDialogBioHistoryTab } from './UserDialogBioHistoryTab';

const PREVIOUS_TEXT = 'dialog.user.info.bio_history_previous';
const BASELINE_TEXT = 'dialog.user.info.bio_history_baseline';
const EMPTY_TEXT = 'dialog.user.info.bio_history_empty';
const ERROR_TEXT = 'dialog.user.info.bio_history_load_failed';
const EXPAND_TEXT = 'dialog.user.info.bio_history_expand';
const COLLAPSE_TEXT = 'dialog.user.info.bio_history_collapse';

function createRow(
    overrides: Partial<UserBioHistoryRow> = {}
): UserBioHistoryRow {
    return {
        id: 1,
        createdAt: '2026-12-15T10:00:00Z',
        value: 'new bio',
        previousValue: 'old bio',
        previousKnown: true,
        ...overrides
    };
}

function renderTab(
    overrides: Partial<{
        active: boolean;
        highlightRowId: number | string | null;
        isCurrentUser: boolean;
        userId: string;
    }> = {}
) {
    const onBack = vi.fn();
    const utils = render(
        <EntityDialogTabs
            value="bio-history"
            onValueChange={vi.fn()}
            tabs={[{ value: 'bio-history', label: 'Bio history' }]}
        >
            <UserDialogBioHistoryTab
                active
                isCurrentUser={false}
                onBack={onBack}
                userId="usr_other"
                {...overrides}
            />
        </EntityDialogTabs>
    );
    return { onBack, ...utils };
}

function entries(container: HTMLElement) {
    return [...container.querySelectorAll('li')];
}

function contentOf(entry: Element) {
    const content = entry.querySelector('[data-bio-history-content]');
    if (!content) throw new Error('Missing entry content');
    return content;
}

/** 正文里红 / 绿标记各自的文本（没有标记时是空数组）。 */
function markTexts(entry: Element, className: string) {
    return [...contentOf(entry).querySelectorAll(`.${className}`)].map(
        (mark) => mark.textContent
    );
}

/** jsdom 没有布局：把渲染尺寸钉成指定值（决定这条有没有被截断）。 */
function setRenderedHeights(scrollHeight: number, clientHeight: number) {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(
        scrollHeight
    );
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(
        clientHeight
    );
}

function threeRows() {
    return [
        createRow({
            id: 3,
            createdAt: '2026-12-15T10:00:00Z',
            value: 'newest',
            previousValue: 'middle'
        }),
        createRow({
            id: 2,
            createdAt: '2026-12-10T10:00:00Z',
            value: 'middle',
            previousValue: 'oldest'
        }),
        createRow({
            id: 1,
            createdAt: '2026-12-01T10:00:00Z',
            value: 'oldest',
            previousValue: '',
            previousKnown: false
        })
    ];
}

beforeEach(() => {
    mocks.countUserBioHistory.mockReset().mockResolvedValue(0);
    mocks.listUserBioHistory.mockReset().mockResolvedValue([]);
    mocks.getSelfProfileBioHistory.mockReset().mockResolvedValue([]);
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('UserDialogBioHistoryTab', () => {
    it('lists the changes newest first with a red/green diff when the previous bio is known', async () => {
        mocks.listUserBioHistory.mockResolvedValue(threeRows());

        const { container } = renderTab();
        await screen.findByRole('list');

        expect(mocks.listUserBioHistory).toHaveBeenCalledWith('usr_other', 200);

        const [latest, , oldest] = entries(container);
        expect(entries(container)).toHaveLength(3);
        expect(latest.querySelector('time')?.dateTime).toBe(
            '2026-12-15T10:00:00Z'
        );
        expect(oldest.querySelector('time')?.dateTime).toBe(
            '2026-12-01T10:00:00Z'
        );

        // 有旧值：与简介下方的卡片同一套红绿差异（删掉的标红删除线、新加的标绿）。
        expect(markTexts(latest, 'x-text-removed')).toEqual(['middle']);
        expect(markTexts(latest, 'x-text-added')).toEqual(['newest']);
        // 旧的「之前」灰字块已经没有了：差异本身就是新旧对照。
        expect(latest.textContent).not.toContain(PREVIOUS_TEXT);

        // 第一条记录没有旧值：只标「首次记录的简介」+ 原文，没有任何差异标记。
        expect(oldest.textContent).toContain(BASELINE_TEXT);
        expect(contentOf(oldest).textContent).toContain('oldest');
        expect(oldest.textContent).not.toContain(PREVIOUS_TEXT);
        expect(oldest.querySelector('.x-text-removed')).toBeNull();
        expect(oldest.querySelector('.x-text-added')).toBeNull();
    });

    it('marks the whole unspaced word in an unspaced bio', async () => {
        mocks.listUserBioHistory.mockResolvedValue([
            createRow({
                value: '喜樂的心，乃是良藥 白糖：Zed Yang',
                previousValue: '喜樂的心，乃是良藥 砂糖：Zed Yang'
            })
        ]);

        const { container } = renderTab();
        await screen.findByRole('list');

        // 中文没有空格：按空白切词，改一个字就把这一段整段标红标绿（逐词差异的既有表现）。
        expect(markTexts(entries(container)[0], 'x-text-removed')).toEqual([
            '砂糖：Zed'
        ]);
        expect(markTexts(entries(container)[0], 'x-text-added')).toEqual([
            '白糖：Zed'
        ]);
    });

    it('keeps multi-line bios selectable and marks a cleared bio with a dash', async () => {
        mocks.listUserBioHistory.mockResolvedValue([
            createRow({
                value: 'first line\nsecond line',
                previousValue: 'bye'
            }),
            createRow({ id: 2, value: '', previousValue: 'bye' })
        ]);

        const { container } = renderTab();
        await screen.findByRole('list');

        const [latest, cleared] = entries(container);
        const content = contentOf(latest);
        expect(content.textContent).toContain('first line');
        expect(content.textContent).toContain('second line');
        // 换行留在标记外面：每行各自包一个标记。
        expect(content.querySelectorAll('br')).toHaveLength(1);
        expect(content.className).toContain('whitespace-pre-wrap');
        expect(content.className).toContain('select-text');

        // 清空简介也算一次变更：删掉的标红，正文留破折号占位。
        expect(markTexts(cleared, 'x-text-removed')).toEqual(['bye']);
        expect(cleared.textContent).toContain('\u2014');
    });

    it('lists every entry and keeps each one collapsed by default', async () => {
        setRenderedHeights(200, 60);
        mocks.listUserBioHistory.mockResolvedValue(threeRows());

        const { container } = renderTab();
        await screen.findByRole('list');

        expect(
            entries(container).map((entry) =>
                entry.querySelector('time')?.getAttribute('dateTime')
            )
        ).toEqual([
            '2026-12-15T10:00:00Z',
            '2026-12-10T10:00:00Z',
            '2026-12-01T10:00:00Z'
        ]);
        for (const entry of entries(container)) {
            const content = contentOf(entry);
            expect(content.className).toContain('line-clamp-3');
            expect(content.className).toContain('@max-[420px]:line-clamp-2');
            expect(content.className).toContain('@min-[700px]:line-clamp-4');
            expect(
                within(entry as HTMLElement)
                    .getByRole('button', {
                        name: EXPAND_TEXT
                    })
                    .getAttribute('aria-expanded')
            ).toBe('false');
        }
        expect(container.querySelector('ul')?.className).toContain('divide-y');
    });

    it('expands only the clicked entry and collapses it again', async () => {
        setRenderedHeights(200, 60);
        mocks.listUserBioHistory.mockResolvedValue(threeRows());

        const { container } = renderTab();
        await screen.findByRole('list');

        const [newest, middle, oldest] = entries(container);
        fireEvent.click(
            within(middle as HTMLElement).getByRole('button', {
                name: EXPAND_TEXT
            })
        );

        expect(contentOf(middle).className).not.toContain('line-clamp-3');
        expect(contentOf(newest).className).toContain('line-clamp-3');
        expect(contentOf(oldest).className).toContain('line-clamp-3');
        expect(
            within(middle as HTMLElement)
                .getByRole('button', {
                    name: COLLAPSE_TEXT
                })
                .getAttribute('aria-expanded')
        ).toBe('true');
        expect(
            within(newest as HTMLElement).getByRole('button', {
                name: EXPAND_TEXT
            })
        ).toBeTruthy();

        fireEvent.click(
            within(middle as HTMLElement).getByRole('button', {
                name: COLLAPSE_TEXT
            })
        );

        expect(contentOf(middle).className).toContain('line-clamp-3');
        expect(contentOf(newest).className).toContain('line-clamp-3');
        expect(contentOf(oldest).className).toContain('line-clamp-3');
    });

    it('leaves entries that fit without a toggle', async () => {
        setRenderedHeights(40, 60);
        mocks.listUserBioHistory.mockResolvedValue(threeRows());

        const { container } = renderTab();
        await screen.findByRole('list');

        expect(entries(container)).toHaveLength(3);
        for (const entry of entries(container)) {
            expect(
                within(entry as HTMLElement).queryByRole('button')
            ).toBeNull();
        }
    });

    it('expands the located entry on its own', async () => {
        const scrollIntoView = vi.fn();
        Object.defineProperty(Element.prototype, 'scrollIntoView', {
            configurable: true,
            writable: true,
            value: scrollIntoView
        });
        setRenderedHeights(200, 60);
        mocks.listUserBioHistory.mockResolvedValue(threeRows());

        const { container } = renderTab({ highlightRowId: 1 });
        await screen.findByRole('list');

        const [newest, middle, oldest] = entries(container);
        expect(contentOf(oldest).className).not.toContain('line-clamp-3');
        expect(contentOf(newest).className).toContain('line-clamp-3');
        expect(contentOf(middle).className).toContain('line-clamp-3');

        const highlighted = container.querySelectorAll(
            '[data-bio-history-highlighted="true"]'
        );
        expect(highlighted).toHaveLength(1);
        expect(highlighted[0].textContent).toContain('oldest');
        expect(scrollIntoView).toHaveBeenCalled();
        expect(
            within(oldest as HTMLElement).getByRole('button', {
                name: COLLAPSE_TEXT
            })
        ).toBeTruthy();
    });

    it('shows the empty text when the player has no records', async () => {
        mocks.listUserBioHistory.mockResolvedValue([]);

        const { container } = renderTab();

        expect(await screen.findByText(EMPTY_TEXT)).toBeTruthy();
        expect(container.querySelector('li')).toBeNull();
    });

    it('goes back to the info tab from the back button', async () => {
        mocks.listUserBioHistory.mockResolvedValue([createRow()]);

        const { onBack } = renderTab();
        await screen.findByRole('list');

        fireEvent.click(
            screen.getByRole('button', { name: 'dialog.user.info.header' })
        );
        expect(onBack).toHaveBeenCalledOnce();
    });

    it('reads the own table for the current user', async () => {
        mocks.getSelfProfileBioHistory.mockResolvedValue([createRow()]);

        renderTab({ isCurrentUser: true, userId: 'usr_self' });
        await screen.findByRole('list');

        expect(mocks.getSelfProfileBioHistory).toHaveBeenCalledWith(
            'usr_self',
            200
        );
        expect(mocks.listUserBioHistory).not.toHaveBeenCalled();
    });

    it('waits for the tab to become active before loading', () => {
        renderTab({ active: false });

        expect(mocks.listUserBioHistory).not.toHaveBeenCalled();
        expect(screen.queryByText(EMPTY_TEXT)).toBeNull();
    });

    it('shows a loading state and an error state without a toast', async () => {
        let rejectRows: (reason: unknown) => void = () => {};
        mocks.listUserBioHistory.mockReturnValue(
            new Promise<UserBioHistoryRow[]>((_resolve, reject) => {
                rejectRows = reject;
            })
        );
        const debugSpy = vi
            .spyOn(console, 'debug')
            .mockImplementation(() => undefined);

        renderTab();

        expect(screen.getByText('common.loading')).toBeTruthy();

        await act(async () => {
            rejectRows(new Error('boom'));
        });

        expect(await screen.findByText(ERROR_TEXT)).toBeTruthy();
        expect(debugSpy).toHaveBeenCalled();
        debugSpy.mockRestore();
    });
});
