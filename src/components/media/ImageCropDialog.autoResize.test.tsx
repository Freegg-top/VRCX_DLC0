// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getBool: vi.fn(),
    setBool: vi.fn(),
    cropImage: vi.fn()
}));

vi.mock('react-easy-crop/react-easy-crop.css', () => ({}));

vi.mock('react-easy-crop', async () => {
    const R = await import('react');
    return {
        default: (props: { image?: string }) =>
            R.createElement('div', { 'data-testid': 'easy-crop' })
    };
});

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getBool: mocks.getBool,
        setBool: mocks.setBool
    }
}));

vi.mock('./imageCropUtils', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./imageCropUtils')>();
    return {
        ...actual,
        prepareImage: vi.fn().mockResolvedValue({
            img: { width: 100, height: 100 },
            previewSrc: 'data:image/png;base64,preview',
            previewScale: 1
        }),
        cropImage: mocks.cropImage
    };
});

vi.mock('@/ui/shadcn/dialog', async () => {
    const R = await import('react');
    return {
        Dialog: ({ children }: React.PropsWithChildren) =>
            R.createElement('div', null, children),
        DialogContent: ({ children }: React.PropsWithChildren) =>
            R.createElement('section', null, children),
        DialogDescription: ({ children }: React.PropsWithChildren) =>
            R.createElement('p', null, children),
        DialogFooter: ({ children }: React.PropsWithChildren) =>
            R.createElement('footer', null, children),
        DialogHeader: ({ children }: React.PropsWithChildren) =>
            R.createElement('header', null, children),
        DialogTitle: ({ children }: React.PropsWithChildren) =>
            R.createElement('h1', null, children)
    };
});

import { ImageCropDialog } from './ImageCropDialog';

function imageFile() {
    return new File([new Uint8Array([1, 2, 3])], 'print.png', {
        type: 'image/png'
    });
}

describe('ImageCropDialog auto resize', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getBool.mockResolvedValue(false);
        mocks.setBool.mockResolvedValue(null);
        mocks.cropImage.mockResolvedValue(new Blob(['cropped']));
    });

    afterEach(cleanup);

    it('uploads the original file without cropping when auto resize is on', async () => {
        mocks.getBool.mockResolvedValue(true);
        const onConfirm = vi.fn();
        const file = imageFile();

        render(
            React.createElement(ImageCropDialog, {
                open: true,
                file,
                aspectRatio: 1,
                onConfirm
            })
        );

        const upload = await screen.findByText('message.image.action.upload');
        await waitFor(() =>
            expect(mocks.getBool).toHaveBeenCalledWith(
                'VRCX_imageCropAutoResize',
                false
            )
        );

        fireEvent.click(upload);

        await waitFor(() => expect(onConfirm).toHaveBeenCalled());
        expect(mocks.cropImage).not.toHaveBeenCalled();
        expect(onConfirm.mock.calls[0]?.[0]).toBe(file);
    });

    it('crops the image when auto resize is off', async () => {
        const onConfirm = vi.fn();

        render(
            React.createElement(ImageCropDialog, {
                open: true,
                file: imageFile(),
                aspectRatio: 1,
                onConfirm
            })
        );

        const upload = await screen.findByText('message.image.action.upload');
        await waitFor(() =>
            expect(mocks.getBool).toHaveBeenCalledWith(
                'VRCX_imageCropAutoResize',
                false
            )
        );

        fireEvent.click(upload);

        await waitFor(() => expect(mocks.cropImage).toHaveBeenCalled());
        expect(onConfirm).toHaveBeenCalled();
    });

    it('persists the auto resize toggle back to config', async () => {
        const { container } = render(
            React.createElement(ImageCropDialog, {
                open: true,
                file: imageFile(),
                aspectRatio: 1
            })
        );

        const checkbox = await waitFor(() => {
            const element = container.querySelector(
                '#image-crop-auto-resize'
            ) as HTMLElement | null;
            expect(element).toBeTruthy();
            return element as HTMLElement;
        });

        fireEvent.click(checkbox);

        expect(mocks.setBool).toHaveBeenCalledWith(
            'VRCX_imageCropAutoResize',
            true
        );
    });
});
