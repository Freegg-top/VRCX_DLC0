// 播放器快捷键用到的小判断：点播播放器（`BiliPlayer`）与直播播放器（`LivePlayer`）共用。

/** 焦点在输入框里：快捷键不抢。 */
export function isTextEntry(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) {
        return false;
    }
    if (target instanceof HTMLTextAreaElement || target.isContentEditable) {
        return true;
    }
    if (target instanceof HTMLInputElement) {
        return ![
            'button',
            'checkbox',
            'radio',
            'range',
            'submit',
            'reset'
        ].includes(target.type);
    }
    return false;
}

/**
 * 方向键 / 空格对这些控件有原生含义（滑杆调值、开关切换、分段控件里移动焦点），不抢。
 */
export function isValueControl(target: EventTarget | null): boolean {
    return (
        target instanceof Element &&
        target.closest(
            'input, textarea, select, [role="slider"], [role="switch"], [role="checkbox"], [role="radio"], [role="menuitem"], [data-slot="toggle-group"]'
        ) !== null
    );
}

/** 元素是否由键盘获得焦点（鼠标点出来的焦点不算）。 */
export function isKeyboardFocused(element: Element | null): boolean {
    if (!(element instanceof HTMLElement)) {
        return false;
    }
    try {
        return element.matches(':focus-visible');
    } catch {
        return false;
    }
}
