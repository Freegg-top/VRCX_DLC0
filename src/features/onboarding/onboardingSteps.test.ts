import { describe, expect, it } from 'vitest';

import en from './locales/en.json';
import zhCN from './locales/zh-CN.json';
import zhTW from './locales/zh-TW.json';
import {
    ONBOARDING_STEPS,
    ONBOARDING_STEP_COUNT,
    getOnboardingStepIndex,
    type OnboardingBlock,
    type OnboardingStep
} from './onboardingSteps';

const LOCALES: Record<string, Record<string, unknown>> = { en, zhCN, zhTW };

function collectKeys(step: OnboardingStep): string[] {
    const keys = [step.titleKey, step.descriptionKey];
    for (const block of step.blocks) {
        switch (block.kind) {
            case 'hero':
                keys.push(block.badgeKey, block.detailKey);
                break;
            case 'cards':
                for (const item of block.items) {
                    keys.push(item.titleKey, item.descriptionKey);
                }
                break;
            case 'steps':
                for (const item of block.items) {
                    keys.push(item.titleKey, item.descriptionKey);
                }
                break;
            case 'callout':
                keys.push(block.titleKey, block.descriptionKey);
                for (const point of block.points) {
                    keys.push(point.key);
                }
                break;
            case 'note':
                keys.push(block.key);
                break;
            case 'done':
                keys.push(block.titleKey, block.detailKey);
                break;
            case 'illustration':
                break;
        }
    }
    return keys;
}

function lookup(
    messages: Record<string, unknown>,
    key: string
): string | undefined {
    let current: unknown = messages;
    for (const part of key.split('.')) {
        if (typeof current !== 'object' || current === null) {
            return undefined;
        }
        current = (current as Record<string, unknown>)[part];
    }
    return typeof current === 'string' ? current : undefined;
}

function hasBlock(blocks: readonly OnboardingBlock[], kind: string): boolean {
    return blocks.some((block) => block.kind === kind);
}

describe('onboarding step data', () => {
    it('has unique ids and a stable step count', () => {
        const ids = ONBOARDING_STEPS.map((step) => step.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(ONBOARDING_STEP_COUNT).toBe(ONBOARDING_STEPS.length);
        expect(getOnboardingStepIndex('welcome')).toBe(0);
        expect(getOnboardingStepIndex('missing')).toBe(-1);
    });

    it('covers every topic the guide promises', () => {
        const ids = ONBOARDING_STEPS.map((step) => step.id);
        expect(ids).toEqual([
            'welcome',
            'basics',
            'accounts',
            'focus',
            'cloud',
            'push',
            'watch',
            'lookup',
            'sharing',
            'pages',
            'background'
        ]);
    });

    it('opens with the welcome hero and ends with the done block', () => {
        const [first] = ONBOARDING_STEPS;
        const last = ONBOARDING_STEPS[ONBOARDING_STEPS.length - 1];
        expect(hasBlock(first.blocks, 'hero')).toBe(true);
        expect(hasBlock(last.blocks, 'done')).toBe(true);
    });

    it('gives every step a title, a description and at least one block', () => {
        for (const step of ONBOARDING_STEPS) {
            expect(step.titleKey.length).toBeGreaterThan(0);
            expect(step.descriptionKey.length).toBeGreaterThan(0);
            expect(step.blocks.length).toBeGreaterThan(0);
        }
    });

    it('resolves every key in every shipped locale', () => {
        for (const [language, messages] of Object.entries(LOCALES)) {
            for (const step of ONBOARDING_STEPS) {
                for (const key of collectKeys(step)) {
                    const value = lookup(messages, key);
                    expect(value, `${language} is missing ${key}`).toBeTypeOf(
                        'string'
                    );
                    expect(value?.trim().length).toBeGreaterThan(0);
                }
            }
        }
    });

    it('ships the shared action and progress keys in every locale', () => {
        for (const [language, messages] of Object.entries(LOCALES)) {
            for (const key of [
                'progress',
                'actions.skip',
                'actions.back',
                'actions.next',
                'actions.finish'
            ]) {
                expect(
                    lookup(messages, key),
                    `${language} is missing ${key}`
                ).toBeTypeOf('string');
            }
        }
    });

    it('only uses known illustration variants', () => {
        const variants = ONBOARDING_STEPS.flatMap((step) =>
            step.blocks.flatMap((block) =>
                block.kind === 'illustration' ? [block.variant] : []
            )
        );
        expect(new Set(variants)).toEqual(
            new Set([
                'accountCluster',
                'focusAggregate',
                'cloudStatus',
                'watchSources',
                'reportingSwitches',
                'pageList'
            ])
        );
    });
});
