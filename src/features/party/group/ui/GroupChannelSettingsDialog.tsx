// 频道设置（仅群主）：改频道名。
//
// `hostOnlyControls` / `vipSongPolicy` 暂时没有界面，这一版只改名字，其余字段原样不动。

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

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
import { Field, FieldGroup, FieldLabel } from '@/ui/shadcn/field';
import { Input } from '@/ui/shadcn/input';

import { GROUP_CHANNEL_MAX_TITLE_CHARS } from '../groupChannelProtocol';
import type { GroupChannelInfo } from './core';
import { runGroupChannelActionDetailed } from './core';
import { toastGroupChannelError } from './groupChannelFeedback';
import {
    groupChannelErrorCodeOf,
    groupChannelErrorKey
} from './groupChannelUiUtils';

export function GroupChannelSettingsDialog({
    open,
    onOpenChange,
    channel
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    channel: GroupChannelInfo;
}) {
    const { t } = useTranslation();
    const [title, setTitle] = useState(channel.title ?? '');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // 每次打开都从当前的频道名开始。
    useEffect(() => {
        if (open) {
            setTitle(channel.title ?? '');
            setError(null);
        }
    }, [open, channel.title]);

    const save = useCallback(async () => {
        const next = title.trim();
        if (!next) {
            setError(t('view.channel_group.settings_name_empty'));
            return;
        }
        setBusy(true);
        setError(null);
        const outcome = await runGroupChannelActionDetailed((controller) =>
            controller.updateChannel({ title: next })
        );
        setBusy(false);
        if (!outcome.ok) {
            setError(
                t(groupChannelErrorKey(groupChannelErrorCodeOf(outcome.error)))
            );
            toastGroupChannelError(t, outcome.error);
            return;
        }
        toast.add({
            type: 'success',
            title: t('view.channel_group.settings_saved')
        });
        onOpenChange(false);
    }, [onOpenChange, t, title]);

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (!busy) {
                    onOpenChange(next);
                }
            }}
        >
            <DialogContent data-testid="group-settings-dialog">
                <DialogHeader>
                    <DialogTitle>
                        {t('view.channel_group.settings_title')}
                    </DialogTitle>
                    <DialogDescription>
                        {t('view.channel_group.settings_description', {
                            max: GROUP_CHANNEL_MAX_TITLE_CHARS
                        })}
                    </DialogDescription>
                </DialogHeader>
                <FieldGroup>
                    <Field>
                        <FieldLabel htmlFor="group-channel-title">
                            {t('view.channel_group.settings_name_label')}
                        </FieldLabel>
                        <Input
                            id="group-channel-title"
                            data-testid="group-settings-name"
                            value={title}
                            maxLength={GROUP_CHANNEL_MAX_TITLE_CHARS}
                            autoFocus
                            onChange={(event) => setTitle(event.target.value)}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter' && !busy) {
                                    event.preventDefault();
                                    void save();
                                }
                            }}
                        />
                    </Field>
                </FieldGroup>
                {error ? (
                    <p
                        className="text-[12px] leading-[1.6] text-[#ec4141]"
                        data-testid="group-settings-error"
                    >
                        {error}
                    </p>
                ) : null}
                <DialogFooter>
                    <Button
                        variant="outline"
                        data-testid="group-settings-cancel"
                        disabled={busy}
                        onClick={() => onOpenChange(false)}
                    >
                        {t('confirm.cancel_button')}
                    </Button>
                    <Button
                        data-testid="group-settings-save"
                        disabled={busy}
                        onClick={() => {
                            void save();
                        }}
                    >
                        {t('common.actions.save')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
