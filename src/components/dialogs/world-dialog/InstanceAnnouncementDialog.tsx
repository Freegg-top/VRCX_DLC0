import { MegaphoneIcon, RefreshCwIcon, UploadIcon, XIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAccountBoundActionLock } from '@/components/accounts/accountBoundActionLock';
import { FadeInImage } from '@/components/media/FadeInImage';
import { cn } from '@/lib/utils';
import vrchatMediaRepository from '@/repositories/vrchatMediaRepository';
import {
    actionErrorTitle,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { convertFileUrlToImageUrl } from '@/services/entityMediaService';
import { toast } from '@/services/toastService';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';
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
    FieldGroup,
    FieldLabel
} from '@/ui/shadcn/field';
import { Input } from '@/ui/shadcn/input';
import { Spinner } from '@/ui/shadcn/spinner';
import { Textarea } from '@/ui/shadcn/textarea';

import {
    checkAnnouncementImageFile,
    readFileAsBase64
} from './instanceAnnouncementImage';
import {
    announcementImageFromFileRow,
    announcementImagesFromFileRows,
    buildInstanceAnnouncementParams,
    canSubmitInstanceAnnouncement,
    INSTANCE_ANNOUNCEMENT_GALLERY_PAGE_SIZE,
    type InstanceAnnouncementImage
} from './instanceAnnouncementModel';
import { sendInstanceAnnouncement } from './instanceAnnouncementService';

const I18N = 'dialog.instance_announcement';

type GalleryStatus = 'idle' | 'running' | 'ready' | 'error';

