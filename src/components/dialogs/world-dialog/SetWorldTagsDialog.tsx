import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    AccountBoundActionTooltip,
    useAccountBoundActionLock
} from '@/components/accounts/accountBoundActionLock';
import type { WorldProfileRecord } from '@/domain/entities/world';
import {
    actionErrorTitle,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { toast } from '@/services/toastService';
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
    FieldGroup,
    FieldLabel,
    FieldLegend,
    FieldSet
} from '@/ui/shadcn/field';
import { ScrollArea } from '@/ui/shadcn/scroll-area';
import { Textarea } from '@/ui/shadcn/textarea';

import {
    buildWorldTagsUpdateInput,
    createWorldTagsDraft,
    WORLD_CONTENT_TAG_FIELDS,
    WORLD_DEFAULT_CONTENT_FIELDS,
    type WorldTagsDraft
} from './setWorldTagsModel';
import { saveWorldTags } from './setWorldTagsService';

/**
 * 设置世界标签（旧版 `SetWorldTagsDialog.vue`）。
 *
 * 入口：世界对话框「管理世界 → 编辑内容警告 / 设置 / 标签」。
 * 写操作是账号维度：聚合态禁用并提示「聚焦账号后可用」；
 * 提交成功后关闭并刷新世界（旧版 `showWorldDialog(args.json.id)`）。
 */
