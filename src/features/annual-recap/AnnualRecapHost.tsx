import { lazy, Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AccountAvatar } from '@/components/accounts/AccountAvatar';
import { commands } from '@/platform/tauri/bindings';
import { maximizeWindow } from '@/platform/tauri/webview';
import { recordTelemetryEvent } from '@/services/telemetry/telemetryEvent';
import { toast } from '@/services/toastService';
import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';

import { formatRecapFullDate } from './annualRecapFormat';
import { ANNUAL_RECAP_NS } from './annualRecapI18n';
import {
    useAnnualRecapOwnerProfile,
    useAnnualRecapOwnerUserId
} from './annualRecapOwner';
import { isWindowSmallForRecap } from './annualRecapStage';
import { useAnnualRecapStore } from './annualRecapStore';
import {
    openAnnualRecapPrompt,
    regenerateAnnualRecap,
    releaseRecapAssets,
    startAnnualRecapWarmup
} from './annualRecapWarmup';

const READY_TOAST_ID = 'annual-recap-ready';

const AnnualRecapOverlay = lazy(async () => {
    const module = await import('./AnnualRecapOverlay');
    return { default: module.AnnualRecapOverlay };
});

const AnnualRecapPreloader = lazy(async () => {
    const module = await import('./AnnualRecapPreloader');
    return { default: module.AnnualRecapPreloader };
});

function LazyAnnualRecapPreloader() {
    const data = useAnnualRecapStore((state) =>
        state.status === 'ready' && !state.assetsReady ? state.data : null
    );
    const promptOpen = useAnnualRecapStore((state) => state.promptOpen);
    const notified = useAnnualRecapStore((state) => state.notified);
    const wanted =
        data !== null && (promptOpen || (data.announce && !notified));
    return wanted ? (
        <Suspense fallback={null}>
            <AnnualRecapPreloader data={data} userWaiting={promptOpen} />
        </Suspense>
    ) : null;
}

function LazyAnnualRecapOverlay() {
    const open = useAnnualRecapStore((state) => state.overlayOpen);
    useEffect(() => {
        if (!open) {
            return;
        }
        recordTelemetryEvent({
            type: 'overlayChange',
            overlay: 'annual_recap'
        });
        return () => {
            recordTelemetryEvent({ type: 'overlayChange', overlay: null });
        };
    }, [open]);
    return open ? (
        <Suspense fallback={null}>
            <AnnualRecapOverlay />
        </Suspense>
    ) : null;
}

function RecapOwnerRow() {
    const { t } = useTranslation(ANNUAL_RECAP_NS);
    const profile = useAnnualRecapOwnerProfile();
    if (!profile.userId) {
        return null;
    }
    return (
        <div
            className="flex items-center gap-2 text-sm"
            data-recap-owner={profile.userId}
        >
            {/* 不传 showMark：头像与名字都在，回顾里不出现多账号的盾牌角标。 */}
            {profile.account ? (
                <AccountAvatar
                    account={profile.account}
                    identity={profile.identity}
                    size={20}
                />
            ) : null}
            <span className="text-muted-foreground shrink-0">
                {t('owner.label')}
            </span>
            <span className="min-w-0 truncate font-medium">
                {profile.displayName}
            </span>
        </div>
    );
}

