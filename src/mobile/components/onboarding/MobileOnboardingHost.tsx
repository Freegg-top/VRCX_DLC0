// 向导宿主：首次自动弹出（useMobileOnboardingAutoOpen）+ 对话框本体。
//
// 由外壳（`shell/MobileShell.tsx`）挂载一次：与路由无关、登录后常驻；
// 「重播向导」通过 `mobileOnboardingStore` 打开同一个实例。无 props。

import { MobileOnboardingDialog } from './MobileOnboardingDialog';
import { useMobileOnboardingAutoOpen } from './useMobileOnboardingAutoOpen';

export function MobileOnboardingHost() {
    useMobileOnboardingAutoOpen();
    return <MobileOnboardingDialog />;
}
