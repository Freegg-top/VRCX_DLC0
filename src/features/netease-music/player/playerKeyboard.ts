// 网易云页面范围内的播放快捷键。
//
// 不注册全局快捷键：页面根元素上挂 `onKeyDown={onPlayerKeyDown}` 即可，
// 焦点离开网易云页面就不会触发。
//
//   空格                播放 / 暂停（焦点在输入框、按钮等控件上时不抢）
//   Ctrl/Cmd + →       下一首
//   Ctrl/Cmd + ←       上一首

import { useNeteasePlayer } from './neteasePlayerStore';

/**
 * 处理函数只依赖这几个字段，React 的合成事件和原生事件都满足，
 * 所以既能写成 `onKeyDown={onPlayerKeyDown}`，也能直接传给 `addEventListener`。
 */
export type PlayerKeyDownEvent = {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    repeat?: boolean;
    target: EventTarget | null;
    preventDefault(): void;
};

/** 这些类型的 input 上空格 / 方向键没有文本含义，可以照常处理。 */
const NON_TEXT_INPUT_TYPES = new Set([
    'button',
    'checkbox',
    'radio',
    'range',
    'submit',
    'reset',
    'file',
    'image',
    'color'
]);

/** 焦点在文本输入里：空格、方向键都有原生含义，不抢。 */
function isTextEntry(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) {
        return false;
    }
    if (target instanceof HTMLTextAreaElement || target.isContentEditable) {
        return true;
    }
    if (target instanceof HTMLInputElement) {
        return !NON_TEXT_INPUT_TYPES.has(target.type);
    }
    return false;
}

/** 焦点在按钮等控件上：空格会触发它自己的点击，不抢。 */
function isControl(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) {
        return false;
    }
    return (
        target.closest(
            'input, textarea, select, button, a[href], [role="button"], [role="slider"], [role="switch"], [role="checkbox"], [role="radio"], [role="menuitem"], [role="tab"], [contenteditable="true"]'
        ) !== null
    );
}

/** 焦点在滑杆上：方向键是调值，不抢。 */
function isSlider(target: EventTarget | null): boolean {
    return (
        target instanceof Element && target.closest('[role="slider"]') !== null
    );
}

export function onPlayerKeyDown(event: PlayerKeyDownEvent): void {
    if (event.altKey) {
        return;
    }
    if (event.ctrlKey || event.metaKey) {
        // 文本输入里 Ctrl + 方向键是按词移动光标；滑杆上方向键是调值
        if (isTextEntry(event.target) || isSlider(event.target)) {
            return;
        }
        if (event.key === 'ArrowRight') {
            event.preventDefault();
            useNeteasePlayer.getState().playNext();
        } else if (event.key === 'ArrowLeft') {
            event.preventDefault();
            useNeteasePlayer.getState().playPrevious();
        }
        return;
    }
    if (event.key !== ' ' && event.key !== 'Spacebar') {
        return;
    }
    // 按住空格会连续触发，只认第一次
    if (event.repeat) {
        return;
    }
    if (isTextEntry(event.target) || isControl(event.target)) {
        return;
    }
    event.preventDefault();
    useNeteasePlayer.getState().togglePlay();
}
