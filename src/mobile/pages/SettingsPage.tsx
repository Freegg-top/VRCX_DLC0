import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { useSessionStore } from '@/state/sessionStore';
import { Button } from '@/ui/shadcn/button';

import { AboutSettingsSection } from '../components/settings/AboutSettingsSection';
import { AccountsSettingsSection } from '../components/settings/AccountsSettingsSection';
import { DlcxSettingsSection } from '../components/settings/DlcxSettingsSection';
import { FeedbackSettingsSection } from '../components/settings/FeedbackSettingsSection';
import { ImportSettingsSection } from '../components/settings/ImportSettingsSection';
import { InterfaceSettingsSection } from '../components/settings/InterfaceSettingsSection';
import { NotificationActivitySettingsSection } from '../components/settings/NotificationActivitySettingsSection';
import { NotificationSettingsSection } from '../components/settings/NotificationSettingsSection';
import { NotificationsExtraSettingsSection } from '../components/settings/NotificationsExtraSettingsSection';
import { ProxySettingsSection } from '../components/settings/ProxySettingsSection';
import {
    SettingsChipGroup,
    SettingsRow,
    SettingsSection,
    SettingsValueRow
} from '../components/settings/SettingsPrimitives';
import { SocialSettingsSection } from '../components/settings/SocialSettingsSection';
import { UpdateSettingsSection } from '../components/settings/UpdateSettingsSection';
import {
    MOBILE_LANGUAGE_OPTIONS,
    getMobileLanguage,
    setMobileLanguage
} from '../i18n';

/**
 * 设置页（推入页）。
 *
 * 只放有后端能力的设置项（规则：没有命令 / 配置键支撑的功能不画假开关）：
 * 外观与语言、通知勿扰、多账号开关、云端 DLCX、显式代理、反馈、关于
 * （关于区块标明「VRCX-0 的改版」与 GPL-3.0，并给出仓库 / 反馈 / 发布 / 许可证链接）。
 */
export function SettingsPage() {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    const isLoggedIn = useSessionStore((state) => state.isLoggedIn);
    const [language, setLanguage] = useState(getMobileLanguage());

    const handleLanguage = (code: string) => {
        setLanguage(code);
        void setMobileLanguage(code);
    };

    return (
        <div className="mobile-scroll flex min-h-0 flex-1 flex-col gap-6 px-4 py-4">
            {/* 登出状态下设置页仍可达（会话门卫放行 `/settings`）：导入桌面数据要求
                先登出。给一条回到登录页的明路，别让用户卡在这里。 */}
            {isLoggedIn ? null : (
                <SettingsSection title={t('settings.logged_out_title')}>
                    <SettingsRow label={t('settings.logged_out_hint')}>
                        <Button
                            type="button"
                            variant="outline"
                            className="h-11 self-start rounded-xl"
                            onClick={() => navigate('/login')}
                        >
                            {t('settings.go_login')}
                        </Button>
                    </SettingsRow>
                </SettingsSection>
            )}

            <SettingsSection title={t('settings.section_interface')}>
                <SettingsValueRow
                    label={t('settings.appearance')}
                    value={t('settings.appearance_value')}
                />
                <SettingsRow label={t('settings.language')}>
                    <SettingsChipGroup
                        options={MOBILE_LANGUAGE_OPTIONS.map((option) => ({
                            value: option.code,
                            label: option.label
                        }))}
                        value={language}
                        onChange={handleLanguage}
                    />
                </SettingsRow>
            </SettingsSection>

            {/* 第 5 波：桌面「界面」页签里安卓上有渲染载体的四项 + 主题入口。 */}
            <InterfaceSettingsSection />

            <NotificationSettingsSection />
            <NotificationActivitySettingsSection />
            {/* 第 5 波：桌面「通知」页签里手机端还没有的项（系统通知 / 免打扰规则 / Webhook / 测试）。 */}
            <NotificationsExtraSettingsSection />
            <AccountsSettingsSection />
            {/* 第 5 波：桌面「社交」页签。 */}
            <SocialSettingsSection />
            <DlcxSettingsSection />
            <ProxySettingsSection />
            <FeedbackSettingsSection />
            <UpdateSettingsSection />
            <ImportSettingsSection />
            <AboutSettingsSection />
        </div>
    );
}
