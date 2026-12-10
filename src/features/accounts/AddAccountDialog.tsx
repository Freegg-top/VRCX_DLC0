import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { REGEXP_ONLY_DIGITS } from 'input-otp';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import { AccountSigil } from '@/components/accounts/AccountSigil';
import { useAccounts } from '@/components/accounts/useAccounts';
import {
    DeviceLoginQrCode,
    DeviceLoginWaitingStatus
} from '@/components/device-login/DeviceLoginQr';
import { LoginServerStatusAlert } from '@/features/auth/components/LoginServerStatusAlert';
import { cn } from '@/lib/utils';
import { openExternalLink } from '@/services/entityMediaService';
import { links } from '@/shared/constants/link';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';
import { Checkbox } from '@/ui/shadcn/checkbox';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';
import {
    Field,
    FieldDescription,
    FieldError,
    FieldGroup,
    FieldLabel
} from '@/ui/shadcn/field';
import { Input } from '@/ui/shadcn/input';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/ui/shadcn/input-otp';
import { Spinner } from '@/ui/shadcn/spinner';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@/ui/shadcn/tabs';

import {
    useAddAccountController,
    type AddAccountFinalChoice
} from './useAddAccountController';

const OTP_CODE_LENGTH = 6;

function renderOtpSlots(count: number) {
    return Array.from({ length: count }, (_, index) => (
        <InputOTPSlot key={index} index={index} />
    ));
}

/**
 * 「添加账号」shell 级模态对话框（设计稿 §7）。
 *
 * 不跳 /login 路由：挂在 GlobalHosts 上，侧栏账号区 [+] 与设置页账号卡共用入口。
 * 当前账号全程保持登录，失败只走行内错误，对话框不关闭。
 */
