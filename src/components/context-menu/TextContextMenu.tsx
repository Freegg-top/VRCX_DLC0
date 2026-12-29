import {
    Fragment,
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { copyTextToClipboard } from '@/services/clipboardService';
import { getClipboardText } from '@/services/shellIntegrationService';
import { toast } from '@/services/toastService';

type TextControl = HTMLInputElement | HTMLTextAreaElement;

/** 右键那一刻记下来的现场：菜单打开期间控件的选区要靠它还原。 */
type MenuRequest = {
    x: number;
    y: number;
    selectedText: string;
    control: TextControl | null;
    editableHost: HTMLElement | null;
    selectionStart: number | null;
    selectionEnd: number | null;
    range: Range | null;
    isPassword: boolean;
};

type MenuItem = {
    key: 'copy' | 'cut' | 'paste' | 'quick-search' | 'select-all';
    label: string;
    disabled: boolean;
    run: () => void;
};

/** 这些 type 的 input 不接受文字输入，右键不该被我们接管。 */
const NON_TEXT_INPUT_TYPES = new Set([
    'button',
    'checkbox',
    'color',
    'file',
    'hidden',
    'image',
    'radio',
    'range',
    'reset',
    'submit'
]);

/**
 * 页面里已有的菜单 / 下拉 / 选择器浮层：目标落在里面就不插手，让它们自己的逻辑生效。
 * 普通对话框（dialog / sheet / popover）不在名单里 —— 那里的输入框和选中文字照样接管。
 */
const EXISTING_MENU_SELECTOR = [
    '[data-slot="context-menu-content"]',
    '[data-slot="context-menu-sub-content"]',
    '[data-slot="dropdown-menu-content"]',
    '[data-slot="dropdown-menu-sub-content"]',
    '[data-slot="menu-positioner"]',
    '[data-slot="menubar-content"]',
    '[data-slot="select-content"]',
    '[data-slot="combobox-content"]',
    '[data-slot="text-input-context-menu"]',
    '[role="menu"]'
].join(', ');

/** 与其它右键菜单一致的避让：顶部让开标题栏，四周留一点边。 */
const VIEWPORT_PADDING = { top: 40, right: 8, bottom: 8, left: 8 };

// 外观与 src/ui/shadcn/context-menu.tsx 的内容区 / 菜单项保持一致：
// 那边是 base-ui 的封装（需要它自己的 Root / Positioner 上下文），这里只复用同一套样式类。
const MENU_CLASS =
    'dark text-popover-foreground ring-foreground/10 bg-popover/70 **:data-[slot$=-item]:focus:bg-foreground/10 **:data-[slot$=-item]:data-highlighted:bg-foreground/10 **:data-[slot$=-separator]:bg-foreground/5 relative z-50 min-w-36 overflow-x-hidden overflow-y-auto rounded-lg p-1 shadow-md ring-1 backdrop-blur-2xl backdrop-saturate-150 outline-none';

const ITEM_CLASS =
    "group/context-menu-item focus:bg-accent focus:text-accent-foreground relative flex cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 text-sm outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

const SEPARATOR_CLASS = 'bg-border -mx-1 my-1 h-px';

function findTextControl(target: Element): TextControl | null {
    const candidate = target.closest('input, textarea');
    if (candidate instanceof HTMLTextAreaElement) {
        return candidate;
    }
    if (
        candidate instanceof HTMLInputElement &&
        !NON_TEXT_INPUT_TYPES.has(candidate.type)
    ) {
        return candidate;
    }
    return null;
}

function findContentEditable(target: Element): HTMLElement | null {
    const candidate = target.closest('[contenteditable]');
    if (!(candidate instanceof HTMLElement)) {
        return null;
    }
    const value = candidate.getAttribute('contenteditable');
    if (value === null || value === 'false') {
        return null;
    }
    return candidate;
}

function readControlSelection(control: TextControl): {
    text: string;
    start: number | null;
    end: number | null;
} {
    try {
        const start = control.selectionStart;
        const end = control.selectionEnd;
        if (start === null || end === null) {
            return { text: '', start: null, end: null };
        }
        return { text: control.value.slice(start, end), start, end };
    } catch {
        // 某些 input type 不支持选区，读属性会抛。
        return { text: '', start: null, end: null };
    }
}

function readDocumentSelection(): { text: string; range: Range | null } {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) {
        return { text: '', range: null };
    }
    return {
        text: selection.toString(),
        range: selection.getRangeAt(0).cloneRange()
    };
}

