import { describe, expect, it } from 'vitest';

import en from './locales/en.json';
import zhCN from './locales/zh-CN.json';
import zhTW from './locales/zh-TW.json';
import {
    LEGACY_IMPORT_STEP,
    LEGACY_IMPORT_STEP_ID,
    ONBOARDING_STEPS,
    ONBOARDING_STEP_COUNT,
    buildOnboardingSteps,
    getOnboardingStepIndex,
    type OnboardingBlock,
    type OnboardingStep
} from './onboardingSteps';

const LOCALES: Record<string, Record<string, unknown>> = { en, zhCN, zhTW };

/** OnboardingLegacyImportCard / useLegacyVrcxImport 用到、但不在步骤数据里的 key。 */
const LEGACY_IMPORT_CARD_KEYS = [
    'legacy_import.source_title',
    'legacy_import.source_description',
    'legacy_import.import_button',
    'legacy_import.importing_button',
    'legacy_import.later_button',
    'legacy_import.ready_banner',
    'legacy_import.running_banner',
    'legacy_import.recheck_button',
    'legacy_import.running_alert_title',
    'legacy_import.running_alert_description',
    'legacy_import.running_alert_confirm'
];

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
            case 'legacyImport':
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

describe('conditional legacy import step', () => {
    it('keeps the plain guide untouched when there is no legacy data', () => {
        const steps = buildOnboardingSteps(false);
        expect(steps).toBe(ONBOARDING_STEPS);
        expect(steps).toHaveLength(ONBOARDING_STEP_COUNT);
        expect(steps.some((step) => step.id === LEGACY_IMPORT_STEP_ID)).toBe(
            false
        );
    });

    it('adds exactly one step right before the closing step', () => {
        const steps = buildOnboardingSteps(true);
        const ids = steps.map((step) => step.id);
        expect(steps).toHaveLength(ONBOARDING_STEP_COUNT + 1);
        expect(ids).toEqual([
            ...ONBOARDING_STEPS.slice(0, -1).map((step) => step.id),
            LEGACY_IMPORT_STEP_ID,
            ONBOARDING_STEPS[ONBOARDING_STEPS.length - 1].id
        ]);
        expect(new Set(ids).size).toBe(ids.length);
        // 收尾仍是带「完成」块的最后一步。
        expect(hasBlock(steps[steps.length - 1].blocks, 'done')).toBe(true);
        expect(LEGACY_IMPORT_STEP.id).toBe(LEGACY_IMPORT_STEP_ID);
    });

    it('explains coexistence, copying and the uninstall order', () => {
        const pointKeys = collectKeys(LEGACY_IMPORT_STEP).filter((key) =>
            key.includes('.point_')
        );
        expect(pointKeys).toEqual([
            'legacy_import.point_coexist_title',
            'legacy_import.point_coexist_description',
            'legacy_import.point_copy_title',
            'legacy_import.point_copy_description',
            'legacy_import.point_order_title',
            'legacy_import.point_order_description'
        ]);
        expect(hasBlock(LEGACY_IMPORT_STEP.blocks, 'legacyImport')).toBe(true);
    });

    it('resolves every legacy import key in every shipped locale', () => {
        for (const [language, messages] of Object.entries(LOCALES)) {
            for (const key of [
                ...collectKeys(LEGACY_IMPORT_STEP),
                ...LEGACY_IMPORT_CARD_KEYS
            ]) {
                const value = lookup(messages, key);
                expect(value, `${language} is missing ${key}`).toBeTypeOf(
                    'string'
                );
                expect(value?.trim().length).toBeGreaterThan(0);
            }
        }
    });

    it('names the legacy data folder in the uninstall warning', () => {
        for (const messages of Object.values(LOCALES)) {
            expect(
                lookup(messages, 'legacy_import.point_order_description')
            ).toContain('%APPDATA%\\VRCX');
        }
    });
});
