import { INSTANCE_ANNOUNCEMENT_IMAGE_MAX_BYTES } from './instanceAnnouncementModel';

/**
 * 公告配图上传（浏览器文件 → 原始 base64）。
 *
 * 后端 `app__vrchat_media_gallery_image_upload` 直接 `B64.decode(image_data)`，
 * 所以必须给**不带 data: 前缀**的原始 base64（旧版是 readAsBinaryString + btoa）。
 */

export type AnnouncementImageFileCheck = 'ok' | 'not-image' | 'too-large';

export function checkAnnouncementImageFile(file: {
    type?: string;
    size?: number;
}): AnnouncementImageFileCheck {
    if (!/^image\//i.test(String(file.type || ''))) {
        return 'not-image';
    }
    if ((file.size ?? 0) >= INSTANCE_ANNOUNCEMENT_IMAGE_MAX_BYTES) {
        return 'too-large';
    }
    return 'ok';
}

export function readFileAsBase64(file: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => {
            reject(reader.error ?? new Error('Failed to read image file.'));
        };
        reader.onload = () => {
            const result =
                typeof reader.result === 'string' ? reader.result : '';
            const separator = result.indexOf(',');
            if (separator < 0) {
                reject(new Error('Failed to read image file.'));
                return;
            }
            resolve(result.slice(separator + 1));
        };
        reader.readAsDataURL(file);
    });
}
