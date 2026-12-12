import { describe, expect, it } from 'vitest';

import {
    isRecapEntranceAnimation,
    recapEntranceAnimations
} from './annualRecapEntrance';

function animation(name: string, endTime: number, currentTime: number) {
    return {
        animationName: name,
        currentTime,
        effect: { getComputedTiming: () => ({ endTime }) }
    };
}

function root(animations: unknown[]): Element {
    return {
        getAnimations: () => animations
    } as unknown as Element;
}

describe('isRecapEntranceAnimation', () => {
    it('counts reveal animations as part of the entrance', () => {
        expect(isRecapEntranceAnimation('ar-page-in')).toBe(true);
        expect(isRecapEntranceAnimation('ar-remark-in')).toBe(true);
        expect(isRecapEntranceAnimation('ar-fade-in')).toBe(true);
    });

    it('leaves ambient motion out', () => {
        expect(isRecapEntranceAnimation('ar-ken-burns')).toBe(false);
        expect(isRecapEntranceAnimation('ar-marquee')).toBe(false);
        expect(isRecapEntranceAnimation('ar-shape-float')).toBe(false);
        expect(isRecapEntranceAnimation(undefined)).toBe(false);
    });
});

describe('recapEntranceAnimations', () => {
    it('keeps the entrance animations with how long they have left', () => {
        const found = recapEntranceAnimations(
            root([
                animation('ar-page-in', 700, 100),
                animation('ar-rise-in', 700, 700),
                animation('ar-ken-burns', 12_000, 0)
            ])
        );
        expect(found.map((item) => item.name)).toEqual([
            'ar-page-in',
            'ar-rise-in'
        ]);
        expect(found.map((item) => item.remainingMs)).toEqual([600, 0]);
    });

    it('skips endless animations and non-css animations', () => {
        expect(
            recapEntranceAnimations(
                root([
                    animation('ar-marquee', Number.POSITIVE_INFINITY, 0),
                    {
                        currentTime: 0,
                        effect: { getComputedTiming: () => ({}) }
                    }
                ])
            )
        ).toEqual([]);
    });

    it('returns nothing without the Web Animations API', () => {
        expect(recapEntranceAnimations(null)).toEqual([]);
        expect(recapEntranceAnimations({} as Element)).toEqual([]);
    });
});
