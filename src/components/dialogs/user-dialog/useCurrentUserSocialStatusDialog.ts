import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { UserStatus } from '@/platform/tauri/bindings';
import { toast } from '@/services/toastService';

import {
    normalizeSelfStatusInput,
    normalizeStatusHistoryRows,
    selfStatusBaseOptions
} from './userProfileFields';
import {
    useSelfStatusPresets,
    type SocialStatusDraft
} from './useSelfStatusPresets';
import type { UserDialogProfileRecord } from './useUserDialogProfileResource';

type SocialStatusPatch = {
    status: UserStatus;
    statusDescription: string;
};

type UseCurrentUserSocialStatusDialogProps = {
    profile: UserDialogProfileRecord | null;
    currentUserSnapshot?: UserDialogProfileRecord | null;
    busy?: boolean;
    onSave: (patch: SocialStatusPatch) => Promise<boolean>;
    /**
     * 当前状态未知时不预选状态项（聚焦副号：presence 契约只给 online/idle/offline，
     * 不带 VRChat 状态）。此时保存前必须由用户显式选择状态，
     * 避免「只想改签名」把账号状态静默改掉。缺省保持原行为（未知按 active 兜底）。
     */
    requireExplicitStatus?: boolean;
};

export function useCurrentUserSocialStatusDialog({
    profile,
    currentUserSnapshot = null,
    busy: externalBusy = false,
    onSave,
    requireExplicitStatus = false
}: UseCurrentUserSocialStatusDialogProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [draft, setDraft] = useState<SocialStatusDraft>({
        status: 'active',
        statusDescription: ''
    });
    const busy = externalBusy || saving;
    const statusOptions = useMemo<
        Array<{ value: UserStatus; label: string }>
    >(() => {
        const baseOptions = selfStatusBaseOptions.map((option) => ({
            value: option.value,
            label: t(option.labelKey)
        }));
        return profile?.$isModerator
            ? [
                  ...baseOptions,
                  {
                      value: 'offline',
                      label: t('dialog.user.status.offline')
                  }
              ]
            : baseOptions;
    }, [profile?.$isModerator, t]);
    const statusHistoryRows = useMemo(
        () => normalizeStatusHistoryRows(profile, currentUserSnapshot),
        [currentUserSnapshot, profile]
    );
    const statusLabelByValue = useMemo(
        () =>
            new Map(
                statusOptions.map((option) => [option.value, option.label])
            ),
        [statusOptions]
    );
    const { onRemovePreset, onSavePreset, statusPresets } =
        useSelfStatusPresets({ socialStatusDraft: draft });

    function openDialog() {
        if (busy || !profile) {
            return;
        }
        setDraft({
            status:
                normalizeSelfStatusInput(profile.status) ||
                // 状态未知且要求显式选择：留空，保存时由 save() 拦下并提示。
                (requireExplicitStatus ? '' : 'active'),
            statusDescription: String(profile.statusDescription || '').slice(
                0,
                32
            )
        });
        setOpen(true);
    }

    function handleOpenChange(nextOpen: boolean) {
        if (nextOpen || !busy) {
            setOpen(nextOpen);
        }
    }

    async function save() {
        if (busy) {
            return;
        }
        const nextStatus = normalizeSelfStatusInput(draft.status);
        if (
            !nextStatus ||
            (!profile?.$isModerator && nextStatus === 'offline')
        ) {
            toast.add({
                type: 'warning',
                title: t(
                    'dialog.user.label.please_choose_a_valid_social_status'
                )
            });
            return;
        }

        setSaving(true);
        try {
            const saved = await onSave({
                status: nextStatus,
                statusDescription: String(draft.statusDescription || '').slice(
                    0,
                    32
                )
            });
            if (saved) {
                setOpen(false);
            }
        } finally {
            setSaving(false);
        }
    }

    return {
        dialog: {
            open,
            busy,
            draft,
            setDraft,
            statusHistoryRows,
            statusOptions,
            statusPresets,
            statusLabelByValue,
            onOpenChange: handleOpenChange,
            onSavePreset,
            onRemovePreset,
            onCancel: () => setOpen(false),
            onSave: save
        },
        openDialog
    };
}
