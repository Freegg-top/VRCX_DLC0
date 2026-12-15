// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { UserDialogProfileBackgroundLayer } from './UserDialogProfileBackgroundLayer';

afterEach(() => {
    cleanup();
    document
        .querySelectorAll('[data-slot="dialog-content"]')
        .forEach((node) => node.remove());
});

const backgroundStyle = {
    backgroundImage: 'url("https://example.test/bg.png")',
    backgroundPosition: 'top center',
    backgroundSize: 'cover'
};

describe('UserDialogProfileBackgroundLayer', () => {
    it('renders nothing without a background style', () => {
        const { container } = render(<UserDialogProfileBackgroundLayer />);

        expect(
            container.querySelector(
                '[data-slot="user-dialog-profile-background"]'
            )
        ).toBeNull();
    });

    it('renders a decorative layer that cannot cover interactions', () => {
        const { container } = render(
            <UserDialogProfileBackgroundLayer style={backgroundStyle} />
        );

        const layer = container.querySelector<HTMLElement>(
            '[data-slot="user-dialog-profile-background"]'
        );
        expect(layer).not.toBeNull();
        expect(layer?.getAttribute('aria-hidden')).toBe('true');
        expect(layer?.className).toContain('pointer-events-none');
        expect(layer?.className).toContain('absolute');
        expect(layer?.className).toContain('inset-0');
        expect(layer?.className).toContain('-z-10');
        expect(layer?.style.backgroundImage).toBe(
            'url("https://example.test/bg.png")'
        );
        // jsdom 会把 `top center` 规整成 `center top`。
        expect(layer?.style.backgroundPosition).toBe('center top');
        expect(layer?.style.backgroundSize).toBe('cover');
    });

    it('stays inside the page when no dialog content element is found', () => {
        const { container } = render(
            <UserDialogProfileBackgroundLayer style={backgroundStyle} />
        );

        const layer = container.querySelector(
            '[data-slot="user-dialog-profile-background"]'
        );
        expect(layer).not.toBeNull();
        expect(layer?.parentElement).toBe(container);
    });

    it('portals into the dialog content element so it fills the whole dialog', () => {
        const dialog = document.createElement('div');
        dialog.setAttribute('data-slot', 'dialog-content');
        const page = document.createElement('div');
        dialog.appendChild(page);
        document.body.appendChild(dialog);

        render(<UserDialogProfileBackgroundLayer style={backgroundStyle} />, {
            container: page
        });

        const layer = dialog.querySelector<HTMLElement>(
            '[data-slot="user-dialog-profile-background"]'
        );
        expect(layer).not.toBeNull();
        expect(layer?.parentElement).toBe(dialog);
        expect(
            page.querySelector('[data-slot="user-dialog-profile-background"]')
        ).toBeNull();
        expect(layer?.className).toContain('inset-0');
        expect(layer?.className).toContain('-z-10');
        expect(layer?.style.backgroundImage).toBe(
            'url("https://example.test/bg.png")'
        );
    });

    it('portals into the nearest dialog content element', () => {
        const outer = document.createElement('div');
        outer.setAttribute('data-slot', 'dialog-content');
        const inner = document.createElement('div');
        inner.setAttribute('data-slot', 'dialog-content');
        const page = document.createElement('div');
        inner.appendChild(page);
        outer.appendChild(inner);
        document.body.appendChild(outer);

        render(<UserDialogProfileBackgroundLayer style={backgroundStyle} />, {
            container: page
        });

        const layer = outer.querySelector(
            '[data-slot="user-dialog-profile-background"]'
        );
        expect(layer?.parentElement).toBe(inner);
    });

    it('drops back to the page when the background style is removed', () => {
        const dialog = document.createElement('div');
        dialog.setAttribute('data-slot', 'dialog-content');
        const page = document.createElement('div');
        dialog.appendChild(page);
        document.body.appendChild(dialog);

        const view = render(
            <UserDialogProfileBackgroundLayer style={backgroundStyle} />,
            { container: page }
        );
        expect(
            dialog.querySelector('[data-slot="user-dialog-profile-background"]')
        ).not.toBeNull();

        view.rerender(<UserDialogProfileBackgroundLayer />);

        expect(
            dialog.querySelector('[data-slot="user-dialog-profile-background"]')
        ).toBeNull();
        expect(
            page.querySelector('[data-slot="user-dialog-profile-background"]')
        ).toBeNull();
    });
});