function AnnualRecapPrompt() {
    const { t } = useTranslation(ANNUAL_RECAP_NS);
    const open = useAnnualRecapStore((state) => state.promptOpen);
    const status = useAnnualRecapStore((state) => state.status);
    const ready = useAnnualRecapStore(
        (state) => state.status === 'ready' && state.assetsReady
    );
    const data = useAnnualRecapStore((state) => state.data);
    const regenerating = useAnnualRecapStore((state) => state.regenerating);
    const setPromptOpen = useAnnualRecapStore((state) => state.setPromptOpen);
    const setOverlayOpen = useAnnualRecapStore((state) => state.setOverlayOpen);
    const { displayName } = useAnnualRecapOwnerProfile();
    const [small, setSmall] = useState(false);

    useEffect(() => {
        if (open) {
            setSmall(isWindowSmallForRecap());
        }
    }, [open]);

    const watch = (maximize: boolean) => {
        setPromptOpen(false);
        toast.close(READY_TOAST_ID);
        if (maximize) {
            void maximizeWindow().catch((error: unknown) => {
                console.warn('Failed to maximize window:', error);
            });
        }
        setOverlayOpen(true);
    };

    const year = data?.year ?? '';
    const regenerate = () => {
        const recapYear = year;
        // 多账号下 toast 必须带账号名：否则「谁的回顾更新了」说不清。
        // 名字取自**这份数据**的章（与就绪提示 / 对话框标题同源），不是现算的聚焦态。
        const recapName = displayName;
        setPromptOpen(false);
        releaseRecapAssets();
        regenerateAnnualRecap().then(
            (applied) => {
                if (!applied) {
                    return;
                }
                toast.add({
                    type: 'success',
                    title: recapName
                        ? t('prompt.regenerate_done_for', {
                              name: recapName,
                              year: recapYear
                          })
                        : t('prompt.regenerate_done', { year: recapYear }),
                    position: 'bottom-right',
                    actionProps: {
                        children: t('open'),
                        onClick: openAnnualRecapPrompt
                    }
                });
            },
            (error: unknown) => {
                console.warn('Annual recap regeneration failed:', error);
                toast.add({
                    type: 'error',
                    title: recapName
                        ? t('prompt.regenerate_failed_for', {
                              name: recapName,
                              year: recapYear
                          })
                        : t('prompt.regenerate_failed', { year: recapYear })
                });
            }
        );
    };

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                setPromptOpen(next);
                if (!next) {
                    releaseRecapAssets();
                }
            }}
        >
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>
                        {ready
                            ? displayName
                                ? t('prompt.title_for', {
                                      name: displayName,
                                      year
                                  })
                                : t('prompt.title', { year })
                            : t('title_bar_label')}
                    </DialogTitle>
                    <DialogDescription>
                        {ready
                            ? t('prompt.meta')
                            : status === 'empty'
                              ? t('prompt.empty')
                              : status === 'error'
                                ? t('prompt.error')
                                : t('prompt.loading')}
                    </DialogDescription>
                </DialogHeader>
                <RecapOwnerRow />
                {ready && small ? (
                    <p className="text-muted-foreground text-sm">
                        {t('prompt.window_hint')}
                    </p>
                ) : null}
                {ready ? (
                    <p className="text-muted-foreground text-xs">
                        {t('prompt.footnote')}
                    </p>
                ) : null}
                {ready && data ? (
                    <div className="flex items-center justify-between gap-3">
                        <p className="text-muted-foreground text-xs">
                            {t('prompt.regenerate_hint', {
                                date: formatRecapFullDate(data.toMs - 1),
                                year
                            })}
                        </p>
                        <Button
                            variant="ghost"
                            size="sm"
                            className="shrink-0"
                            disabled={regenerating}
                            onClick={regenerate}
                        >
                            {regenerating
                                ? t('prompt.regenerating')
                                : t('prompt.regenerate')}
                        </Button>
                    </div>
                ) : null}
                <DialogFooter>
                    <Button
                        variant="ghost"
                        onClick={() => {
                            setPromptOpen(false);
                            releaseRecapAssets();
                        }}
                    >
                        {t('prompt.later')}
                    </Button>
                    {ready && small ? (
                        <Button
                            variant="outline"
                            onClick={() => {
                                watch(false);
                            }}
                        >
                            {t('prompt.watch_anyway')}
                        </Button>
                    ) : null}
                    <Button
                        disabled={!ready}
                        onClick={() => {
                            watch(small);
                        }}
                    >
                        {small
                            ? t('prompt.maximize_and_watch')
                            : t('prompt.watch')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

function useReadyToast() {
    const { t } = useTranslation(ANNUAL_RECAP_NS);
    // 账号取自数据上的章：提示说的是「这份数据」的账号，绝不会是别的账号。
    const ownerUserId = useAnnualRecapStore((state) => state.ownerUserId);
    const { displayName } = useAnnualRecapOwnerProfile();
    const year = useAnnualRecapStore((state) =>
        state.status === 'ready' &&
        state.assetsReady &&
        state.data?.announce === true &&
        !state.notified
            ? (state.data?.year ?? null)
            : null
    );

    useEffect(() => {
        if (!ownerUserId || year === null) {
            return undefined;
        }
        const shown = { replaced: false };
        toast.add({
            id: READY_TOAST_ID,
            type: 'info',
            title: displayName
                ? t('prompt.title_for', { name: displayName, year })
                : t('prompt.title', { year }),
            description: t('prompt.footnote'),
            timeout: 0,
            position: 'bottom-right',
            actionProps: {
                children: t('open'),
                onClick: openAnnualRecapPrompt
            },
            onClose: () => {
                if (shown.replaced) {
                    return;
                }
                useAnnualRecapStore.getState().markNotified();
                globalThis.setTimeout(() => {
                    const { overlayOpen, promptOpen } =
                        useAnnualRecapStore.getState();
                    if (!overlayOpen && !promptOpen) {
                        releaseRecapAssets();
                    }
                }, 0);
                commands
                    .appAnnualRecapMarkNotified(ownerUserId, year)
                    .catch((error: unknown) => {
                        console.warn(
                            'Failed to remember the annual recap notice:',
                            error
                        );
                    });
            },
            data: { closeButton: true }
        });
        return () => {
            shown.replaced = true;
            toast.close(READY_TOAST_ID);
        };
    }, [displayName, ownerUserId, t, year]);
}

export function AnnualRecapHost() {
    // 聚焦账号优先，否则会话账号；聚合态为空串（不预热、不提示）。
    const ownerUserId = useAnnualRecapOwnerUserId();

    useEffect(() => {
        startAnnualRecapWarmup(ownerUserId);
    }, [ownerUserId]);
    useReadyToast();

    return (
        <>
            <AnnualRecapPrompt />
            <LazyAnnualRecapPreloader />
            <LazyAnnualRecapOverlay />
        </>
    );
}
