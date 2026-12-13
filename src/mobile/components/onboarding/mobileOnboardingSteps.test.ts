// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';

import { onboardingEn, onboardingZhCN } from '../../i18n/strings/onboarding';
import { mobileRoutes } from '../../routes';
import {
    MOBILE_ONBOARDING_STEPS,
    MOBILE_ONBOARDING_STEP_COUNT,
    getMobileOnboardingStepIndex,
    type MobileOnboardingBlock,
    type MobileOnboardingStep
} from './mobileOnboardingSteps';

/**
 * 手机端向导的步骤数据：结构（开场 / 收尾 / 每步都有内容）、中英两份文案全部命中、
 * 「带我去看看」的落点必须是真实存在的移动端路由。
 */

const BUNDLES: Record<string, Record<string, unknown>> = {
    zhCN: onboardingZhCN,
    en: onboardingEn
};

function collectKeys(step: MobileOnboardingStep): string[] {
    const keys = [step.titleKey, step.descriptionKey];
    if (step.jump) {
        keys.push(step.jump.labelKey);
    }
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

function hasBlock(
    blocks: readonly MobileOnboardingBlock[],
    kind: MobileOnboardingBlock['kind']
): boolean {
    return blocks.some((block) => block.kind === kind);
}

describe('mobile onboarding step data', () => {
    it('has unique ids and a stable step count', () => {
        const ids = MOBILE_ONBOARDING_STEPS.map((step) => step.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(MOBILE_ONBOARDING_STEP_COUNT).toBe(
            MOBILE_ONBOARDING_STEPS.length
        );
        expect(getMobileOnboardingStepIndex('welcome')).toBe(0);
        expect(getMobileOnboardingStepIndex('missing')).toBe(-1);
    });

    it('covers only what exists on the phone', () => {
        expect(MOBILE_ONBOARDING_STEPS.map((step) => step.id)).toEqual([
            'welcome',
            'tabs',
            'sync',
            'accounts',
            'scope',
            'settings',
            'ready'
        ]);
    });

    it('opens with the welcome hero and ends with the done block', () => {
        const [first] = MOBILE_ONBOARDING_STEPS;
        const last =
            MOBILE_ONBOARDING_STEPS[MOBILE_ONBOARDING_STEPS.length - 1];
        expect(hasBlock(first.blocks, 'hero')).toBe(true);
        expect(hasBlock(last.blocks, 'done')).toBe(true);
    });

    it('gives every step a title, a description and at least one block', () => {
        for (const step of MOBILE_ONBOARDING_STEPS) {
            expect(step.titleKey.length).toBeGreaterThan(0);
            expect(step.descriptionKey.length).toBeGreaterThan(0);
            expect(step.blocks.length).toBeGreaterThan(0);
        }
    });

    it('gives every content step a "take me there" jump', () => {
        for (const step of MOBILE_ONBOARDING_STEPS) {
            const isBookend = step.id === 'welcome' || step.id === 'ready';
            expect(
                Boolean(step.jump),
                `${step.id} should ${isBookend ? 'not ' : ''}have a jump`
            ).toBe(!isBookend);
        }
    });

    it('only jumps to routes that exist in the mobile route table', () => {
        const paths = new Set(
            mobileRoutes.map((route) => route.path).filter(Boolean)
        );
        for (const step of MOBILE_ONBOARDING_STEPS) {
            if (!step.jump) {
                continue;
            }
            expect(
                paths.has(step.jump.to),
                `${step.id} jumps to unknown route ${step.jump.to}`
            ).toBe(true);
        }
    });

    it('resolves every key in both shipped locales', () => {
        for (const [language, messages] of Object.entries(BUNDLES)) {
            for (const step of MOBILE_ONBOARDING_STEPS) {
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

    it('ships the shared action and progress keys in both locales', () => {
        for (const [language, messages] of Object.entries(BUNDLES)) {
            for (const key of [
                'onboarding.dialog_label',
                'onboarding.progress',
                'onboarding.actions.skip',
                'onboarding.actions.back',
                'onboarding.actions.next',
                'onboarding.actions.finish'
            ]) {
                expect(
                    lookup(messages, key),
                    `${language} is missing ${key}`
                ).toBeTypeOf('string');
            }
        }
    });

    it('only uses known illustration variants', () => {
        const variants = MOBILE_ONBOARDING_STEPS.flatMap((step) =>
            step.blocks.flatMap((block) =>
                block.kind === 'illustration' ? [block.variant] : []
            )
        );
        expect(new Set(variants)).toEqual(
            new Set([
                'phoneTabs',
                'syncPause',
                'accountCluster',
                'focusAggregate'
            ])
        );
    });

    it('never mentions desktop-only features', () => {
        const banned = [
            '托盘',
            '右键',
            '叠加层',
            '旧版 VRCX',
            'Ctrl+K',
            'tray'
        ];
        for (const [language, messages] of Object.entries(BUNDLES)) {
            const texts: string[] = [];
            const walk = (value: unknown) => {
                if (typeof value === 'string') {
                    texts.push(value);
                    return;
                }
                if (value && typeof value === 'object') {
                    for (const child of Object.values(value)) {
                        walk(child);
                    }
                }
            };
            walk(messages);
            for (const text of texts) {
                for (const word of banned) {
                    expect(
                        text.includes(word),
                        `${language} mentions desktop-only "${word}": ${text}`
                    ).toBe(false);
                }
            }
        }
    });
});
