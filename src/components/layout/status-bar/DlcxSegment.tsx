// 底栏「云数据库连接」指示 (移植自旧版 StatusBar.vue 的 dlcx 段):
// 圆点 + 状态文案, 点击跳设置页 DLCX tab, tooltip 第二行显示当前 API 根地址。

import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { useDLCXSettingsStore } from '@/state/dlcxSettingsStore';

import {
    dlcxStatusDotClassName,
    dlcxStatusLabelKey,
    getDLCXStatus,
    type DlcxIndicatorStatus
} from './dlcxStatus';
import { useDlcxWatchConnectionState } from './dlcxWatchStoreBridge';
import { StatusSegment } from './StatusBarParts';

function DlcxStatusSegment({
    status,
    apiBase
}: {
    status: DlcxIndicatorStatus;
    apiBase: string;
}) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const label = t(dlcxStatusLabelKey(status));

    return (
        <StatusSegment
            testId="dlcx-status"
            active={status === 'live'}
            dotClassName={dlcxStatusDotClassName(status)}
            label={label}
            className="cursor-pointer"
            onClick={() => navigate('/settings?tab=dlcx')}
            tooltip={
                <div className="flex flex-col gap-1 text-xs">
                    <span>{label}</span>
                    <span className="text-muted-foreground">
                        {t('status_bar.dlcx_api', { apiBase })}
                    </span>
                </div>
            }
        />
    );
}

export function DlcxSegment() {
    const licenseKey = useDLCXSettingsStore((state) => state.licenseKey);
    const licenseStatus = useDLCXSettingsStore((state) => state.licenseStatus);
    const apiBase = useDLCXSettingsStore((state) => state.apiBase);
    const ensureLoaded = useDLCXSettingsStore((state) => state.ensureLoaded);
    const connectionState = useDlcxWatchConnectionState();

    useEffect(() => {
        // 底栏常驻, 可能先于设置页/云端查询页加载配置, 这里主动拉一次。
        void ensureLoaded().catch((error: unknown) => {
            console.warn(
                '[dlcx] failed to load settings for status bar:',
                error
            );
        });
    }, [ensureLoaded]);

    const status = getDLCXStatus({
        licenseKey,
        licenseStatus,
        connState: connectionState
    });

    if (!status) {
        return null;
    }

    return <DlcxStatusSegment status={status} apiBase={apiBase} />;
}
