import { ExternalLinkIcon, RotateCcwIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { links } from '@/shared/constants/link';

import { openExternalLink } from '../../platform';
import { openMobileOnboardingGuide } from '../onboarding';
import { SettingsSection, SettingsValueRow } from './SettingsPrimitives';

/**
 * 设置页「关于」区块：版本 / 构建 + 改版署名 + 链接。
 *
 * 与桌面「关于」对话框同一口径：
 * - 明确写出「VRCX_DLC0 是 Map1en 的 VRCX-0 的改版，沿用 GPL-3.0」（用户定规：必须标明
 *   是改版并保留上游致谢与许可证）；
 * - 功能链接全部指向我们自己的仓库；上游那条只作为署名，不做功能入口；
 * - 第三方许可清单随安装包附带（`tauri.android.conf.json` 的 `bundle.resources`）。
 */

const ABOUT_LINKS = [
    { key: 'repository', href: links.github },
    { key: 'issues', href: links.issues },
    { key: 'releases', href: links.releases },
    { key: 'license', href: links.license },
    { key: 'upstream_link', href: links.upstream }
] as const;

export function AboutSettingsSection() {
    const { t } = useTranslation('mobile');

    return (
        <SettingsSection
            title={t('settings.section_about')}
            footer={t('about.bundled_licenses')}
        >
            <SettingsValueRow label={t('settings.version')} value={VERSION} />
            {VRCX_0_BUILD_LABEL ? (
                <SettingsValueRow
                    label={t('settings.build')}
                    value={VRCX_0_BUILD_LABEL}
                />
            ) : null}
            <div className="border-border border-b px-4 py-3">
                <p className="text-muted-foreground text-xs leading-relaxed">
                    {t('about.fork_notice')}
                </p>
            </div>
            {ABOUT_LINKS.map((link) => (
                <button
                    key={link.key}
                    type="button"
                    onClick={() => void openExternalLink(link.href)}
                    className="mobile-pressable border-border flex min-h-13 w-full items-center justify-between gap-4 border-b px-4 py-3 text-left last:border-b-0"
                >
                    <span className="text-base">{t(`about.${link.key}`)}</span>
                    <ExternalLinkIcon className="text-muted-foreground size-4 shrink-0" />
                </button>
            ))}
            <button
                type="button"
                onClick={() => openMobileOnboardingGuide()}
                className="mobile-pressable border-border flex min-h-13 w-full items-center justify-between gap-4 border-b px-4 py-3 text-left last:border-b-0"
            >
                <span className="text-base">
                    {t('about.replay_onboarding')}
                </span>
                <RotateCcwIcon className="text-muted-foreground size-4 shrink-0" />
            </button>
        </SettingsSection>
    );
}
