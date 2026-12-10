// 「已看过向导」配置键与读写。
//
// 用 configs 表 (configRepository) 而不是 localStorage: 旧版 VRCX_DLC 用的是
// localStorage 的 VRCX_dlcx_onboarded, 升级到新版后不会带过来 —— 新版按「没看过」
// 处理, 首次启动会再弹一次, 这是有意为之 (向导内容已经重做)。

import configRepository from '@/repositories/configRepository';

export const ONBOARDING_SEEN_CONFIG_KEY = 'onboarding_dlcx_guide_seen';

export async function isOnboardingGuideSeen(): Promise<boolean> {
    return configRepository.getBool(ONBOARDING_SEEN_CONFIG_KEY, false);
}

export async function markOnboardingGuideSeen(): Promise<void> {
    await configRepository.setBool(ONBOARDING_SEEN_CONFIG_KEY, true);
}
