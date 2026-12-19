// 群组频道里的图片：按 `imageId` 向控制器要地址（会话内复用缓存），点击放大成灯箱。
//
// 与临时频道的 `ChatImageAttachment` 同一套做法：地址由控制器的会话缓存持有
// （离开频道时统一释放），这里**不**自己 `URL.revokeObjectURL`。

import { Maximize2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { loadGroupChannelController, type GroupImageRef } from './core';

function GroupChannelImageLightbox({
    src,
    onClose
}: {
    src: string;
    onClose: () => void;
}) {
    const { t } = useTranslation();
    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                onClose();
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [onClose]);

    return createPortal(
        <div
            role="dialog"
            aria-modal="true"
            aria-label={t('view.channel.chat.image_preview')}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6"
        >
            {/* 整块遮罩是一个关闭按钮：点图片外面任意地方都能关掉 */}
            <button
                type="button"
                aria-label={t('view.channel.chat.close')}
                onClick={onClose}
                className="absolute inset-0 cursor-default"
            />
            <img
                src={src}
                alt=""
                className="relative max-h-full max-w-full rounded-lg object-contain"
            />
            <button
                type="button"
                aria-label={t('view.channel.chat.close')}
                onClick={onClose}
                className="absolute top-4 right-4 flex size-8 items-center justify-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/80"
            >
                <X className="size-4" />
            </button>
        </div>,
        document.body
    );
}

export function GroupChannelImage({ image }: { image: GroupImageRef }) {
    const { t } = useTranslation();
    const [url, setUrl] = useState<string | null>(null);
    const [failed, setFailed] = useState(false);
    const [lightboxOpen, setLightboxOpen] = useState(false);

    useEffect(() => {
        if (image.expired) {
            return undefined;
        }
        let cancelled = false;
        setUrl(null);
        setFailed(false);
        void loadGroupChannelController()
            .then((controller) => controller?.loadImage(image.imageId) ?? null)
            .then((value) => {
                if (cancelled) {
                    return;
                }
                if (value) {
                    setUrl(value);
                } else {
                    setFailed(true);
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setFailed(true);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [image.imageId, image.expired]);

    if (image.expired) {
        return (
            <div className="border-stroke-default bg-foreground/[.03] text-content-tertiary mt-0.5 flex h-[112px] w-[200px] max-w-full items-center justify-center rounded-lg border border-dashed text-[12px]">
                {t('view.channel.chat.image_expired')}
            </div>
        );
    }

    const ratio =
        image.width > 0 && image.height > 0
            ? image.width / image.height
            : 16 / 9;

    return (
        <>
            <div
                style={{
                    aspectRatio: String(ratio),
                    maxWidth: 280,
                    maxHeight: 320
                }}
                className="bg-foreground/[.06] relative mt-0.5 w-full overflow-hidden rounded-lg"
            >
                {url ? (
                    <button
                        type="button"
                        aria-label={t('view.channel.chat.image_preview')}
                        onClick={() => setLightboxOpen(true)}
                        className="block size-full"
                    >
                        <img
                            src={url}
                            alt=""
                            className="size-full object-cover"
                        />
                    </button>
                ) : (
                    <div className="text-content-tertiary flex size-full items-center justify-center text-[11px]">
                        {failed
                            ? t('view.channel.chat.image_failed')
                            : t('view.channel.chat.image_loading')}
                    </div>
                )}
                {url ? (
                    <button
                        type="button"
                        aria-label={t('view.channel.chat.image_preview')}
                        onClick={() => setLightboxOpen(true)}
                        className="absolute top-1.5 right-1.5 flex size-[22px] items-center justify-center rounded-[6px] bg-black/60 text-white transition-colors hover:bg-black/80"
                    >
                        <Maximize2 className="size-[13px]" />
                    </button>
                ) : null}
            </div>
            {lightboxOpen && url ? (
                <GroupChannelImageLightbox
                    src={url}
                    onClose={() => setLightboxOpen(false)}
                />
            ) : null}
        </>
    );
}
