// 聊天图片：按 image.id 向控制器要地址（会话内复用缓存），点击放大成灯箱。

import { Maximize2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import type { ChannelImageRef } from '@/features/party/channel/channelProtocol';
import { cn } from '@/lib/utils';

import { channelController } from './chatController';
import type { ChatDensity } from './chatUtils';

function ChatImageLightbox({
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

type ChatImageAttachmentProps = {
    image: ChannelImageRef;
    density: ChatDensity;
    className?: string;
};

export function ChatImageAttachment({
    image,
    density,
    className
}: ChatImageAttachmentProps) {
    const { t } = useTranslation();
    const [url, setUrl] = useState<string | null>(null);
    const [failed, setFailed] = useState(false);
    const [lightboxOpen, setLightboxOpen] = useState(false);

    useEffect(() => {
        let cancelled = false;
        setUrl(null);
        setFailed(false);
        // 地址由控制器的会话缓存持有（离开频道时统一释放），这里不 revoke。
        channelController
            .loadImage(image.id)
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
    }, [image.id]);

    const ratio =
        image.width > 0 && image.height > 0
            ? image.width / image.height
            : 16 / 9;

    return (
        <>
            <div
                style={{
                    aspectRatio: String(ratio),
                    maxWidth: density === 'full' ? 280 : 200,
                    maxHeight: density === 'full' ? 320 : 220
                }}
                className={cn(
                    'bg-foreground/[.06] relative mt-0.5 w-full overflow-hidden rounded-lg',
                    className
                )}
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
                <ChatImageLightbox
                    src={url}
                    onClose={() => setLightboxOpen(false)}
                />
            ) : null}
        </>
    );
}
