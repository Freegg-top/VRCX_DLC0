import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';

import {
    loadMobileProxySettings,
    saveMobileProxySettings,
    testMobileProxy
} from '../../runtime/mobileProxyController';
import { useMobileProxyStore } from '../../state/mobileProxyStore';
import { MobileTextField } from '../MobileTextField';
import {
    SettingsFailure,
    SettingsSection,
    SettingsStatus,
    SettingsSwitchRow
} from './SettingsPrimitives';

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error ?? '');
}

/**
 * 网络区块：显式代理。
 *
 * 手机系统里设置的 HTTP 代理（Wi-Fi → 代理）应用会自动读取并使用
 * （`src-tauri/src/mobile/system_proxy.rs`）；VPN（流量接管）用户两套网络栈一致，
 * 也不需要这里配置。这里只提供与桌面相同的能力：给应用单独指定一个代理地址 +
 * 连通性测试，保存后重启生效。
 */
export function ProxySettingsSection() {
    const { t } = useTranslation('mobile');
    const { status, error, enabled, server, saving, testing, testResult } =
        useMobileProxyStore();
    const [enabledInput, setEnabledInput] = useState(enabled);
    const [serverInput, setServerInput] = useState(server);
    const [notice, setNotice] = useState<{
        tone: 'muted' | 'success' | 'error';
        text: string;
        detail?: string;
    } | null>(null);

    useEffect(() => {
        void loadMobileProxySettings();
    }, []);

    useEffect(() => {
        setEnabledInput(enabled);
        setServerInput(server);
    }, [enabled, server]);

    const save = () => {
        void saveMobileProxySettings({
            enabled: enabledInput,
            server: serverInput
        })
            .then(() => {
                setNotice({ tone: 'success', text: t('settings.proxy_saved') });
            })
            .catch((saveError: unknown) => {
                setNotice({
                    tone: 'error',
                    text: t('settings.save_failed'),
                    detail: errorMessage(saveError)
                });
            });
    };

    const test = () => {
        void testMobileProxy(serverInput).catch((testError: unknown) => {
            setNotice({
                tone: 'error',
                text: t('settings.proxy_test_error'),
                detail: errorMessage(testError)
            });
        });
    };

    return (
        <SettingsSection
            title={t('settings.section_network')}
            footer={t('settings.proxy_restart_note')}
        >
            <SettingsSwitchRow
                label={t('settings.proxy_enabled')}
                description={t('settings.proxy_desc')}
                checked={enabledInput}
                disabled={status === 'loading' || saving}
                onCheckedChange={setEnabledInput}
            />
            <div className="border-border flex flex-col gap-2 border-b px-4 py-3">
                <MobileTextField
                    label={t('settings.proxy_address')}
                    value={serverInput}
                    onChange={setServerInput}
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder={t('settings.proxy_address_placeholder')}
                />
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="button"
                        className="h-11 rounded-xl"
                        disabled={status === 'loading' || saving || testing}
                        onClick={save}
                    >
                        {t('settings.save')}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        className="h-11 rounded-xl"
                        disabled={status === 'loading' || saving || testing}
                        onClick={test}
                    >
                        {t(
                            testing
                                ? 'settings.proxy_testing'
                                : 'settings.proxy_test'
                        )}
                    </Button>
                </div>
            </div>
            <div className="flex flex-col gap-1 px-4 py-3">
                {status === 'loading' ? (
                    <SettingsStatus busy>
                        {t('settings.loading')}
                    </SettingsStatus>
                ) : null}
                {status === 'error' ? (
                    <SettingsFailure
                        message={t('settings.load_failed')}
                        detail={error}
                    />
                ) : null}
                {testResult ? (
                    <SettingsStatus tone={testResult.ok ? 'success' : 'error'}>
                        {t(
                            testResult.ok
                                ? 'settings.proxy_test_ok'
                                : 'settings.proxy_test_failed',
                            { status: testResult.status }
                        )}
                    </SettingsStatus>
                ) : null}
                {notice ? (
                    notice.tone === 'error' ? (
                        <SettingsFailure
                            message={notice.text}
                            detail={notice.detail}
                        />
                    ) : (
                        <SettingsStatus tone={notice.tone}>
                            {notice.text}
                        </SettingsStatus>
                    )
                ) : null}
            </div>
        </SettingsSection>
    );
}
