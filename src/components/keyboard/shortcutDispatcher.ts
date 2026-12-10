import { useEffect, useEffectEvent } from 'react';

import {
    SHORTCUT_DIGIT_RANGE_KEY,
    SHORTCUT_REGISTRY,
    type GlobalShortcutDefinition,
    type GlobalShortcutId,
    type ShortcutModifier
} from '@/shared/keyboard/shortcutRegistry';

import { isImeComposing, isTextEntryTarget } from './keyboardShortcutGuards';

type ShortcutHandler = (event: KeyboardEvent) => void;

type RegisteredGlobalShortcut = GlobalShortcutDefinition & {
    id: GlobalShortcutId;
};

const GLOBAL_SHORTCUTS: readonly RegisteredGlobalShortcut[] =
    SHORTCUT_REGISTRY.filter(
        (
            definition
        ): definition is Extract<
            (typeof SHORTCUT_REGISTRY)[number],
            { scope: 'global' }
        > => definition.scope === 'global'
    );

const shortcutHandlers = new Map<GlobalShortcutId, ShortcutHandler[]>();

export function registerShortcutHandler(
    id: GlobalShortcutId,
    handler: ShortcutHandler
) {
    const stack = shortcutHandlers.get(id) ?? [];
    stack.push(handler);
    shortcutHandlers.set(id, stack);
    return () => {
        const current = shortcutHandlers.get(id);
        const index = current?.lastIndexOf(handler) ?? -1;
        if (!current || index < 0) {
            return;
        }
        current.splice(index, 1);
        if (current.length === 0) {
            shortcutHandlers.delete(id);
        }
    };
}

export function useShortcutHandler(
    id: GlobalShortcutId,
    handler: ShortcutHandler,
    enabled = true
) {
    const onShortcut = useEffectEvent(handler);
    useEffect(() => {
        if (!enabled) {
            return undefined;
        }
        return registerShortcutHandler(id, (event) => onShortcut(event));
    }, [enabled, id]);
}

export function hasPrimaryModifier(
    event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey'>,
    isMacHost: boolean
) {
    return isMacHost ? event.metaKey : event.ctrlKey || event.metaKey;
}

function matchesModifier(
    definition: RegisteredGlobalShortcut,
    modifier: ShortcutModifier,
    pressed: boolean
) {
    return (
        definition.ignoredModifiers?.includes(modifier) === true ||
        pressed === definition.keys.includes(modifier)
    );
}

function matchesKey(
    token: string,
    event: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey'>
) {
    if (token === SHORTCUT_DIGIT_RANGE_KEY) {
        return (
            /^[1-9]$/.test(event.key) ||
            // Shift 按下时 event.key 变成符号（!@#…），只能靠物理键位匹配。
            (event.shiftKey && /^Digit[1-9]$/.test(event.code ?? ''))
        );
    }
    if (token !== 'Mod' && /^[0-9]$/.test(token)) {
        // 同理：Shift+0 的 event.key 是 ')'，用物理键位兜底。
        return (
            event.key === token ||
            (event.shiftKey && event.code === `Digit${token}`)
        );
    }
    return token !== 'Mod' && event.key.toLowerCase() === token.toLowerCase();
}

/** 取数字键序号（1..9 / 0）；兼容 Shift 修饰下的符号键与数字小键盘。 */
export function resolveShortcutDigit(
    event: Pick<KeyboardEvent, 'key' | 'code'>
): number | null {
    const codeMatch = /^(?:Digit|Numpad)([0-9])$/.exec(event.code ?? '');
    if (codeMatch) {
        return Number(codeMatch[1]);
    }
    return /^[0-9]$/.test(event.key) ? Number(event.key) : null;
}

export function findGlobalShortcut(event: KeyboardEvent, isMacHost: boolean) {
    if (!hasPrimaryModifier(event, isMacHost)) {
        return undefined;
    }
    return GLOBAL_SHORTCUTS.find((definition) => {
        const token = definition.keys.at(-1);
        return (
            token !== undefined &&
            matchesKey(token, event) &&
            matchesModifier(definition, 'Shift', event.shiftKey) &&
            matchesModifier(definition, 'Alt', event.altKey)
        );
    });
}

export function dispatchGlobalShortcut(
    event: KeyboardEvent,
    isMacHost: boolean
) {
    if (isImeComposing(event)) {
        return;
    }
    const definition = findGlobalShortcut(event, isMacHost);
    if (!definition) {
        return;
    }

    const handledElsewhere = event.defaultPrevented;
    if (definition.alwaysPreventDefault) {
        event.preventDefault();
    }
    if (
        handledElsewhere ||
        (definition.allowRepeat === false && event.repeat) ||
        (!definition.allowInTextEntry && isTextEntryTarget(event.target))
    ) {
        return;
    }

    const handler = shortcutHandlers.get(definition.id)?.at(-1);
    if (!handler) {
        return;
    }
    event.preventDefault();
    handler(event);
}