export function InstanceAnnouncementDialog({
    open,
    location,
    onOpenChange,
    onSent
}: {
    open: boolean;
    location: string;
    onOpenChange: (open: boolean) => void;
    onSent?: () => void;
}) {
    const { t } = useTranslation();
    // 聚合态只读：发公告 / 传图都要落到某个账号上。
    const { locked: accountActionsLocked, lockHint } =
        useAccountBoundActionLock();
    const currentUserSnapshot = useRuntimeStore(
        (state) => state.auth.currentUserSnapshot
    );
    const isVrcPlusSupporter = Boolean(
        currentUserSnapshot?.$isVRCPlus ||
        currentUserSnapshot?.tags?.includes?.('system_supporter')
    );

    const [title, setTitle] = useState('');
    const [message, setMessage] = useState('');
    const [image, setImage] = useState<InstanceAnnouncementImage | null>(null);
    const [galleryOpen, setGalleryOpen] = useState(false);
    const [galleryImages, setGalleryImages] = useState<
        InstanceAnnouncementImage[]
    >([]);
    const [galleryStatus, setGalleryStatus] = useState<GalleryStatus>('idle');
    const [galleryError, setGalleryError] = useState('');
    const [uploading, setUploading] = useState(false);
    const [sending, setSending] = useState(false);

    const galleryRequestRef = useRef(0);
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    const loadGallery = useCallback(async () => {
        const requestId = galleryRequestRef.current + 1;
        galleryRequestRef.current = requestId;
        setGalleryStatus('running');
        setGalleryError('');
        try {
            const response = await vrchatMediaRepository.getFileList({
                n: INSTANCE_ANNOUNCEMENT_GALLERY_PAGE_SIZE,
                tag: 'gallery'
            });
            if (galleryRequestRef.current !== requestId) {
                return;
            }
            setGalleryImages(announcementImagesFromFileRows(response.json));
            setGalleryStatus('ready');
        } catch (error) {
            if (galleryRequestRef.current !== requestId) {
                return;
            }
            setGalleryImages([]);
            setGalleryStatus('error');
            setGalleryError(
                actionErrorTitle(
                    error,
                    t(`${I18N}.gallery_failed`),
                    resolveActingUserId()
                )
            );
        }
    }, [t]);

    useEffect(() => {
        if (open) {
            setTitle('');
            setMessage('');
            setImage(null);
            setGalleryOpen(false);
            setGalleryImages([]);
            setGalleryStatus('idle');
            setGalleryError('');
            setUploading(false);
            setSending(false);
        }
    }, [open]);

    useEffect(() => {
        if (!open || !galleryOpen) {
            galleryRequestRef.current += 1;
            return;
        }
        void loadGallery();
    }, [galleryOpen, loadGallery, open]);

    async function handleFileChange(
        event: React.ChangeEvent<HTMLInputElement>
    ) {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) {
            return;
        }
        const check = checkAnnouncementImageFile(file);
        if (check === 'not-image') {
            toast.add({ type: 'error', title: t('message.file.not_image') });
            return;
        }
        if (check === 'too-large') {
            toast.add({ type: 'error', title: t('message.file.too_large') });
            return;
        }

        setUploading(true);
        try {
            const base64Body = await readFileAsBase64(file);
            const response =
                await vrchatMediaRepository.uploadGalleryImage(base64Body);
            toast.add({
                type: 'success',
                title: t('message.gallery.uploaded')
            });
            const uploaded = announcementImageFromFileRow(response?.json);
            await loadGallery();
            if (uploaded) {
                setImage(uploaded);
                setGalleryOpen(false);
            }
        } catch (error) {
            toast.add({
                type: 'error',
                title: actionErrorTitle(
                    error,
                    t('message.gallery.failed'),
                    resolveActingUserId()
                )
            });
        } finally {
            setUploading(false);
        }
    }

    async function submitAnnouncement() {
        if (
            !canSubmitInstanceAnnouncement({
                message,
                busy: sending,
                locked: accountActionsLocked
            })
        ) {
            return;
        }
        const actingUserId = resolveActingUserId();
        const params = buildInstanceAnnouncementParams({
            title,
            message,
            image
        });
        setSending(true);
        try {
            await sendInstanceAnnouncement({ location, params });
            toast.add({
                type: 'success',
                title: t('message.instance.announcement_sent')
            });
            onSent?.();
            onOpenChange(false);
        } catch (error) {
            toast.add({
                type: 'error',
                title: actionErrorTitle(
                    error,
                    t(`${I18N}.send_failed`),
                    actingUserId
                )
            });
        } finally {
            setSending(false);
        }
    }

    const canSubmit = canSubmitInstanceAnnouncement({
        message,
        busy: sending,
        locked: accountActionsLocked
    });
    const previewUrl = image
        ? convertFileUrlToImageUrl(image.imageUrl, 256)
        : '';

    return (
        <Dialog
            open={open}
            onOpenChange={(nextOpen) => {
                if (!nextOpen && !sending) {
                    onOpenChange(false);
                }
            }}
        >
            <DialogContent className="sm:max-w-xl">
                <DialogHeader>
                    <DialogTitle>{t(`${I18N}.header`)}</DialogTitle>
                    <DialogDescription className="sr-only">
                        {location}
                    </DialogDescription>
                </DialogHeader>

                <FieldGroup className="gap-4">
                    {accountActionsLocked ? (
                        <p
                            data-account-bound-actions-hint=""
                            className="text-muted-foreground text-xs"
                        >
                            {lockHint}
                        </p>
                    ) : null}

                    <Field>
                        <FieldLabel htmlFor="instance-announcement-title">
                            {t(`${I18N}.title`)}
                        </FieldLabel>
                        <Input
                            id="instance-announcement-title"
                            value={title}
                            disabled={sending}
                            placeholder={t(`${I18N}.title_placeholder`)}
                            onChange={(event) => setTitle(event.target.value)}
                        />
                        <FieldDescription>
                            {t(`${I18N}.title_description`)}
                        </FieldDescription>
                    </Field>

                    <Field data-invalid={message.trim().length === 0}>
                        <FieldLabel htmlFor="instance-announcement-message">
                            {t(`${I18N}.message`)}
                        </FieldLabel>
                        <Textarea
                            id="instance-announcement-message"
                            rows={4}
                            className="resize-none"
                            value={message}
                            disabled={sending}
                            aria-invalid={message.trim().length === 0}
                            onChange={(event) => setMessage(event.target.value)}
                        />
                        {message.trim().length === 0 ? (
                            <FieldDescription>
                                {t(`${I18N}.message_required`)}
                            </FieldDescription>
                        ) : null}
                    </Field>

                    <Field>
                        <FieldLabel>{t(`${I18N}.image`)}</FieldLabel>
                        {image ? (
                            <div className="flex items-start gap-2">
                                <FadeInImage
                                    src={previewUrl}
                                    alt={image.label}
                                    className="size-16 rounded-md object-cover"
                                />
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={sending || uploading}
                                    onClick={() => setImage(null)}
                                >
                                    {t(`${I18N}.clear_image`)}
                                </Button>
                            </div>
                        ) : (
                            <div>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={sending || uploading}
                                    onClick={() => setGalleryOpen(true)}
                                >
                                    {t(`${I18N}.select_image`)}
                                </Button>
                            </div>
                        )}

                        {galleryOpen && !image ? (
                            <div className="flex flex-col gap-2 rounded-md border p-2">
                                <div className="flex flex-wrap items-center gap-2">
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={galleryStatus === 'running'}
                                        onClick={() => {
                                            void loadGallery();
                                        }}
                                    >
                                        <RefreshCwIcon data-icon="inline-start" />
                                        {t('common.actions.refresh')}
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={
                                            !isVrcPlusSupporter ||
                                            uploading ||
                                            sending
                                        }
                                        title={
                                            isVrcPlusSupporter
                                                ? undefined
                                                : t('message.vrcplus.required')
                                        }
                                        onClick={() =>
                                            fileInputRef.current?.click()
                                        }
                                    >
                                        {uploading ? (
                                            <Spinner data-icon="inline-start" />
                                        ) : (
                                            <UploadIcon data-icon="inline-start" />
                                        )}
                                        {t(`${I18N}.upload_image`)}
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        className="ml-auto"
                                        onClick={() => setGalleryOpen(false)}
                                    >
                                        <XIcon data-icon="inline-start" />
                                        {t('common.actions.close')}
                                    </Button>
                                    <input
                                        ref={fileInputRef}
                                        type="file"
                                        accept="image/*"
                                        className="hidden"
                                        onChange={(event) => {
                                            void handleFileChange(event);
                                        }}
                                    />
                                </div>

                                {galleryStatus === 'running' ? (
                                    <div className="text-muted-foreground flex min-h-24 items-center justify-center">
                                        <Spinner className="size-4" />
                                    </div>
                                ) : galleryError ? (
                                    <p
                                        role="alert"
                                        className="text-destructive py-4 text-center text-sm"
                                    >
                                        {galleryError}
                                    </p>
                                ) : galleryImages.length === 0 ? (
                                    <p className="text-muted-foreground py-4 text-center text-sm">
                                        {t(`${I18N}.no_gallery_images`)}
                                    </p>
                                ) : (
                                    <div className="grid max-h-56 grid-cols-4 gap-2 overflow-auto sm:grid-cols-6">
                                        {galleryImages.map((option) => (
                                            <Button
                                                key={option.fileId}
                                                type="button"
                                                variant="outline"
                                                aria-label={option.label}
                                                className={cn(
                                                    'aspect-square h-auto w-full min-w-0 overflow-hidden p-0'
                                                )}
                                                onClick={() => {
                                                    setImage(option);
                                                    setGalleryOpen(false);
                                                }}
                                            >
                                                <FadeInImage
                                                    src={convertFileUrlToImageUrl(
                                                        option.imageUrl,
                                                        256
                                                    )}
                                                    alt=""
                                                    className="size-full object-cover"
                                                />
                                            </Button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        ) : null}
                    </Field>
                </FieldGroup>

                <DialogFooter>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={sending}
                        onClick={() => onOpenChange(false)}
                    >
                        {t('common.actions.cancel')}
                    </Button>
                    <Button
                        type="button"
                        data-testid="instance-announcement-submit"
                        title={lockHint || undefined}
                        disabled={!canSubmit}
                        onClick={() => {
                            void submitAnnouncement();
                        }}
                    >
                        {sending ? (
                            <Spinner data-icon="inline-start" />
                        ) : (
                            <MegaphoneIcon data-icon="inline-start" />
                        )}
                        {sending ? t(`${I18N}.sending`) : t(`${I18N}.send`)}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
