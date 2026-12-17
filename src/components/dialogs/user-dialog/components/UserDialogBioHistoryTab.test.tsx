// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen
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

beforeEach(() => {
    mocks.countUserBioHistory.mockReset().mockResolvedValue(0);
    mocks.listUserBioHistory.mockReset().mockResolvedValue([]);
    mocks.getSelfProfileBioHistory.mockReset().mockResolvedValue([]);
});

afterEach(cleanup);

describe('UserDialogBioHistoryTab', () => {
    it('lists the changes newest first with the previous bio above the new one', async () => {
        mocks.listUserBioHistory.mockResolvedValue([
            createRow({
                id: 2,
                createdAt: '2026-12-15T10:00:00Z',
                value: 'new bio',
                previousValue: 'old bio'
            }),
            createRow({
                id: 1,
                createdAt: '2026-12-01T10:00:00Z',
                value: 'old bio',
                previousValue: '',
                previousKnown: false
            })
        ]);

        const { container } = renderTab();
        await screen.findByRole('list');

        expect(mocks.listUserBioHistory).toHaveBeenCalledWith('usr_other', 200);

        const [latest, oldest] = entries(container);
        expect(entries(container)).toHaveLength(2);
        expect(latest.querySelector('time')?.dateTime).toBe(
            '2026-12-15T10:00:00Z'
        );
        expect(oldest.querySelector('time')?.dateTime).toBe(
            '2026-12-01T10:00:00Z'
        );

        // 有旧值：旧简介带「之前」标注，排在新的上面。
        expect(latest.textContent).toContain(PREVIOUS_TEXT);
        const [previousBio, newBio] = [...latest.querySelectorAll('pre')].map(
            (pre) => pre.textContent
        );
        expect(previousBio).toBe('old bio');
        expect(newBio).toBe('new bio');

        // 第一条记录没有旧值：只标「首次记录的简介」。
        expect(oldest.textContent).toContain(BASELINE_TEXT);
        expect(oldest.textContent).not.toContain(PREVIOUS_TEXT);
        expect(oldest.querySelectorAll('pre')).toHaveLength(1);
        expect(oldest.querySelector('pre')?.textContent).toBe('old bio');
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
        const newBio = [...latest.querySelectorAll('pre')].at(-1);
        expect(newBio?.textContent).toBe('first line\nsecond line');
        expect(newBio?.className).toContain('whitespace-pre-wrap');
        expect(newBio?.className).toContain('select-text');

        // 清空简介也算一次变更：正文留破折号占位。
        expect([...cleared.querySelectorAll('pre')].at(-1)?.textContent).toBe(
            '—'
        );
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
