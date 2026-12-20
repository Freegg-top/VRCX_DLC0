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

import type { SelfProfileBioHistoryRow } from '@/platform/tauri/bindings';

const mocks = vi.hoisted(() => ({
    getSelfProfileBioHistory: vi.fn()
}));

vi.mock('@/repositories/selfProfileRepository', () => ({
    default: { getSelfProfileBioHistory: mocks.getSelfProfileBioHistory }
}));

import { UserDialogBioHistoryPanel } from './UserDialogBioHistoryPanel';

const EMPTY_TEXT = 'dialog.user.info.bio_history_empty';
const BASELINE_TEXT = 'dialog.user.info.bio_history_baseline';
const TITLE_TEXT = 'dialog.user.info.bio_history_title';
const EXPAND_TEXT = 'dialog.user.info.bio_history_expand';
const COLLAPSE_TEXT = 'dialog.user.info.bio_history_collapse';
const SHOW_REMAINING_TEXT = 'dialog.user.info.bio_history_show_remaining';
const SHOW_REMAINING_ONE_TEXT =
    'dialog.user.info.bio_history_show_remaining_one';
const TOGGLE_REMAINING_TESTID = 'bio-history-toggle-remaining';

function createRow(
    overrides: Partial<SelfProfileBioHistoryRow> = {}
): SelfProfileBioHistoryRow {
    return {
        id: 1,
        createdAt: '2026-12-15T10:00:00Z',
        value: 'hello there',
        previousValue: 'hello world',
        previousKnown: true,
        ...overrides
    };
}

function entries(container: HTMLElement) {
    return [...container.querySelectorAll('li')];
}

function entryIds(container: HTMLElement) {
    return entries(container).map((entry) =>
        entry.querySelector('time')?.getAttribute('dateTime')
    );
}

function contentOf(entry: Element) {
    const content = entry.querySelector('[data-bio-history-content]');
    if (!content) throw new Error('Missing entry content');
    return content;
}