export function AddAccountDialog() {
    const { t } = useTranslation();
    const {
        open,
        tab,
        busy,
        submitting,
        error,
        form,
        challenge,
        prefill,
        qr,
        finalStep,
        selectTab,
        requestClose
    } = useAddAccountController();
    const { accounts, identitiesById } = useAccounts();
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const vrcStatus = useRuntimeStore((state) => state.vrcStatus);

    // 第 N 个账号：N = 注册表里已有账号数 + 1。
    const nextIndex = accounts.length + 1;
    const currentAccount =
        accounts.find((account) => account.session === 'active') ??
        accounts.find((account) => account.userId === currentUserId) ??
        null;
    const currentName = currentAccount
        ? currentAccount.displayName ||
          currentAccount.username ||
          currentAccount.userId
        : '';
    const currentIdentity = currentAccount
        ? (identitiesById[currentAccount.userId] ?? null)
        : null;
    const challengeKind = challenge.pending?.kind ?? null;

    return (
        <Dialog
            open={open}
            onOpenChange={(nextOpen) => {
                if (!nextOpen) {
                    void requestClose();
                }
            }}
        >
            <DialogContent className="sm:max-w-lg" data-account-add-dialog="">
                <DialogHeader>
                    <DialogTitle>
                        {finalStep.pending
                            ? t('accounts.add.final_step.title')
                            : t('accounts.add.title')}
                    </DialogTitle>
                    {finalStep.pending ? null : (
                        <DialogDescription
                            className="flex flex-wrap items-center gap-x-1.5 gap-y-1"
                            data-account-add-intro=""
                        >
                            {prefill ? (
                                // 预填场景（重新登录）：说明这是凭据刷新，
                                // 当前会话不受影响 —— 取代常规的「第 N 个账号」引导。
                                <span data-account-add-intro-refresh="">
                                    {t('accounts.add.intro_refresh', {
                                        name:
                                            prefill.displayName ||
                                            prefill.username
                                    })}
                                </span>
                            ) : (
                                <>
                                    <span>
                                        {t('accounts.add.intro', {
                                            index: nextIndex
                                        })}
                                    </span>
                                    {currentAccount ? (
                                        <span className="inline-flex flex-wrap items-center gap-x-1.5">
                                            <span>
                                                {t(
                                                    'accounts.add.current_prefix'
                                                )}
                                            </span>
                                            {currentIdentity ? (
                                                <AccountSigil
                                                    identity={currentIdentity}
                                                    size={14}
                                                    label={currentName}
                                                />
                                            ) : null}
                                            <span className="text-foreground font-medium">
                                                {currentName}
                                            </span>
                                            <span>
                                                {t(
                                                    'accounts.add.current_suffix'
                                                )}
                                            </span>
                                        </span>
                                    ) : null}
                                </>
                            )}
                        </DialogDescription>
                    )}
                </DialogHeader>

                {finalStep.pending ? (
                    <FinalStepView
                        choice={finalStep.choice}
                        submitting={submitting}
                        onChoiceChange={finalStep.setChoice}
                        onConfirm={() => {
                            void finalStep.confirm();
                        }}
                    />
                ) : (
                    <>
                        <LoginServerStatusAlert
                            indicator={vrcStatus.indicator}
                            status={vrcStatus.status}
                            summary={vrcStatus.summary}
                            onOpenStatusPage={() => {
                                void openExternalLink(links.vrchatStatus);
                            }}
                        />

                        <Tabs
                            value={tab}
                            className="gap-3"
                            onValueChange={(value) => {
                                if (value === 'password' || value === 'qr') {
                                    selectTab(value);
                                }
                            }}
                        >
                            <TabsList className="w-full">
                                <TabsTab value="password" disabled={busy}>
                                    {t('accounts.add.tab_password')}
                                </TabsTab>
                                <TabsTab value="qr" disabled={busy}>
                                    {t('accounts.add.tab_qr')}
                                </TabsTab>
                            </TabsList>

                            <TabsPanel value="password">
                                {challengeKind ? (
                                    <TwoFactorView
                                        kind={challengeKind}
                                        code={challenge.code}
                                        error={error}
                                        submitting={submitting}
                                        onCodeChange={challenge.setCode}
                                        onVerify={challenge.verify}
                                        onBack={challenge.back}
                                    />
                                ) : (
                                    <form
                                        className="flex flex-col gap-4"
                                        onSubmit={(event) => {
                                            void form.submit(event);
                                        }}
                                    >
                                        <FieldGroup className="gap-3">
                                            <Field
                                                data-invalid={Boolean(
                                                    form.fieldErrors.username
                                                )}
                                            >
                                                <FieldLabel htmlFor="account-add-username">
                                                    {t(
                                                        'accounts.add.field.username'
                                                    )}
                                                </FieldLabel>
                                                <Input
                                                    id="account-add-username"
                                                    aria-invalid={
                                                        Boolean(
                                                            form.fieldErrors
                                                                .username
                                                        ) || undefined
                                                    }
                                                    autoComplete="username"
                                                    disabled={
                                                        busy || prefill !== null
                                                    }
                                                    value={form.username}
                                                    onChange={(event) =>
                                                        form.setUsername(
                                                            event.target.value
                                                        )
                                                    }
                                                    data-account-add-username-locked={
                                                        prefill !== null
                                                            ? ''
                                                            : undefined
                                                    }
                                                />
                                                <FieldError>
                                                    {form.fieldErrors.username}
                                                </FieldError>
                                                {form.existingAccount ? (
                                                    <FieldDescription data-account-add-existing-hint="">
                                                        {t(
                                                            'accounts.add.hint.already_in_list'
                                                        )}
                                                    </FieldDescription>
                                                ) : null}
                                            </Field>
                                            <Field
                                                data-invalid={Boolean(
                                                    form.fieldErrors.password
                                                )}
                                            >
                                                <FieldLabel htmlFor="account-add-password">
                                                    {t(
                                                        'accounts.add.field.password'
                                                    )}
                                                </FieldLabel>
                                                <Input
                                                    id="account-add-password"
                                                    aria-invalid={
                                                        Boolean(
                                                            form.fieldErrors
                                                                .password
                                                        ) || undefined
                                                    }
                                                    type="password"
                                                    autoComplete="current-password"
                                                    disabled={busy}
                                                    value={form.password}
                                                    onChange={(event) =>
                                                        form.setPassword(
                                                            event.target.value
                                                        )
                                                    }
                                                />
                                                <FieldError>
                                                    {form.fieldErrors.password}
                                                </FieldError>
                                            </Field>
                                        </FieldGroup>

                                        <Field orientation="horizontal">
                                            <Checkbox
                                                id="account-add-save-credentials"
                                                checked={form.saveCredentials}
                                                disabled={busy}
                                                onCheckedChange={(checked) =>
                                                    form.setSaveCredentials(
                                                        checked === true
                                                    )
                                                }
                                            />
                                            <FieldLabel htmlFor="account-add-save-credentials">
                                                {t(
                                                    'accounts.add.field.save_credentials'
                                                )}
                                            </FieldLabel>
                                        </Field>

                                        {error ? (
                                            <FieldError data-account-add-error="">
                                                {error}
                                            </FieldError>
                                        ) : null}

                                        <Button
                                            type="submit"
                                            size="lg"
                                            className="w-full"
                                            disabled={busy}
                                        >
                                            {submitting ? (
                                                <>
                                                    <Spinner data-icon="inline-start" />
                                                    {t(
                                                        'accounts.add.signing_in'
                                                    )}
                                                </>
                                            ) : (
                                                t('accounts.add.login')
                                            )}
                                        </Button>
                                    </form>
                                )}
                            </TabsPanel>

                            <TabsPanel value="qr">
                                {challengeKind ? (
                                    <TwoFactorView
                                        kind={challengeKind}
                                        code={challenge.code}
                                        error={error}
                                        submitting={submitting}
                                        onCodeChange={challenge.setCode}
                                        onVerify={challenge.verify}
                                        onBack={challenge.back}
                                    />
                                ) : (
                                    <div
                                        className="flex flex-col items-center gap-3"
                                        data-account-add-qr=""
                                    >
                                        {qr.pending ? (
                                            <>
                                                <DeviceLoginQrCode
                                                    value={
                                                        qr.pending
                                                            .verificationUrl
                                                    }
                                                    className="self-center"
                                                />
                                                <span className="text-muted-foreground text-xs">
                                                    {t('accounts.add.qr.hint')}
                                                </span>
                                                <DeviceLoginWaitingStatus
                                                    expiresAt={
                                                        qr.pending.expiresAt
                                                    }
                                                    className="w-full"
                                                />
                                            </>
                                        ) : submitting ? (
                                            <div className="flex justify-center py-10">
                                                <Spinner className="text-muted-foreground" />
                                            </div>
                                        ) : (
                                            <Button
                                                type="button"
                                                variant="outline"
                                                className="w-full"
                                                onClick={() => {
                                                    void qr.retry();
                                                }}
                                            >
                                                {error
                                                    ? t('accounts.add.qr.retry')
                                                    : t(
                                                          'accounts.add.qr.start'
                                                      )}
                                            </Button>
                                        )}
                                        {error ? (
                                            <FieldError
                                                className="w-full"
                                                data-account-add-error=""
                                            >
                                                {error}
                                            </FieldError>
                                        ) : null}
                                    </div>
                                )}
                            </TabsPanel>
                        </Tabs>
                    </>
                )}

                {finalStep.pending ? null : (
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                                void requestClose();
                            }}
                        >
                            {t('common.actions.cancel')}
                        </Button>
                    </DialogFooter>
                )}
            </DialogContent>
        </Dialog>
    );
}

