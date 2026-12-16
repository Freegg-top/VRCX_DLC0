// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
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
        mocks.getSelfProfileBioHistory.mockResolvedValue([
            createRow({
                id: 2,
                createdAt: '2026-12-15T10:00:00Z',
                value: 'hello there',
                previousValue: 'hello world'
            }),
            createRow({
                id: 1,
                createdAt: '2026-12-01T10:00:00Z',
                value: 'hello world',
                previousValue: '',
                previousKnown: false
            })
        ]);

        const { container } = render(
            <UserDialogBioHistoryPanel userId="usr_self" />
        );
        await screen.findByText(BASELINE_TEXT);

        const [latest, oldest] = entries(container);
        expect(entries(container)).toHaveLength(2);
        expect(latest.querySelector('time')?.dateTime).toBe(
            '2026-12-15T10:00:00Z'
        );
        expect(oldest.querySelector('time')?.dateTime).toBe(
            '2026-12-01T10:00:00Z'
        );

        // 有旧值：红绿词级差异。
        const diff = latest.querySelector('pre');
        expect(diff?.querySelector('.x-text-removed')?.textContent).toBe(
            'world'
        );
        expect(diff?.querySelector('.x-text-added')?.textContent).toBe('there');
        expect(diff?.textContent).toContain('hello');

        // 第一条记录：只有原文，没有差异标记。
        expect(oldest.textContent).toContain(BASELINE_TEXT);
        expect(oldest.textContent).toContain('hello world');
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

        const diff = container.querySelector('li pre');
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
        expect(entry.querySelector('.x-text-added')).toBeNull();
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
    });

    it('caps the list height and keeps the entries compact', async () => {
        mocks.getSelfProfileBioHistory.mockResolvedValue([
            createRow({ id: 2 }),
            createRow({ id: 1 })
        ]);

        const { container } = render(
            <UserDialogBioHistoryPanel userId="usr_self" />
        );
        await screen.findByRole('list');

        const list = container.querySelector('ul');
        expect(list?.className).toContain('max-h-60');
        expect(list?.className).toContain('overflow-y-auto');
        expect(container.querySelector('li pre')?.className).toContain(
            'text-xs'
        );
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