export function SetWorldTagsDialog({
    open,
    onOpenChange,
    world,
    onSaved
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    world: WorldProfileRecord | null;
    onSaved?: () => void;
}) {
    const { t } = useTranslation();
    // 聚合态只读：改世界标签要以某个账号（世界作者）的身份写。
    const { locked: accountActionsLocked, lockHint } =
        useAccountBoundActionLock();
    const [draft, setDraft] = useState<WorldTagsDraft>(() =>
        createWorldTagsDraft(world?.tags, world?.disabledPropAbilities)
    );
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (open) {
            setDraft(
                createWorldTagsDraft(world?.tags, world?.disabledPropAbilities)
            );
            setSaving(false);
        }
    }, [open, world?.disabledPropAbilities, world?.id, world?.tags]);

    function updateDraft(patch: Partial<WorldTagsDraft>) {
        setDraft((current) => ({ ...current, ...patch }));
    }

    async function handleSave() {
        const worldId = world?.id?.trim() ?? '';
        if (saving || accountActionsLocked || !worldId) {
            return;
        }
        const actingUserId = resolveActingUserId();
        const input = buildWorldTagsUpdateInput({
            worldId,
            draft,
            existingTags: world?.tags,
            existingDisabledPropAbilities: world?.disabledPropAbilities
        });
        setSaving(true);
        try {
            await saveWorldTags(input);
            toast.add({
                type: 'success',
                title: t('dialog.world.success.world_tags_updated')
            });
            onOpenChange(false);
            onSaved?.();
        } catch (error) {
            toast.add({
                type: 'error',
                title: actionErrorTitle(
                    error,
                    t('dialog.world.toast.failed_to_update_world_tags'),
                    actingUserId
                )
            });
        } finally {
            setSaving(false);
        }
    }

    return (
        <Dialog
            open={open}
            onOpenChange={(nextOpen) => {
                if (!nextOpen && !saving) {
                    onOpenChange(false);
                }
            }}
        >
            <DialogContent className="grid max-h-[calc(100vh-4rem)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>
                        {t('dialog.world.label.world_tags')}
                    </DialogTitle>
                    <DialogDescription>
                        {t(
                            'dialog.world.action.edit_managed_content_author_and_feature_tags_for_this_world'
                        )}
                    </DialogDescription>
                </DialogHeader>
                <ScrollArea className="-mx-1 min-h-0">
                    <FieldGroup className="gap-3 px-1 pb-3">
                        {accountActionsLocked ? (
                            <p
                                data-account-bound-actions-hint=""
                                className="text-muted-foreground text-xs"
                            >
                                {lockHint}
                            </p>
                        ) : null}

                        <Field orientation="horizontal">
                            <Checkbox
                                id="set-world-tags-avatar-scaling-disabled"
                                checked={draft.avatarScalingDisabled}
                                disabled={saving}
                                onCheckedChange={(checked) =>
                                    updateDraft({
                                        avatarScalingDisabled: checked === true
                                    })
                                }
                            />
                            <FieldLabel htmlFor="set-world-tags-avatar-scaling-disabled">
                                {t(
                                    'dialog.world.label.avatar_scaling_disabled'
                                )}
                            </FieldLabel>
                        </Field>
                        <Field orientation="horizontal">
                            <Checkbox
                                id="set-world-tags-focus-view-disabled"
                                checked={draft.focusViewDisabled}
                                disabled={saving}
                                onCheckedChange={(checked) =>
                                    updateDraft({
                                        focusViewDisabled: checked === true
                                    })
                                }
                            />
                            <FieldLabel htmlFor="set-world-tags-focus-view-disabled">
                                {t('dialog.world.label.focus_view_disabled')}
                            </FieldLabel>
                        </Field>
                        <Field orientation="horizontal">
                            <Checkbox
                                id="set-world-tags-debug-allowed"
                                checked={draft.debugAllowed}
                                disabled={saving}
                                onCheckedChange={(checked) =>
                                    updateDraft({
                                        debugAllowed: checked === true
                                    })
                                }
                            />
                            <FieldLabel htmlFor="set-world-tags-debug-allowed">
                                {t('dialog.world.action.enable_debugging')}
                            </FieldLabel>
                        </Field>

                        <Field>
                            <FieldLabel htmlFor="set-world-tags-author-tags">
                                {t('dialog.world.label.author_tags')}
                            </FieldLabel>
                            <Textarea
                                id="set-world-tags-author-tags"
                                rows={2}
                                value={draft.authorTags}
                                disabled={saving}
                                className="resize-none"
                                onChange={(event) =>
                                    updateDraft({
                                        authorTags: event.target.value
                                    })
                                }
                            />
                        </Field>

                        <FieldSet>
                            <FieldLegend variant="label">
                                {t('dialog.world.label.content_tags')}
                            </FieldLegend>
                            <FieldGroup
                                data-slot="checkbox-group"
                                className="grid grid-cols-2 gap-2"
                            >
                                {WORLD_CONTENT_TAG_FIELDS.map(
                                    ({ field, labelKey }) => (
                                        <Field
                                            key={field}
                                            orientation="horizontal"
                                        >
                                            <Checkbox
                                                id={`set-world-tags-${field}`}
                                                checked={draft[field]}
                                                disabled={saving}
                                                onCheckedChange={(checked) =>
                                                    updateDraft({
                                                        [field]:
                                                            checked === true
                                                    })
                                                }
                                            />
                                            <FieldLabel
                                                htmlFor={`set-world-tags-${field}`}
                                            >
                                                {t(labelKey)}
                                            </FieldLabel>
                                        </Field>
                                    )
                                )}
                            </FieldGroup>
                        </FieldSet>

                        <FieldSet>
                            <FieldLegend variant="label">
                                {t(
                                    'dialog.world.label.default_content_settings'
                                )}
                            </FieldLegend>
                            <FieldGroup
                                data-slot="checkbox-group"
                                className="grid grid-cols-2 gap-2"
                            >
                                {WORLD_DEFAULT_CONTENT_FIELDS.map(
                                    ({ field, labelKey }) => (
                                        <Field
                                            key={field}
                                            orientation="horizontal"
                                        >
                                            <Checkbox
                                                id={`set-world-tags-${field}`}
                                                checked={draft[field]}
                                                disabled={saving}
                                                onCheckedChange={(checked) =>
                                                    updateDraft({
                                                        [field]:
                                                            checked === true
                                                    })
                                                }
                                            />
                                            <FieldLabel
                                                htmlFor={`set-world-tags-${field}`}
                                            >
                                                {t(labelKey)}
                                            </FieldLabel>
                                        </Field>
                                    )
                                )}
                                <Field orientation="horizontal">
                                    <Checkbox
                                        id="set-world-tags-third-person"
                                        checked={draft.thirdPerson}
                                        disabled={saving}
                                        onCheckedChange={(checked) =>
                                            updateDraft({
                                                thirdPerson: checked === true
                                            })
                                        }
                                    />
                                    <FieldLabel htmlFor="set-world-tags-third-person">
                                        {t(
                                            'dialog.world.action.enable_third_person_view'
                                        )}
                                    </FieldLabel>
                                </Field>
                                <Field orientation="horizontal">
                                    <Checkbox
                                        id="set-world-tags-prop-movement"
                                        checked={draft.propMovement}
                                        disabled={saving}
                                        onCheckedChange={(checked) =>
                                            updateDraft({
                                                propMovement: checked === true
                                            })
                                        }
                                    />
                                    <FieldLabel htmlFor="set-world-tags-prop-movement">
                                        {t(
                                            'dialog.world.action.allow_props_to_modify_player_movement'
                                        )}
                                    </FieldLabel>
                                </Field>
                            </FieldGroup>
                        </FieldSet>
                    </FieldGroup>
                </ScrollArea>
                <DialogFooter>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={saving}
                        onClick={() => onOpenChange(false)}
                    >
                        {t('common.actions.cancel')}
                    </Button>
                    <AccountBoundActionTooltip locked={accountActionsLocked}>
                        <Button
                            type="button"
                            data-testid="set-world-tags-save"
                            disabled={
                                saving || accountActionsLocked || !world?.id
                            }
                            title={lockHint || undefined}
                            onClick={() => {
                                void handleSave();
                            }}
                        >
                            {t('common.actions.save')}
                        </Button>
                    </AccountBoundActionTooltip>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
