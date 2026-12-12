// 新手向导的对外出口 (设置页 / AppBootstrap 只从这里拿)。

export { OnboardingHost } from './OnboardingHost';
export { ONBOARDING_NS } from './onboardingI18n';
export {
    ONBOARDING_SEEN_CONFIG_KEY,
    isOnboardingGuideSeen,
    markOnboardingGuideSeen
} from './onboardingSeen';
export {
    LEGACY_IMPORT_STEP,
    LEGACY_IMPORT_STEP_ID,
    ONBOARDING_STEPS,
    ONBOARDING_STEP_COUNT,
    buildOnboardingSteps,
    getOnboardingStepIndex,
    type OnboardingStep
} from './onboardingSteps';
export {
    closeOnboardingGuide,
    openOnboardingGuide,
    resetOnboardingStoreForTests,
    useOnboardingStore
} from './onboardingStore';