type FinalStepViewProps = {
    choice: AddAccountFinalChoice;
    submitting: boolean;
    onChoiceChange: (choice: AddAccountFinalChoice) => void;
    onConfirm: () => void;
};

/** 终步的两个单选卡片：在线（默认）/ 离线。 */
const FINAL_STEP_OPTIONS: ReadonlyArray<
    readonly [AddAccountFinalChoice, string, string]
> = [
    [
        'online',
        'accounts.add.final_step.online_label',
        'accounts.add.final_step.online_hint'
    ],
    [
        'offline',
        'accounts.add.final_step.offline_label',
        'accounts.add.final_step.offline_hint'
    ]
];

/**
 * 终步原地切换：账号已添加，选「在线 / 离线」。
 *
 * 与 TwoFactorView 同款原地切换（不弹新窗口）：登录成功后的账号已经在 Rust 侧
 * 落库，这里只决定它的实时通道是否立刻打开，确认后走原收尾链（关窗 + 重载）。
 */
function FinalStepView({
    choice,
    submitting,
    onChoiceChange,
    onConfirm
}: FinalStepViewProps) {
    const { t } = useTranslation();
    const id = useId();

    return (
        <div className="flex flex-col gap-4" data-account-add-final-step="">
            <RadioGroup
                value={choice}
                onValueChange={(value) => {
                    onChoiceChange(value as AddAccountFinalChoice);
                }}
                aria-label={t('accounts.add.final_step.title')}
                className="grid gap-2"
            >
                {FINAL_STEP_OPTIONS.map(([value, labelKey, hintKey]) => (
                    <label
                        key={value}
                        htmlFor={`${id}-${value}`}
                        className={cn(
                            'flex cursor-pointer items-start gap-3 rounded-md border p-3 hover:bg-(--state-hover-surface)',
                            choice === value && 'border-primary bg-primary/5'
                        )}
                        data-account-add-final-choice={value}
                    >
                        <Radio.Root
                            id={`${id}-${value}`}
                            value={value}
                            aria-labelledby={`${id}-${value}-label`}
                            aria-describedby={`${id}-${value}-hint`}
                            className="border-input data-checked:border-primary data-checked:bg-primary focus-visible:ring-ring mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border focus-visible:ring-2 focus-visible:ring-offset-2"
                        >
                            <Radio.Indicator className="bg-primary-foreground size-1.5 rounded-full" />
                        </Radio.Root>
                        <span className="min-w-0 space-y-1">
                            <span
                                id={`${id}-${value}-label`}
                                className="block font-medium"
                            >
                                {t(labelKey)}
                            </span>
                            <span
                                id={`${id}-${value}-hint`}
                                className="text-muted-foreground block text-xs leading-relaxed text-pretty"
                            >
                                {t(hintKey)}
                            </span>
                        </span>
                    </label>
                ))}
            </RadioGroup>
            <Button
                type="button"
                size="lg"
                className="w-full"
                disabled={submitting}
                data-account-add-final-confirm=""
                onClick={onConfirm}
            >
                {submitting ? (
                    <>
                        <Spinner data-icon="inline-start" />
                        {t('accounts.add.final_step.confirm')}
                    </>
                ) : (
                    t('accounts.add.final_step.confirm')
                )}
            </Button>
        </div>
    );
}

