import { useCallback, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import type { MobileCloudConfirmRequest } from '../../runtime/mobileCloudLookupController';
import { CloudLookupConfirmSheet } from './CloudLookupConfirmSheet';

type PendingConfirm = {
    request: MobileCloudConfirmRequest;
    resolve: (ok: boolean) => void;
};

/**
 * 整页只有一块二次确认面板。
 *
 * `request` 给控制器用（返回 Promise，用户点「确定」才 resolve(true)），`sheet`
 * 由页面渲染。同一时刻只保留最后一条请求：前一条按「取消」收尾
 * （桌面「上一个确认框已被替换」的口径在手机端不会发生，因为只有一块面板）。
 */
export function useCloudLookupConfirm(): {
    request: (request: MobileCloudConfirmRequest) => Promise<boolean>;
    sheet: ReactElement | null;
} {
    const { t } = useTranslation('mobile');
    const [pending, setPending] = useState<PendingConfirm | null>(null);

    const request = useCallback((next: MobileCloudConfirmRequest) => {
        return new Promise<boolean>((resolve) => {
            setPending((current) => {
                current?.resolve(false);
                return { request: next, resolve };
            });
        });
    }, []);

    const settle = useCallback((ok: boolean) => {
        setPending((current) => {
            current?.resolve(ok);
            return null;
        });
    }, []);

    const sheet = pending ? (
        <CloudLookupConfirmSheet
            open
            title={t(pending.request.titleKey)}
            description={t(
                pending.request.descriptionKey,
                pending.request.descriptionParams
            )}
            confirmLabel={t(pending.request.confirmKey)}
            destructive={pending.request.destructive}
            onCancel={() => settle(false)}
            onConfirm={() => settle(true)}
        />
    ) : null;

    return { request, sheet };
}
