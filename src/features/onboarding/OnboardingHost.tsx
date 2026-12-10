// 向导宿主: 首次自动弹出 (useOnboardingAutoOpen) + 对话框本体。
// 由 AppBootstrap 挂载一次, 设置页「重播向导」通过 onboardingStore 打开同一个实例。

import { OnboardingDialog } from './OnboardingDialog';
import { useOnboardingAutoOpen } from './useOnboardingAutoOpen';

export function OnboardingHost() {
    useOnboardingAutoOpen();
    return <OnboardingDialog />;
}
