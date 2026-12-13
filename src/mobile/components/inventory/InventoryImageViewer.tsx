import { XIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { MobileInventoryPreview } from '../../state/mobileInventoryStore';

/**
 * 全屏大图预览（桌面 `openImagePreview` 模态框的触屏版）。
 *
 * 背景整块可点 = 关闭；右上角关闭按钮 44px。背景用与 `BottomSheet` 同一套
 * 半透明黑，控件本身仍然走主题 token。
 */
export function InventoryImageViewer({
    preview,
    onClose
}: {
    preview: MobileInventoryPreview | null;
    onClose: () => void;
}) {
    const { t } = useTranslation('mobile');

    if (!preview) {
        return null;
    }

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label={preview.title}
            className="fixed inset-0 z-50 flex flex-col bg-black/90"
        >
            <div className="flex shrink-0 items-center justify-end p-2">
                <button
                    type="button"
                    aria-label={t('common.close')}
                    onClick={onClose}
                    className="bg-background/80 text-foreground flex size-11 items-center justify-center rounded-full"
                >
                    <XIcon className="size-5" aria-hidden="true" />
                </button>
            </div>
            <button
                type="button"
                aria-label={t('common.close')}
                onClick={onClose}
                className="flex min-h-0 flex-1 items-center justify-center p-2"
            >
                <img
                    src={preview.url}
                    alt={preview.title}
                    referrerPolicy="no-referrer"
                    className="max-h-full max-w-full object-contain"
                />
            </button>
        </div>
    );
}