/** 用原生 setter 改值：绕开 React 对 value 的接管，onChange 才收得到。 */
function setNativeValue(control: TextControl, value: string) {
    const prototype =
        control instanceof HTMLTextAreaElement
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
    if (descriptor?.set) {
        descriptor.set.call(control, value);
        return;
    }
    control.value = value;
}

function restoreControlSelection(
    control: TextControl,
    selectionStart: number | null,
    selectionEnd: number | null
) {
    control.focus({ preventScroll: true });
    try {
        if (selectionStart !== null && selectionEnd !== null) {
            control.setSelectionRange(selectionStart, selectionEnd);
        }
    } catch {
        // 不支持选区的 type：保持浏览器给的光标位置。
    }
}

function insertIntoControl(
    control: TextControl,
    text: string,
    selectionStart: number | null,
    selectionEnd: number | null
) {
    restoreControlSelection(control, selectionStart, selectionEnd);

    // 首选 execCommand：浏览器会自己处理撤销栈并派发 input 事件，React 的 onChange 正常触发。
    if (
        typeof document.execCommand === 'function' &&
        document.execCommand('insertText', false, text)
    ) {
        return;
    }

    const start = control.selectionStart ?? control.value.length;
    const end = control.selectionEnd ?? start;
    setNativeValue(
        control,
        control.value.slice(0, start) + text + control.value.slice(end)
    );
    control.dispatchEvent(new Event('input', { bubbles: true }));
    const caret = start + text.length;
    try {
        control.setSelectionRange(caret, caret);
    } catch {
        // 同上：能设就设，不能设就算了。
    }
}

/** 剪切：先复制，复制成功才删选区（复制失败时保留选区，什么都不动）。 */
async function cutSelection(
    control: TextControl,
    text: string,
    selectionStart: number | null,
    selectionEnd: number | null
) {
    const copied = await copyTextToClipboard(text);
    if (!copied) {
        return;
    }
    restoreControlSelection(control, selectionStart, selectionEnd);
    if (
        typeof document.execCommand === 'function' &&
        document.execCommand('delete')
    ) {
        return;
    }

    const start = control.selectionStart ?? selectionStart ?? 0;
    const end = control.selectionEnd ?? selectionEnd ?? start;
    setNativeValue(
        control,
        control.value.slice(0, start) + control.value.slice(end)
    );
    control.dispatchEvent(new Event('input', { bubbles: true }));
    try {
        control.setSelectionRange(start, start);
    } catch {
        // 同上。
    }
}

