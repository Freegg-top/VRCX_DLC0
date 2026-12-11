// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getBool: vi.fn(),
    collectInventoryItems: vi.fn(),
    getFileList: vi.fn()
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getBool: mocks.getBool,
        setBool: vi.fn()
    }
}));

vi.mock('@/repositories/vrchatMediaRepository', () => ({
    default: {
        getFileList: mocks.getFileList,
        collectInventoryItems: mocks.collectInventoryItems
    }
}));

vi.mock('@/services/boopRecentService', () => ({
    getRecentBoopEmojis: vi.fn().mockResolvedValue([])
}));

vi.mock('react-router', () => ({
    useNavigate: () => vi.fn()
}));

vi.mock('@/ui/shadcn/dialog', async () => {
    const React = await import('react');
    const Container = ({ children }: { children?: ReactNode }) =>
        React.createElement('div', null, children);

    return {
        Dialog: Container,
        DialogContent: Container,
        DialogDescription: Container,
        DialogFooter: Container,
        DialogHeader: Container,
        DialogTitle: Container
    };
});

import { BoopEmojiDialog } from './BoopEmojiDialog';

const inventoryItems = [
    {
        id: 'inv_ugc',
        name: 'Mine',
        flags: ['ugc'],
        imageUrl: 'https://example.test/ugc.png',
        metadata: { fileId: 'file_ugc' }
    },
    {
        id: 'inv_vrc',
        name: 'VRC',
        flags: [],
        imageUrl: 'https://example.test/vrc.png',
        metadata: { fileId: 'file_vrc' }
    }
];

function renderDialog() {
    return render(
        <BoopEmojiDialog
            open
            onOpenChange={() => {}}
            onSend={() => {}}
            isLocalUserVrcPlusSupporter
        />
    );
}

describe('BoopEmojiDialog VRC emoji preference', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getBool.mockResolvedValue(false);
        mocks.getFileList.mockResolvedValue({ json: [] });
        mocks.collectInventoryItems.mockResolvedValue({
            items: inventoryItems,
            truncated: false
        });
    });

    afterEach(cleanup);

    it('lists only UGC inventory emojis while VRC emojis are hidden', async () => {
        renderDialog();

        await waitFor(() =>
            expect(mocks.collectInventoryItems).toHaveBeenCalledWith({
                types: ['emoji'],
                archived: false
            })
        );

        fireEvent.click(
            await screen.findByText('dialog.boop_dialog.inventory_emojis')
        );

        await waitFor(() =>
            expect(document.querySelector('img[src*="ugc.png"]')).toBeTruthy()
        );
        expect(document.querySelector('img[src*="vrc.png"]')).toBeNull();
    });

    it('lists every inventory emoji when VRC emojis are shown', async () => {
        mocks.getBool.mockResolvedValue(true);
        renderDialog();

        await waitFor(() =>
            expect(mocks.collectInventoryItems).toHaveBeenCalled()
        );

        fireEvent.click(
            await screen.findByText('dialog.boop_dialog.inventory_emojis')
        );

        await waitFor(() =>
            expect(document.querySelector('img[src*="vrc.png"]')).toBeTruthy()
        );
        expect(document.querySelector('img[src*="ugc.png"]')).toBeTruthy();
    });
});
