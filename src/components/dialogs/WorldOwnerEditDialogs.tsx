import { Trash2Icon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { WorldProfileRecord } from '@/domain/entities/world';
import { HintTooltip } from '@/ui/hint-tooltip';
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
import {
    InputGroup,
    InputGroupAddon,
    InputGroupButton,
    InputGroupInput
} from '@/ui/shadcn/input-group';
import {
    NumberField,
    NumberFieldDecrement,
    NumberFieldGroup,
    NumberFieldIncrement,
    NumberFieldInput
} from '@/ui/shadcn/number-field';
import { ScrollArea } from '@/ui/shadcn/scroll-area';
import { Textarea } from '@/ui/shadcn/textarea';

export interface WorldDetailsDraft {
    name: string;
    description: string;
    capacity: string | number;
    recommendedCapacity: string | number;
    previewYoutubeId: string;
}

interface WorldEditorDialogProps<T> {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    world: WorldProfileRecord | null;
    saving?: boolean;
    onSave: (value: T) => void;
}

function createWorldDetailsDraft(
    world: WorldProfileRecord | null
): WorldDetailsDraft {
    return {
        name: world?.name || '',
        description: world?.description || '',
        capacity: world?.capacity || '',
        recommendedCapacity: world?.recommendedCapacity || '',
        previewYoutubeId: world?.previewYoutubeId || ''
    };
}

function WorldDetailsDialog({
    open,
    onOpenChange,
    world,
    saving = false,
    onSave
}: WorldEditorDialogProps<WorldDetailsDraft>) {
    const { t } = useTranslation();

    const [draft, setDraft] = useState(() => createWorldDetailsDraft(world));

    useEffect(() => {
        if (open) {
            setDraft(createWorldDetailsDraft(world));
        }
    }, [open, world]);

    function updateDraft(patch: Partial<WorldDetailsDraft>) {
        setDraft((current) => ({ ...current, ...patch }));
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="grid max-h-[calc(100vh-4rem)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden sm:max-w-xl">
                <DialogHeader>
                    <DialogTitle>
                        {t('dialog.world.description.edit_world_details')}
                    </DialogTitle>
                    <DialogDescription>
                        {t(
                            'dialog.world.action.update_world_name_description_capacity_and_preview'
                        )}
                    </DialogDescription>
                </DialogHeader>
                <ScrollArea className="-mx-1 min-h-0">
                    <FieldGroup className="gap-4 px-1 pb-3">
                        <Field>
                            <FieldLabel htmlFor="world-details-name">
                                {t('dialog.world.info.name')}
                            </FieldLabel>
                            <Input
                                id="world-details-name"
                                value={draft.name}
                                disabled={saving}
                                onChange={(event) =>
                                    updateDraft({ name: event.target.value })
                                }
                            />
                        </Field>
                        <Field>
                            <FieldLabel htmlFor="world-details-description">
                                {t('dialog.world.info.description')}
                            </FieldLabel>
                            <Textarea
                                id="world-details-description"
                                rows={5}
                                value={draft.description}
                                disabled={saving}
                                className="field-sizing-fixed max-h-56 min-h-32 resize-y overflow-y-auto"
                                onChange={(event) =>
                                    updateDraft({
                                        description: event.target.value
                                    })
                                }
                            />
                        </Field>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field>
                                <FieldLabel htmlFor="world-details-capacity">
                                    {t('dialog.world.info.capacity')}
                                </FieldLabel>
                                <NumberField
                                    id="world-details-capacity"
                                    min={1}
                                    allowOutOfRange
                                    value={
                                        draft.capacity === ''
                                            ? null
                                            : Number(draft.capacity)
                                    }
                                    disabled={saving}
                                    onValueChange={(value) =>
                                        updateDraft({
                                            capacity:
                                                value === null
                                                    ? ''
                                                    : String(value)
                                        })
                                    }
                                >
                                    <NumberFieldGroup>
                                        <NumberFieldDecrement />
                                        <NumberFieldInput />
                                        <NumberFieldIncrement />
                                    </NumberFieldGroup>
                                </NumberField>
                            </Field>
                            <Field>
                                <FieldLabel htmlFor="world-details-recommended-capacity">
                                    {t(
                                        'dialog.world.label.recommended_capacity'
                                    )}
                                </FieldLabel>
                                <NumberField
                                    id="world-details-recommended-capacity"
                                    min={1}
                                    allowOutOfRange
                                    value={
                                        draft.recommendedCapacity === ''
                                            ? null
                                            : Number(draft.recommendedCapacity)
                                    }
                                    disabled={saving}
                                    onValueChange={(value) =>
                                        updateDraft({
                                            recommendedCapacity:
                                                value === null
                                                    ? ''
                                                    : String(value)
                                        })
                                    }
                                >
                                    <NumberFieldGroup>
                                        <NumberFieldDecrement />
                                        <NumberFieldInput />
                                        <NumberFieldIncrement />
                                    </NumberFieldGroup>
                                </NumberField>
                            </Field>
                        </div>
                        <Field>
                            <FieldLabel htmlFor="world-details-preview">
                                {t('dialog.world.label.youtube_preview')}
                            </FieldLabel>
                            <Input
                                id="world-details-preview"
                                value={draft.previewYoutubeId}
                                disabled={saving}
                                onChange={(event) =>
                                    updateDraft({
                                        previewYoutubeId: event.target.value
                                    })
                                }
                            />
                        </Field>
                    </FieldGroup>
                </ScrollArea>
                <DialogFooter>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={saving}
                        onClick={() => onOpenChange?.(false)}
                    >
                        {t('common.actions.cancel')}
                    </Button>
                    <Button
                        type="button"
                        disabled={saving}
                        onClick={() => onSave?.(draft)}
                    >
                        {t('common.actions.save')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

function WorldAllowedDomainsDialog({
    open,
    onOpenChange,
    world,
    saving = false,
    onSave
}: WorldEditorDialogProps<string[]>) {
    const { t } = useTranslation();

    const [urlList, setUrlList] = useState<string[]>([]);

    useEffect(() => {
        if (open) {
            setUrlList(Array.isArray(world?.urlList) ? world.urlList : []);
        }
    }, [open, world?.id, world?.urlList]);

    function updateDomain(index: number, value: string) {
        setUrlList((current) =>
            current.map((domain, currentIndex) =>
                currentIndex === index ? value : domain
            )
        );
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-xl">
                <DialogHeader>
                    <DialogTitle>
                        {t('dialog.allowed_video_player_domains.header')}
                    </DialogTitle>
                    <DialogDescription>
                        {t(
                            'dialog.world.label.manage_domains_allowed_for_this_world_s_video_player'
                        )}
                    </DialogDescription>
                </DialogHeader>
                <FieldGroup className="gap-2">
                    {urlList.map((domain, index) => (
                        <Field key={index}>
                            <FieldLabel
                                htmlFor={`world-allowed-domain-${index}`}
                                className="sr-only"
                            >
                                {t('dialog.world.label.allowed_domain')}{' '}
                                {index + 1}
                            </FieldLabel>
                            <InputGroup>
                                <InputGroupInput
                                    id={`world-allowed-domain-${index}`}
                                    value={domain}
                                    disabled={saving}
                                    onChange={(event) =>
                                        updateDomain(index, event.target.value)
                                    }
                                />
                                <InputGroupAddon align="inline-end">
                                    <HintTooltip
                                        label={t(
                                            'accessibility.remove_domain',
                                            { number: index + 1 }
                                        )}
                                    >
                                        <InputGroupButton
                                            type="button"
                                            size="icon-xs"
                                            disabled={saving}
                                            onClick={() =>
                                                setUrlList((current) =>
                                                    current.filter(
                                                        (_, currentIndex) =>
                                                            currentIndex !==
                                                            index
                                                    )
                                                )
                                            }
                                        >
                                            <Trash2Icon data-icon="inline-start" />
                                        </InputGroupButton>
                                    </HintTooltip>
                                </InputGroupAddon>
                            </InputGroup>
                        </Field>
                    ))}
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={saving}
                        onClick={() =>
                            setUrlList((current) => [...current, ''])
                        }
                    >
                        {t('dialog.world.action.add_domain')}
                    </Button>
                </FieldGroup>
                <DialogFooter>
                    <Button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                            onSave?.(
                                urlList
                                    .map((value) => value.trim())
                                    .filter(Boolean)
                            )
                        }
                    >
                        {t('common.actions.save')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

export { WorldAllowedDomainsDialog, WorldDetailsDialog };