/** 点开「查看其余 N 条」：把默认折叠起来的记录也列出来。 */
async function expandRemaining() {
    fireEvent.click(await screen.findByTestId(TOGGLE_REMAINING_TESTID));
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
    mocks.getSelfProfileBioHistory.mockReset();
});

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('UserDialogBioHistoryPanel', () => {
    it('loads the history of the profile owner on mount', async () => {
        mocks.getSelfProfileBioHistory.mockResolvedValue([createRow()]);

        render(<UserDialogBioHistoryPanel userId="usr_self" />);

        await screen.findByText(TITLE_TEXT);
        expect(mocks.getSelfProfileBioHistory).toHaveBeenCalledWith('usr_self');
    });

    it('keeps the entries newest first with a word diff when the previous bio is known', async () => {
        mocks.getSelfProfileBioHistory.mockResolvedValue(threeRows());

        const { container } = render(
            <UserDialogBioHistoryPanel userId="usr_self" />
        );
        // 默认只有最新一条：先点开其余记录，再核对顺序与差异。
        await expandRemaining();
        await screen.findByText(BASELINE_TEXT);

        const [latest, , oldest] = entries(container);
        expect(entries(container)).toHaveLength(3);
        expect(latest.querySelector('time')?.dateTime).toBe(
            '2026-12-15T10:00:00Z'
        );
        expect(oldest.querySelector('time')?.dateTime).toBe(
            '2026-12-01T10:00:00Z'
        );

        // 有旧值：红绿词级差异。
        const diff = latest.querySelector('pre');
        expect(diff?.querySelector('.x-text-removed')?.textContent).toBe(
            'middle'
        );
        expect(diff?.querySelector('.x-text-added')?.textContent).toBe(
            'newest'
        );

        // 第一条记录：只有原文，没有差异标记。
        expect(oldest.textContent).toContain(BASELINE_TEXT);
        expect(oldest.textContent).toContain('oldest');
        expect(oldest.querySelector('.x-text-removed')).toBeNull();
        expect(oldest.querySelector('.x-text-added')).toBeNull();
    });

    it('diffs the bio symbols the same way the feed does', async () => {
        mocks.getSelfProfileBioHistory.mockResolvedValue([
            createRow({ value: 'hi ＠you', previousValue: 'hi ＠me' })
        ]);

        const { container } = render(
            <UserDialogBioHistoryPanel userId="usr_self" />
        );
        await screen.findByRole('list');

        // 符号先还原再比：没动的「hi」保持原文，只有改掉的词被标记。
        const diff = container.querySelector('li pre');
        expect(diff?.textContent).toContain('hi @');
        expect(diff?.querySelector('.x-text-removed')?.textContent).toBe('@me');
        expect(diff?.querySelector('.x-text-added')?.textContent).toBe('@you');
    });

    it('labels the first recorded bio without a diff', async () => {
        mocks.getSelfProfileBioHistory.mockResolvedValue([
            createRow({
                value: 'first bio',
                previousValue: '',
                previousKnown: false
            })
        ]);

        const { container } = render(
            <UserDialogBioHistoryPanel userId="usr_self" />
        );
        await screen.findByText(BASELINE_TEXT);

        const [entry] = entries(container);
        expect(entry.textContent).toContain('first bio');
        expect(entry.querySelector('.x-text-removed')).toBeNull();
        expect(entry.querySelector('.x-text-added')).toBeNull();
    });

    it('keeps a cleared bio visible as a change', async () => {
        mocks.getSelfProfileBioHistory.mockResolvedValue([
            createRow({ value: '', previousValue: 'bye' })
        ]);

        const { container } = render(
            <UserDialogBioHistoryPanel userId="usr_self" />
        );
        await screen.findByRole('list');

        const [entry] = entries(container);
        expect(entry.querySelector('.x-text-removed')?.textContent).toBe('bye');
        expect(entry.textContent).toContain('\u2014');
    });

    it('shows the absolute change time in the entry title', async () => {
        mocks.getSelfProfileBioHistory.mockResolvedValue([createRow()]);

        const { container } = render(
            <UserDialogBioHistoryPanel userId="usr_self" />
        );
        await screen.findByRole('list');

        const time = container.querySelector<HTMLTimeElement>('li time');
        expect(time?.dateTime).toBe('2026-12-15T10:00:00Z');
        expect(time?.parentElement?.getAttribute('title')).toContain('2026');
        // 时间用小字、数字等宽（不用等宽字体，和正文的字重保持一致）。
        expect(time?.parentElement?.className).toContain('tabular-nums');
        expect(time?.parentElement?.className).not.toContain('font-mono');
    });

    it('lists every entry and keeps each one collapsed by default', async () => {
        setRenderedHeights(200, 60);
        mocks.getSelfProfileBioHistory.mockResolvedValue(threeRows());

        const { container } = render(
            <UserDialogBioHistoryPanel userId="usr_self" />
        );
        await screen.findByRole('list');
        await expandRemaining();

        // 条目一条不少，顺序照旧。
        expect(entryIds(container)).toEqual([
            '2026-12-15T10:00:00Z',
            '2026-12-10T10:00:00Z',
            '2026-12-01T10:00:00Z'
        ]);
        // 每一条都只露开头几行（省略号截断），并带自己的「展开」。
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

        // 条目之间用更轻的分隔线；全部收起时列表封顶并在卡片内部滚动。
        const list = container.querySelector('ul');
        expect(list?.className).toContain('divide-y');
        expect(list?.className).toContain('max-h-60');
        expect(list?.className).toContain('overflow-y-auto');
    });

    it('expands only the clicked entry and collapses it again', async () => {
        setRenderedHeights(200, 60);
        mocks.getSelfProfileBioHistory.mockResolvedValue(threeRows());

        const { container } = render(
            <UserDialogBioHistoryPanel userId="usr_self" />
        );
        await screen.findByRole('list');
        await expandRemaining();

        const [newest, middle, oldest] = entries(container);
        fireEvent.click(
            within(middle as HTMLElement).getByRole('button', {
                name: EXPAND_TEXT
            })
        );

        // 只有被点的那条完整显示，另外两条保持截断。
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
        expect(
            within(oldest as HTMLElement).getByRole('button', {
                name: EXPAND_TEXT
            })
        ).toBeTruthy();

        // 有条目展开时列表放开高度，完整内容不被卡片内的滚动区截掉。
        const expandedList = container.querySelector('ul');
        expect(expandedList?.className).toContain('max-h-none');
        expect(expandedList?.className).not.toContain('max-h-60');

        fireEvent.click(
            within(middle as HTMLElement).getByRole('button', {
                name: COLLAPSE_TEXT
            })
        );

        expect(contentOf(middle).className).toContain('line-clamp-3');
        expect(contentOf(newest).className).toContain('line-clamp-3');
        expect(contentOf(oldest).className).toContain('line-clamp-3');
        expect(container.querySelector('ul')?.className).toContain('max-h-60');
    });

    it('leaves entries that fit without a toggle', async () => {
        setRenderedHeights(40, 60);
        mocks.getSelfProfileBioHistory.mockResolvedValue(threeRows());

        const { container } = render(
            <UserDialogBioHistoryPanel userId="usr_self" />
        );
        await screen.findByRole('list');
        await expandRemaining();

        expect(entries(container)).toHaveLength(3);
        for (const entry of entries(container)) {
            expect(
                within(entry as HTMLElement).queryByRole('button')
            ).toBeNull();
        }
    });

    it('shows only the newest entry until the rest are requested', async () => {
        mocks.getSelfProfileBioHistory.mockResolvedValue(threeRows());

        const { container } = render(
            <UserDialogBioHistoryPanel userId="usr_self" />
        );
        await screen.findByRole('list');

        // 默认只列最新一条（数据按时间倒序，第一条即最新）。
        expect(entryIds(container)).toEqual(['2026-12-15T10:00:00Z']);
        const toggle = screen.getByTestId(TOGGLE_REMAINING_TESTID);
        expect(toggle.textContent).toBe(SHOW_REMAINING_TEXT);
        expect(toggle.getAttribute('aria-expanded')).toBe('false');

        // 点一下：全部记录列出来，按钮换成「收起」。
        fireEvent.click(toggle);
        expect(entryIds(container)).toEqual([
            '2026-12-15T10:00:00Z',
            '2026-12-10T10:00:00Z',
            '2026-12-01T10:00:00Z'
        ]);
        const expandedToggle = screen.getByTestId(TOGGLE_REMAINING_TESTID);
        expect(expandedToggle.textContent).toBe(COLLAPSE_TEXT);
        expect(expandedToggle.getAttribute('aria-expanded')).toBe('true');

        // 再点一下：收回最新一条。
        fireEvent.click(expandedToggle);
        expect(entryIds(container)).toEqual(['2026-12-15T10:00:00Z']);
        expect(screen.getByTestId(TOGGLE_REMAINING_TESTID).textContent).toBe(
            SHOW_REMAINING_TEXT
        );
    });

    it('uses the singular key when one entry is left', async () => {
        mocks.getSelfProfileBioHistory.mockResolvedValue(
            threeRows().slice(0, 2)
        );

        render(<UserDialogBioHistoryPanel userId="usr_self" />);
        await screen.findByRole('list');

        expect(screen.getByTestId(TOGGLE_REMAINING_TESTID).textContent).toBe(
            SHOW_REMAINING_ONE_TEXT
        );
    });

    it('has no remaining toggle when there is a single entry', async () => {
        mocks.getSelfProfileBioHistory.mockResolvedValue([createRow()]);

        const { container } = render(
            <UserDialogBioHistoryPanel userId="usr_self" />
        );
        await screen.findByRole('list');

        expect(entries(container)).toHaveLength(1);
        expect(screen.queryByTestId(TOGGLE_REMAINING_TESTID)).toBeNull();
    });

    it('expands the located entry on its own', async () => {
        const scrollIntoView = vi.fn();
        Object.defineProperty(Element.prototype, 'scrollIntoView', {
            configurable: true,
            writable: true,
            value: scrollIntoView
        });
        setRenderedHeights(200, 60);
        mocks.getSelfProfileBioHistory.mockResolvedValue(threeRows());

        const { container } = render(
            <UserDialogBioHistoryPanel highlightRowId={1} userId="usr_self" />
        );
        // 定位到的那条不是最新一条：其余记录自动展开（没有点过任何按钮），等它出现。
        await screen.findByText(BASELINE_TEXT);

        expect(entries(container)).toHaveLength(3);
        const remainingToggle = screen.getByTestId(TOGGLE_REMAINING_TESTID);
        expect(remainingToggle.textContent).toBe(COLLAPSE_TEXT);
        expect(remainingToggle.getAttribute('aria-expanded')).toBe('true');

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

    it('lets the located entry be collapsed again by hand', async () => {
        setRenderedHeights(200, 60);
        mocks.getSelfProfileBioHistory.mockResolvedValue(threeRows());

        const { container } = render(
            <UserDialogBioHistoryPanel highlightRowId={1} userId="usr_self" />
        );
        // 同上：等被定位的那条（自动展开后）出现。
        await screen.findByText(BASELINE_TEXT);

        const oldest = entries(container)[2];
        fireEvent.click(
            within(oldest as HTMLElement).getByRole('button', {
                name: COLLAPSE_TEXT
            })
        );

        expect(contentOf(oldest).className).toContain('line-clamp-3');
        expect(
            within(oldest as HTMLElement).getByRole('button', {
                name: EXPAND_TEXT
            })
        ).toBeTruthy();
    });

    it('renders nothing in the card body while loading', async () => {
        let resolveRows: (rows: SelfProfileBioHistoryRow[]) => void = () => {};
        mocks.getSelfProfileBioHistory.mockReturnValue(
            new Promise<SelfProfileBioHistoryRow[]>((resolve) => {
                resolveRows = resolve;
            })
        );

        const { container } = render(
            <UserDialogBioHistoryPanel userId="usr_self" />
        );

        expect(screen.getByText(TITLE_TEXT)).toBeTruthy();
        expect(container.querySelector('li')).toBeNull();
        expect(screen.queryByText(EMPTY_TEXT)).toBeNull();

        await act(async () => {
            resolveRows([createRow()]);
        });

        expect(entries(container)).toHaveLength(1);
    });

    it('shows the empty text when there are no rows', async () => {
        mocks.getSelfProfileBioHistory.mockResolvedValue([]);

        const { container } = render(
            <UserDialogBioHistoryPanel userId="usr_self" />
        );

        expect(await screen.findByText(EMPTY_TEXT)).toBeTruthy();
        expect(container.querySelector('li')).toBeNull();
    });

    it('shows the empty text when the request rejects', async () => {
        const debugSpy = vi
            .spyOn(console, 'debug')
            .mockImplementation(() => undefined);
        mocks.getSelfProfileBioHistory.mockRejectedValue(new Error('boom'));

        render(<UserDialogBioHistoryPanel userId="usr_self" />);

        expect(await screen.findByText(EMPTY_TEXT)).toBeTruthy();
        expect(debugSpy).toHaveBeenCalled();
    });

    it('skips the request without an owner id', async () => {
        mocks.getSelfProfileBioHistory.mockResolvedValue([createRow()]);

        render(<UserDialogBioHistoryPanel userId="" />);

        expect(await screen.findByText(EMPTY_TEXT)).toBeTruthy();
        expect(mocks.getSelfProfileBioHistory).not.toHaveBeenCalled();
    });
});
