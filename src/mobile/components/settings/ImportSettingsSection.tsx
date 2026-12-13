import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { formatBytes } from '@/shared/utils/formatBytes';
import { useSessionStore } from '@/state/sessionStore';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    commands,
    type MobileImportAccount,
    type MobileImportAccountConflict,
    type MobileImportApplyResult,
    type MobileImportInspection
} from '../../bindings';
import { logoutMobile } from '../../runtime/mobileAuthController';
import {
    SettingsFailure,
    SettingsRow,
    SettingsSection,
    SettingsStatus,
    SettingsValueRow
} from './SettingsPrimitives';

type Notice = {
    tone: 'muted' | 'success' | 'error';
    text: string;
    detail?: string | null;
};

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error ?? '');
}

function NoticeLine({ notice }: { notice: Notice }) {
    return notice.tone === 'error' ? (
        <SettingsFailure message={notice.text} detail={notice.detail} />
    ) : (
        <SettingsStatus tone={notice.tone}>{notice.text}</SettingsStatus>
    );
}

/** 后端给的原始提示串（英文），按列表原样展示。 */
function NoteList({ title, notes }: { title: string; notes: string[] }) {
    if (notes.length === 0) {
        return null;
    }
    return (
        <div className="flex flex-col gap-1">
            <span className="text-muted-foreground px-1 text-xs font-medium">
                {title}
            </span>
            <ul className="flex flex-col gap-1">
                {notes.map((note, index) => (
                    <li
                        key={`${index}:${note}`}
                        className="text-muted-foreground bg-muted/50 rounded-lg px-2.5 py-2 text-xs leading-relaxed break-words select-text"
                    >
                        {note}
                    </li>
                ))}
            </ul>
        </div>
    );
}

function AccountList({
    title,
    accounts
}: {
    title: string;
    accounts: MobileImportAccount[];
}) {
    if (accounts.length === 0) {
        return null;
    }
    return (
        <div className="flex flex-col gap-1">
            <span className="text-muted-foreground px-1 text-xs font-medium">
                {title}
            </span>
            <ul className="flex flex-col gap-1">
                {accounts.map((account) => (
                    <li
                        key={account.userId}
                        className="text-muted-foreground bg-muted/50 rounded-lg px-2.5 py-2 text-xs leading-relaxed break-words"
                    >
                        {account.displayName || account.userId}（
                        {account.userId}）
                    </li>
                ))}
            </ul>
        </div>
    );
}

/**
 * 导入桌面数据区块：选文件 → 只读检查 → 退出登录 → 整库替换 → 提示重启。
 *
 * 三条口径：
 * - 被拒绝的库（`rejectedReason`）把原因直接摆出来并禁用「导入」，`newerThanApp` 另起一行说明；
 * - 导入前必须已登出（应用在 setup 里就持有数据库），已登录时只给「退出登录」；
 * - 账号冲突时后端不动任何文件，界面列出冲突并要求显式点「覆盖导入」才带 `true` 再调一次；
 *   落盘成功后明确要求「从最近任务划掉应用后重新打开」。
 */