type TwoFactorViewProps = {
    kind: 'totp' | 'emailOtp';
    code: string;
    error: string;
    submitting: boolean;
    onCodeChange: (value: string) => void;
    onVerify: (value?: string) => void;
    onBack: () => void;
};

/** 2FA 原地切换：与表单同位，不弹新窗口。 */
function TwoFactorView({
    kind,
    code,
    error,
    submitting,
    onCodeChange,
    onVerify,
    onBack
}: TwoFactorViewProps) {
    const { t } = useTranslation();

    return (
        <div className="flex flex-col gap-4" data-account-add-challenge={kind}>
            <div className="flex flex-col gap-1">
                <span className="text-sm font-medium">
                    {t('accounts.add.two_factor.title')}
                </span>
                <span className="text-muted-foreground text-xs">
                    {t(`accounts.add.two_factor.${kind}`)}
                </span>
            </div>
            <div className="flex justify-center">
                <InputOTP
                    value={code}
                    maxLength={OTP_CODE_LENGTH}
                    inputMode="numeric"
                    pattern={REGEXP_ONLY_DIGITS}
                    autoFocus
                    disabled={submitting}
                    onChange={onCodeChange}
                    onComplete={(value) => onVerify(value)}
                >
                    <InputOTPGroup>
                        {renderOtpSlots(OTP_CODE_LENGTH)}
                    </InputOTPGroup>
                </InputOTP>
            </div>
            {error ? (
                <FieldError data-account-add-error="">{error}</FieldError>
            ) : null}
            <div className="flex gap-2">
                <Button
                    type="button"
                    variant="outline"
                    className="flex-1"
                    disabled={submitting}
                    onClick={onBack}
                >
                    {t('accounts.add.two_factor.back')}
                </Button>
                <Button
                    type="button"
                    className="flex-1"
                    disabled={submitting || code.length < OTP_CODE_LENGTH}
                    onClick={() => onVerify()}
                >
                    {submitting ? (
                        <>
                            <Spinner data-icon="inline-start" />
                            {t('accounts.add.two_factor.verifying')}
                        </>
                    ) : (
                        t('accounts.add.two_factor.verify')
                    )}
                </Button>
            </div>
        </div>
    );
}