function insertIntoContentEditable(
    host: HTMLElement,
    text: string,
    range: Range | null
) {
    host.focus({ preventScroll: true });
    const selection = window.getSelection();
    if (selection) {
        selection.removeAllRanges();
        if (range) {
            selection.addRange(range);
        }
    }
    if (!selection || selection.rangeCount === 0) {
        host.append(document.createTextNode(text));
        host.dispatchEvent(new Event('input', { bubbles: true }));
        return;
    }

    const target = selection.getRangeAt(0);
    target.deleteContents();
    const node = document.createTextNode(text);
    target.insertNode(node);
    target.setStartAfter(node);
    target.collapse(true);
    selection.removeAllRanges();
    selection.addRange(target);
    host.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * 全局「文字右键菜单」：可编辑控件里右键，或者有文字选区时右键，弹出
 * 剪切 / 复制 / 粘贴 / 全选 / 快捷搜索。其它情况（页面自己的右键菜单、
 * 无选区的普通区域）一律不接管，保持 WebView 原本的行为。
 *
 * 打开时不抢焦点：焦点留在原控件上（否则会触发页面自己的 onBlur），
 * 键盘操作用 document 上的 keydown（capture）实现。
 */
export function TextContextMenu({
    onQuickSearch
}: {
    onQuickSearch: (text: string) => void;
}) {
    const { t } = useTranslation();
    const [request, setRequest] = useState<MenuRequest | null>(null);
    const [clipboardText, setClipboardText] = useState<string | null>(null);
    const [highlightedIndex, setHighlightedIndex] = useState(-1);
    const [position, setPosition] = useState({ left: 0, top: 0 });
    const menuRef = useRef<HTMLDivElement | null>(null);

    const close = useCallback(() => {
        setRequest(null);
        setHighlightedIndex(-1);
    }, []);

    useEffect(() => {
        function handleContextMenu(event: MouseEvent) {
            // 页面自己的右键菜单已经处理过（base-ui / 现有输入框菜单都会 preventDefault）。
            if (event.defaultPrevented) {
                return;
            }
            const target = event.target;
            if (!(target instanceof Element)) {
                return;
            }
            if (target.closest(EXISTING_MENU_SELECTOR)) {
                return;
            }

            const control = findTextControl(target);
            const editableHost = control ? null : findContentEditable(target);
            const isEditable =
                control !== null
                    ? !control.disabled && !control.readOnly
                    : editableHost !== null;

            let selectedText = '';
            let selectionStart: number | null = null;
            let selectionEnd: number | null = null;
            let range: Range | null = null;
            if (control) {
                const selection = readControlSelection(control);
                selectedText = selection.text;
                selectionStart = selection.start;
                selectionEnd = selection.end;
            } else {
                const selection = readDocumentSelection();
                selectedText = selection.text;
                range = selection.range;
            }

            const hasSelection = selectedText.trim().length > 0;
            if (!isEditable && !hasSelection) {
                return;
            }

            event.preventDefault();
            setHighlightedIndex(-1);
            setPosition({ left: event.clientX, top: event.clientY });
            setRequest({
                x: event.clientX,
                y: event.clientY,
                selectedText,
                control,
                editableHost,
                selectionStart,
                selectionEnd,
                range,
                isPassword:
                    control instanceof HTMLInputElement &&
                    control.type === 'password'
            });
        }

        document.addEventListener('contextmenu', handleContextMenu);
        return () => {
            document.removeEventListener('contextmenu', handleContextMenu);
        };
    }, []);

    // 打开期间读一次剪贴板：为空 / 读取失败时「粘贴」置灰。
    useEffect(() => {
        if (!request) {
            setClipboardText(null);
            return undefined;
        }
        let cancelled = false;
        setClipboardText(null);
        getClipboardText().then(
            (text) => {
                if (!cancelled) {
                    setClipboardText(text);
                }
            },
            () => {
                if (cancelled) {
                    return;
                }
                setClipboardText('');
                toast.add({
                    type: 'warning',
                    // 复用现成的「读取剪贴板失败」文案。
                    title: t('view.link_parse.paste_failed')
                });
            }
        );
        return () => {
            cancelled = true;
        };
    }, [request, t]);

    // 不超出窗口：先按鼠标位置摆，量到尺寸后再夹回视口。
    useLayoutEffect(() => {
        if (!request) {
            return;
        }
        const menu = menuRef.current;
        if (!menu) {
            return;
        }
        const rect = menu.getBoundingClientRect();
        setPosition({
            left: Math.max(
                VIEWPORT_PADDING.left,
                Math.min(
                    request.x,
                    window.innerWidth - rect.width - VIEWPORT_PADDING.right
                )
            ),
            top: Math.max(
                VIEWPORT_PADDING.top,
                Math.min(
                    request.y,
                    window.innerHeight - rect.height - VIEWPORT_PADDING.bottom
                )
            )
        });
    }, [request]);

    const items = useMemo<MenuItem[]>(() => {
        if (!request) {
            return [];
        }
        const control = request.control;
        const hasSelection = request.selectedText.trim().length > 0;
        // 密码框里的选区不外泄：复制 / 剪切 / 快捷搜索都置灰。
        const canCopy = hasSelection && !request.isPassword;
        const isEditable =
            control !== null
                ? !control.disabled && !control.readOnly
                : request.editableHost !== null;
        // 与标准 Input / Textarea 自带菜单保持一致：控件目标都列「粘贴」，
        // 不可编辑时置灰；普通文本选区没有控件，不列。
        const showPaste = control !== null || request.editableHost !== null;

        const list: MenuItem[] = [];
        if (control) {
            list.push({
                key: 'cut',
                label: t('common.actions.cut'),
                disabled: !isEditable || !canCopy,
                run: () => {
                    close();
                    void cutSelection(
                        control,
                        request.selectedText,
                        request.selectionStart,
                        request.selectionEnd
                    );
                }
            });
        }
        list.push({
            key: 'copy',
            label: t('common.actions.copy'),
            disabled: !canCopy,
            run: () => {
                close();
                void copyTextToClipboard(request.selectedText);
            }
        });
        if (showPaste) {
            list.push({
                key: 'paste',
                label: t('common.actions.paste'),
                disabled: !isEditable || !clipboardText,
                run: () => {
                    const text = clipboardText;
                    close();
                    if (!text) {
                        return;
                    }
                    if (control) {
                        insertIntoControl(
                            control,
                            text,
                            request.selectionStart,
                            request.selectionEnd
                        );
                        return;
                    }
                    if (request.editableHost) {
                        insertIntoContentEditable(
                            request.editableHost,
                            text,
                            request.range
                        );
                    }
                }
            });
        }
        if (control) {
            list.push({
                key: 'select-all',
                label: t('common.actions.select_all'),
                disabled: !control.value,
                run: () => {
                    close();
                    control.focus({ preventScroll: true });
                    control.select();
                }
            });
        }
        list.push({
            key: 'quick-search',
            label: t('context_menu.quick_search'),
            disabled: !canCopy,
            run: () => {
                const text = request.selectedText.trim();
                close();
                onQuickSearch(text);
            }
        });
        return list;
    }, [clipboardText, close, onQuickSearch, request, t]);

    // 键盘操作走 document（capture）：菜单不抢焦点，焦点还在原控件上。
    useEffect(() => {
        if (!request) {
            return undefined;
        }
        function enabledIndexes() {
            return items
                .map((item, index) => (item.disabled ? -1 : index))
                .filter((index) => index >= 0);
        }
        function moveHighlight(step: number) {
            const enabled = enabledIndexes();
            setHighlightedIndex((current) => {
                if (enabled.length === 0) {
                    return -1;
                }
                if (current < 0) {
                    return step > 0 ? enabled[0] : enabled[enabled.length - 1];
                }
                const next = enabled.indexOf(current) + step;
                if (next < 0) {
                    return enabled[enabled.length - 1];
                }
                if (next >= enabled.length) {
                    return enabled[0];
                }
                return enabled[next];
            });
        }
        function handlePointerDown(event: Event) {
            if (
                event.target instanceof Node &&
                menuRef.current?.contains(event.target)
            ) {
                return;
            }
            close();
        }
        function handleKeyDown(event: KeyboardEvent) {
            if (event.key === 'Escape' || event.key === 'Tab') {
                // 菜单自己吃掉 Esc，别让外层对话框跟着关。
                if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                }
                close();
                return;
            }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                event.stopPropagation();
                moveHighlight(event.key === 'ArrowDown' ? 1 : -1);
                return;
            }
            if (event.key === 'Home' || event.key === 'End') {
                event.preventDefault();
                event.stopPropagation();
                const enabled = enabledIndexes();
                if (enabled.length > 0) {
                    setHighlightedIndex(
                        event.key === 'Home'
                            ? enabled[0]
                            : enabled[enabled.length - 1]
                    );
                }
                return;
            }
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.stopPropagation();
                const item = items[highlightedIndex];
                if (item && !item.disabled) {
                    item.run();
                }
            }
        }
        document.addEventListener('pointerdown', handlePointerDown, true);
        document.addEventListener('mousedown', handlePointerDown, true);
        document.addEventListener('keydown', handleKeyDown, true);
        document.addEventListener('scroll', handlePointerDown, true);
        window.addEventListener('resize', handlePointerDown);
        window.addEventListener('blur', handlePointerDown);
        return () => {
            document.removeEventListener(
                'pointerdown',
                handlePointerDown,
                true
            );
            document.removeEventListener('mousedown', handlePointerDown, true);
            document.removeEventListener('keydown', handleKeyDown, true);
            document.removeEventListener('scroll', handlePointerDown, true);
            window.removeEventListener('resize', handlePointerDown);
            window.removeEventListener('blur', handlePointerDown);
        };
    }, [close, highlightedIndex, items, request]);

    if (!request) {
        return null;
    }

    return createPortal(
        <div
            ref={menuRef}
            role="menu"
            tabIndex={-1}
            data-slot="context-menu-content"
            data-open=""
            className={cn(MENU_CLASS, 'fixed')}
            style={position}
            // 点菜单不抢焦点：焦点留在原控件上。
            onMouseDown={(event) => event.preventDefault()}
            onContextMenu={(event) => event.preventDefault()}
        >
            {items.map((item, index) => (
                <Fragment key={item.key}>
                    {item.key === 'quick-search' ? (
                        // 纯装饰的分隔线：样式走 data-slot，不占读屏语义。
                        <div
                            aria-hidden="true"
                            data-slot="context-menu-separator"
                            className={SEPARATOR_CLASS}
                        />
                    ) : null}
                    <button
                        type="button"
                        role="menuitem"
                        data-slot="context-menu-item"
                        data-variant="default"
                        data-disabled={item.disabled ? '' : undefined}
                        data-highlighted={
                            highlightedIndex === index ? '' : undefined
                        }
                        aria-disabled={item.disabled ? true : undefined}
                        disabled={item.disabled}
                        tabIndex={-1}
                        className={cn(ITEM_CLASS, 'w-full text-left')}
                        onPointerEnter={() => {
                            if (!item.disabled) {
                                setHighlightedIndex(index);
                            }
                        }}
                        onClick={() => {
                            if (!item.disabled) {
                                item.run();
                            }
                        }}
                    >
                        {item.label}
                    </button>
                </Fragment>
            ))}
        </div>,
        document.body
    );
}
