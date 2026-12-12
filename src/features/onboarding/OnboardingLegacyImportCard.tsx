// 「从旧版导入数据」步骤里的交互卡: 检测到的旧数据来源 + 导入 / 以后再说 +
// 旧版是否还在运行的状态条 (在运行就先把人拦下, 别让向导去走强制迁移)。

import {
    AlertTriangleIcon,
    CheckIcon,
    HardDriveDownloadIcon,
    RefreshCwIcon
} from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';

import { ONBOARDING_NS } from './onboardingI18n';
import type { LegacyVrcxImport } from './useLegacyVrcxImport';

/** 状态条: 没在运行 = 提示可以直接导入; 在运行 = 琥珀色警告 + 「重新检测」。 */
function LegacyProcessState({ legacy }: { legacy: LegacyVrcxImport }) {
    const { t } = useTranslation(ONBOARDING_NS);
    const { legacyRunning, refreshLegacyRunning } = legacy;

    return (
        <div
            className={cn(
                'flex items-start gap-2.5 rounded-lg p-3 text-xs',
                legacyRunning
                    ? 'border border-amber-500/30 bg-amber-500/5'
                    : 'bg-muted/35'
            )}
        >
            {legacyRunning ? (
                <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-amber-500" />
            ) : (
                <CheckIcon className="text-primary mt-0.5 size-4 shrink-0" />
            )}
            <span className="text-muted-foreground min-w-0 flex-1 leading-5">
                {t(
                    legacyRunning
                        ? 'legacy_import.running_banner'
                        : 'legacy_import.ready_banner'
                )}
            </span>
            {legacyRunning ? (
                <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                        void refreshLegacyRunning();
                    }}
                >
                    <RefreshCwIcon
                        className="size-3"
                        data-icon="inline-start"
                    />
                    {t('legacy_import.recheck_button')}
                </Button>
            ) : null}
        </div>
    );
}

export function OnboardingLegacyImportCard({
    legacy,
    onLater
}: {
    legacy: LegacyVrcxImport;
    onLater: () => void;
}) {
    const { t } = useTranslation(ONBOARDING_NS);
    const { status, busy, refreshLegacyRunning, startImport } = legacy;
    const sourcePath =
        status?.dbPath || status?.configPath || '%APPDATA%\\VRCX';

    // 走到这一步才查旧版进程: 进卡片查一次; 窗口回到前台再查一次 (用户很可能刚把
    // 旧版关掉), 免得让人对着一条过期的警告干等。
    useEffect(() => {
        void refreshLegacyRunning();
        const onFocus = () => {
            void refreshLegacyRunning();
        };
        window.addEventListener('focus', onFocus);
        return () => {
            window.removeEventListener('focus', onFocus);
        };
    }, [refreshLegacyRunning]);

    return (
        <div className="border-border/70 bg-muted/35 rounded-xl border p-5">
            <div className="flex items-start gap-4">
                <div className="bg-primary/10 text-primary flex size-11 shrink-0 items-center justify-center rounded-xl">
                    <HardDriveDownloadIcon className="size-5" />
                </div>
                <div className="min-w-0">
                    <h3 className="font-semibold">
                        {t('legacy_import.source_title')}
                    </h3>
                    <p className="text-muted-foreground mt-1 text-sm leading-6 break-all">
                        {t('legacy_import.source_description', {
                            path: sourcePath
                        })}
                    </p>
                </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                        void startImport();
                    }}
                >
                    <HardDriveDownloadIcon
                        className="size-4"
                        data-icon="inline-start"
                    />
                    {t(
                        busy
                            ? 'legacy_import.importing_button'
                            : 'legacy_import.import_button'
                    )}
                </Button>
                <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={onLater}
                >
                    {t('legacy_import.later_button')}
                </Button>
            </div>
            <div className="mt-4">
                <LegacyProcessState legacy={legacy} />
            </div>
        </div>
    );
}
