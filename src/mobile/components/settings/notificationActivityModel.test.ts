import { describe, expect, it } from 'vitest';

import type { ActivityTypeDefinition } from '../../bindings';
import {
    activityTypeLabelKey,
    groupActivityDefinitions,
    isActivityScopeLocked,
    needsFavoritesScopeNote,
    patchActivityScope,
    resolveActivityRule,
    selectableActivityScopes
} from './notificationActivityModel';

function definition(
    overrides: Partial<ActivityTypeDefinition> = {}
): ActivityTypeDefinition {
    return {
        key: 'invite',
        category: 'actionRequired',
        allowedScopes: [
            'off',
            'on',
            'friends',
            'selectedFavorites',
            'allFavorites'
        ],
        wristDefaultScope: 'friends',
        alertDefaultScope: 'friends',
        desktopDefaultScope: 'friends',
        ttsDefaultScope: 'friends',
        widgetDefaultScope: 'friends',
        aliases: [],
        ...overrides
    };
}

describe('activityTypeLabelKey', () => {
    it('replaces dots so i18next does not treat them as path separators', () => {
        expect(activityTypeLabelKey('group.queueReady')).toBe(
            'settings.notifications_activity_types.group_queueReady'
        );
        expect(activityTypeLabelKey('Online')).toBe(
            'settings.notifications_activity_types.Online'
        );
    });
});

describe('selectableActivityScopes', () => {
    it('never offers the scope whose groups can only be picked on the desktop', () => {
        expect(selectableActivityScopes(definition())).toEqual([
            'off',
            'on',
            'friends',
            'allFavorites'
        ]);
    });
});

describe('resolveActivityRule / isActivityScopeLocked', () => {
    it('reads the canonical key first, then the aliases', () => {
        const profile = {
            version: 1,
            types: {
                Avatar: { scope: 'friends' as const, favoriteGroupKeys: 'all' }
            }
        };
        const avatar = definition({ key: 'AvatarChange', aliases: ['Avatar'] });
        expect(resolveActivityRule(profile, avatar).scope).toBe('friends');
    });

    it('falls back to off when nothing is saved', () => {
        expect(resolveActivityRule(null, definition()).scope).toBe('off');
    });

    it('marks a saved selectedFavorites rule as locked', () => {
        const profile = {
            version: 1,
            types: {
                invite: {
                    scope: 'selectedFavorites' as const,
                    favoriteGroupKeys: ['fav-a']
                }
            }
        };
        expect(isActivityScopeLocked(profile, definition())).toBe(true);
        expect(isActivityScopeLocked(null, definition())).toBe(false);
    });
});

describe('patchActivityScope', () => {
    it('changes one type and keeps every other rule untouched', () => {
        const profile = {
            version: 1,
            types: {
                invite: {
                    scope: 'friends' as const,
                    favoriteGroupKeys: ['fav-a']
                },
                Online: {
                    scope: 'allFavorites' as const,
                    favoriteGroupKeys: 'all'
                }
            }
        };
        const next = patchActivityScope(
            profile,
            definition({ key: 'Online', category: 'favoriteMovement' }),
            'friends'
        );
        expect(next.version).toBe(1);
        expect(next.types.invite).toEqual({
            scope: 'friends',
            favoriteGroupKeys: ['fav-a']
        });
        expect(next.types.Online).toEqual({
            scope: 'friends',
            favoriteGroupKeys: 'all'
        });
        // 不改原对象。
        expect(profile.types.Online.scope).toBe('allFavorites');
    });
});

describe('groupActivityDefinitions', () => {
    it('groups by category in the fixed order', () => {
        const groups = groupActivityDefinitions([
            definition({ key: 'Online', category: 'favoriteMovement' }),
            definition({ key: 'invite', category: 'actionRequired' })
        ]);
        expect(groups.map((group) => group.category)).toEqual([
            'actionRequired',
            'favoriteMovement'
        ]);
        expect(groups[1].definitions.map((entry) => entry.key)).toEqual([
            'Online'
        ]);
    });
});

describe('needsFavoritesScopeNote', () => {
    it('asks for the note next to friend online / offline', () => {
        expect(needsFavoritesScopeNote('Online')).toBe(true);
        expect(needsFavoritesScopeNote('Offline')).toBe(true);
        expect(needsFavoritesScopeNote('GPS')).toBe(false);
    });
});
