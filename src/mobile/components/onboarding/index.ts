// 手机端新手向导的对外出口（外壳挂载 / 设置页重播都从这里取）。

export { MobileOnboardingHost } from './MobileOnboardingHost';
export {
    MOBILE_ONBOARDING_STEPS,
    MOBILE_ONBOARDING_STEP_COUNT,
    getMobileOnboardingStepIndex,
    type MobileOnboardingBlock,
    type MobileOnboardingStep
} from './mobileOnboardingSteps';
export {
    closeMobileOnboardingGuide,
    openMobileOnboardingGuide,
    resetMobileOnboardingStoreForTests,
    useMobileOnboardingStore
} from '../../state/mobileOnboardingStore';