export function ImportSettingsSection() {
    const { t } = useTranslation('mobile');
    const isLoggedIn = useSessionStore((state) => state.isLoggedIn);
    const [inspection, setInspection] = useState<MobileImportInspection | null>(
        null
    );
    const [inspecting, setInspecting] = useState(false);
    const [inspectNotice, setInspectNotice] = useState<Notice | null>(null);
    const [applying, setApplying] = useState(false);
    const [conflicts, setConflicts] = useState<
        MobileImportAccountConflict[] | null
    >(null);
    const [result, setResult] = useState<MobileImportApplyResult | null>(null);
    const [applyFailure, setApplyFailure] = useState<string | null>(null);
    const [loggingOut, setLoggingOut] = useState(false);
    const [logoutFailed, setLogoutFailed] = useState(false);

    const importable =
        inspection !== null &&
        inspection.rejectedReason === null &&
        !inspection.newerThanApp &&
        inspection.integrityOk;
    const canApply =
        importable &&
        !isLoggedIn &&
        result === null &&
        !applying &&
        !inspecting;

    const runInspect = () => {
        if (inspecting || applying || result !== null) {
            return;
        }
        setInspecting(true);
        setInspection(null);
        setConflicts(null);
        setApplyFailure(null);
        setInspectNotice(null);
        void commands
            .appMobileImportInspect()
            .then((value) => {
                if (!value) {
                    // 用户关掉了文件选择器：什么都不做，只说一句「已取消」。
                    setInspectNotice({
                        tone: 'muted',
                        text: t('mobileimport.inspect_cancelled')
                    });
                    return;
                }
                setInspection(value);
            })
            .catch((error: unknown) =>
                setInspectNotice({
                    tone: 'error',
                    text: t('mobileimport.inspect_failed'),
                    detail: errorMessage(error)
                })
            )
            .finally(() => setInspecting(false));
    };

    const runApply = (overwrite: boolean) => {
        if (!canApply || !inspection) {
            return;
        }
        setApplying(true);
        setApplyFailure(null);
        void commands
            .appMobileImportApply(inspection.stagedSha256, overwrite)
            .then((value) => {
                if (value.ok) {
                    setConflicts(null);
                    setResult(value);
                    return;
                }
                if (value.conflicts.length > 0) {
                    // 后端没有动任何文件：列出冲突，等用户显式确认。
                    setConflicts(value.conflicts);
                    return;
                }
                // 既没落盘也没有冲突：按失败处理，不谎报成功。
                setApplyFailure(value.notes.join('\n'));
            })
            .catch((error: unknown) => setApplyFailure(errorMessage(error)))
            .finally(() => setApplying(false));
    };

    const runLogout = () => {
        if (loggingOut || applying) {
            return;
        }
        setLoggingOut(true);
        setLogoutFailed(false);
        void logoutMobile()
            .catch(() => setLogoutFailed(true))
            .finally(() => setLoggingOut(false));
    };

    return (
        <SettingsSection
            title={t('mobileimport.title')}
            footer={t('mobileimport.footer')}
        >
            <SettingsRow
                label={t('mobileimport.inspect_title')}
                description={t('mobileimport.inspect_desc')}
            >
                <Button
                    type="button"
                    variant="outline"
                    className="h-11 self-start rounded-xl"
                    disabled={inspecting || applying || result !== null}
                    onClick={runInspect}
                >
                    {inspecting ? <Spinner className="size-4" /> : null}
                    {t('mobileimport.inspect_action')}
                </Button>
                {inspecting ? (
                    <SettingsStatus busy>
                        {t('mobileimport.inspecting')}
                    </SettingsStatus>
                ) : null}
                {inspectNotice ? <NoticeLine notice={inspectNotice} /> : null}
            </SettingsRow>

            {inspection ? (
                <>
                    <SettingsValueRow
                        label={t('mobileimport.file_name')}
                        value={inspection.fileName}
                    />
                    <SettingsValueRow
                        label={t('mobileimport.file_size')}
                        value={formatBytes(inspection.sizeBytes)}
                    />
                    <SettingsValueRow
                        label={t('mobileimport.schema_version')}
                        value={
                            inspection.schemaVersion === null
                                ? t('mobileimport.unknown')
                                : String(inspection.schemaVersion)
                        }
                    />
                    <SettingsValueRow
                        label={t('mobileimport.app_version')}
                        value={
                            inspection.appVersion ?? t('mobileimport.unknown')
                        }
                    />
                    <SettingsValueRow
                        label={t('mobileimport.table_count')}
                        value={String(inspection.tableCount)}
                    />
                    <SettingsValueRow
                        label={t('mobileimport.integrity')}
                        value={t(
                            inspection.integrityOk
                                ? 'mobileimport.integrity_ok'
                                : 'mobileimport.integrity_failed'
                        )}
                    />
                    <div className="border-border flex flex-col gap-2 border-b px-4 py-3 last:border-b-0">
                        {inspection.rejectedReason !== null ? (
                            <div className="flex flex-col gap-1">
                                <SettingsStatus tone="error">
                                    {t('mobileimport.rejected')}
                                </SettingsStatus>
                                {/* 拒绝原因直接可见（不是折叠在「查看详情」后面）。 */}
                                <p className="text-muted-foreground bg-muted/50 rounded-lg px-2.5 py-2 text-xs leading-relaxed break-words select-text">
                                    {inspection.rejectedReason}
                                </p>
                                {inspection.newerThanApp ? (
                                    <SettingsStatus tone="error">
                                        {t('mobileimport.newer_than_app')}
                                    </SettingsStatus>
                                ) : null}
                            </div>
                        ) : null}
                        {inspection.encryptedFieldsPresent ? (
                            <SettingsStatus>
                                {t('mobileimport.encrypted_fields')}
                            </SettingsStatus>
                        ) : null}
                        <AccountList
                            title={t('mobileimport.accounts_title', {
                                count: inspection.accounts.length
                            })}
                            accounts={inspection.accounts}
                        />
                        <NoteList
                            title={t('mobileimport.notes_title')}
                            notes={inspection.notes}
                        />
                    </div>
                </>
            ) : null}

            <SettingsRow
                label={t('mobileimport.apply_title')}
                description={t('mobileimport.apply_desc')}
            >
                {isLoggedIn ? (
                    <div className="flex flex-col gap-2">
                        <SettingsStatus>
                            {t('mobileimport.logout_required')}
                        </SettingsStatus>
                        <Button
                            type="button"
                            variant="outline"
                            className="h-11 self-start rounded-xl"
                            disabled={loggingOut || applying}
                            onClick={runLogout}
                        >
                            {loggingOut ? <Spinner className="size-4" /> : null}
                            {t(
                                loggingOut
                                    ? 'mobileimport.logging_out'
                                    : 'mobileimport.logout_action'
                            )}
                        </Button>
                        {logoutFailed ? (
                            <SettingsFailure
                                message={t('mobileimport.logout_failed')}
                            />
                        ) : null}
                    </div>
                ) : null}
                {conflicts === null ? (
                    <Button
                        type="button"
                        className="h-11 self-start rounded-xl"
                        disabled={!canApply}
                        onClick={() => runApply(false)}
                    >
                        {applying ? <Spinner className="size-4" /> : null}
                        {t(
                            applying
                                ? 'mobileimport.applying'
                                : 'mobileimport.apply_action'
                        )}
                    </Button>
                ) : null}
                {conflicts ? (
                    <div className="flex flex-col gap-2">
                        <SettingsStatus tone="error">
                            {t('mobileimport.conflicts_title', {
                                count: conflicts.length
                            })}
                        </SettingsStatus>
                        <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                            {t('mobileimport.conflicts_desc')}
                        </p>
                        <ul className="flex flex-col gap-1">
                            {conflicts.map((conflict) => (
                                <li
                                    key={conflict.userId}
                                    className="text-muted-foreground bg-muted/50 rounded-lg px-2.5 py-2 text-xs leading-relaxed break-words"
                                >
                                    {t('mobileimport.conflict_row', {
                                        name:
                                            conflict.displayName ||
                                            conflict.userId,
                                        userId: conflict.userId,
                                        local: conflict.localFriendCount,
                                        imported: conflict.importedFriendCount
                                    })}
                                </li>
                            ))}
                        </ul>
                        <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                            {t('mobileimport.conflicts_nothing_changed')}
                        </p>
                        <div className="flex flex-wrap gap-2">
                            <Button
                                type="button"
                                variant="destructive"
                                className="h-11 rounded-xl"
                                disabled={!canApply}
                                onClick={() => runApply(true)}
                            >
                                {applying ? (
                                    <Spinner className="size-4" />
                                ) : null}
                                {t('mobileimport.overwrite_action')}
                            </Button>
                            <Button
                                type="button"
                                variant="outline"
                                className="h-11 rounded-xl"
                                disabled={applying}
                                onClick={() => setConflicts(null)}
                            >
                                {t('mobileimport.conflicts_cancel')}
                            </Button>
                        </div>
                    </div>
                ) : null}
                {result ? (
                    <div className="flex flex-col gap-2">
                        <SettingsStatus tone="success">
                            {t('mobileimport.success_title')}
                        </SettingsStatus>
                        {result.requiresRestart ? (
                            <p className="border-border bg-muted/60 rounded-lg border px-3 py-2 text-sm leading-relaxed font-medium">
                                {t('mobileimport.restart_required')}
                            </p>
                        ) : null}
                        <AccountList
                            title={t('mobileimport.imported_accounts', {
                                count: result.importedAccounts.length
                            })}
                            accounts={result.importedAccounts}
                        />
                        {result.backupPath ? (
                            <p className="text-muted-foreground px-1 text-xs leading-relaxed break-all">
                                {t('mobileimport.backup_path', {
                                    path: result.backupPath
                                })}
                            </p>
                        ) : (
                            <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                                {t('mobileimport.backup_none')}
                            </p>
                        )}
                        <NoteList
                            title={t('mobileimport.notes_title')}
                            notes={result.notes}
                        />
                    </div>
                ) : null}
                {applyFailure !== null ? (
                    <SettingsFailure
                        message={t('mobileimport.apply_failed')}
                        detail={applyFailure}
                    />
                ) : null}
            </SettingsRow>
        </SettingsSection>
    );
}
