// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';

import { rowFits } from './statusBarRowFit';

function row(clientWidth: number, scrollWidth: number): HTMLElement {
    const element = document.createElement('div');
    Object.defineProperty(element, 'clientWidth', {
        configurable: true,
        value: clientWidth
    });
    Object.defineProperty(element, 'scrollWidth', {
        configurable: true,
        value: scrollWidth
    });
    return element;
}

describe('rowFits', () => {
    it('fits when the row content ends inside the row', () => {
        expect(rowFits(row(300, 300))).toBe(true);
        expect(rowFits(row(300, 280))).toBe(true);
    });

    it('does not fit once the row content overflows', () => {
        expect(rowFits(row(300, 301))).toBe(false);
        expect(rowFits(row(300, 420))).toBe(false);
    });
});
