import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** `DialogHost` 里 `DialogContent` 实际渲染出来的元素（base-ui Popup，`role="dialog"`）。 */
const DIALOG_CONTENT_SELECTOR = '[data-slot="dialog-content"]';

/**
 * 个性资料装扮背景层：铺满**整个资料对话框**（到圆角边缘为止），放在内容下面。
 *
 * 资料页内容自己还有一圈内边距 + 圆角外框（`DialogHost` 的 `DialogContent`），
 * 把层挂在页面内部那层盒子上只会盖住中间一块方形区域，四周会露出一圈对话框底色。
 * 所以这里把层 `createPortal` 到对话框内容元素里：
 * - 对话框内容是 `fixed` + `z-50`（定位元素 + 层叠上下文），层的 `absolute inset-0`
 *   相对它的内边距框铺满，`-z-10` 落在对话框底色之上、所有内容之下；
 * - 对话框的圆角 + `overflow-hidden` 负责把层裁到圆角边缘。
 *
 * 找不到对话框内容元素时（单测 / jsdom / 别的宿主）退回「渲染在页面内」的旧行为，
 * 背景不会消失。
 */
export function UserDialogProfileBackgroundLayer({
    style
}: {
    style?: CSSProperties;
}) {
    const layerRef = useRef<HTMLDivElement>(null);
    const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

    useLayoutEffect(() => {
        const node = layerRef.current;
        if (!style || !node) {
            setPortalTarget(null);
            return;
        }
        // 从层自身往上找最近的对话框内容元素（层已经在里面时找到的还是同一个）。
        setPortalTarget(node.closest<HTMLElement>(DIALOG_CONTENT_SELECTOR));
    }, [style]);

    if (!style) {
        return null;
    }

    const layer = (
        <div
            ref={layerRef}
            aria-hidden="true"
            data-slot="user-dialog-profile-background"
            className="pointer-events-none absolute inset-0 -z-10"
            style={style}
        />
    );

    return portalTarget ? createPortal(layer, portalTarget) : layer;
}
