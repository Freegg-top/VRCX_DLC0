import { describe, expect, it } from 'vitest';

import {
    buildWorldTagsUpdateInput,
    createWorldTagsDraft
} from './setWorldTagsModel';

const EXISTING_TAGS = [
    'author_tag_alpha',
    'author_tag_beta',
    'content_horror',
    'content_custom',
    'debug_allowed',
    'feature_avatar_scaling_disabled',
    'feature_focus_view_disabled',
    'feature_emoji_disabled',
    'feature_stickers_disabled',
    'feature_pedestals_disabled',
    'feature_prints_disabled',
    'feature_drones_disabled',
    'feature_props_disabled',
    'feature_third_person_view_disabled',
    'system_approved'
];

describe('setWorldTagsModel', () => {
    it('derives the form from the loaded world like the old dialog', () => {
        const draft = createWorldTagsDraft(EXISTING_TAGS, [
            'player_movement',
            'unknown_ability'
        ]);

        expect(draft).toEqual({
            authorTags: 'alpha,beta',
            contentTags: 'horror,custom',
            debugAllowed: true,
            avatarScalingDisabled: true,
            focusViewDisabled: true,
            contentHorror: true,
            contentGore: false,
            contentViolence: false,
            contentAdult: false,
            contentSex: false,
            emoji: false,
            stickers: false,
            pedestals: false,
            prints: false,
            drones: false,
            props: false,
            thirdPerson: false,
            propMovement: false
        });
    });

    it('defaults every capability to enabled for a world without tags', () => {
        const draft = createWorldTagsDraft([], []);

        expect(draft).toEqual({
            authorTags: '',
            contentTags: '',
            debugAllowed: false,
            avatarScalingDisabled: false,
            focusViewDisabled: false,
            contentHorror: false,
            contentGore: false,
            contentViolence: false,
            contentAdult: false,
            contentSex: false,
            emoji: true,
            stickers: true,
            pedestals: true,
            prints: true,
            drones: true,
            props: true,
            thirdPerson: true,
            propMovement: true
        });
    });

    it('tolerates missing tag lists', () => {
        const draft = createWorldTagsDraft(null, undefined);

        expect(draft.authorTags).toBe('');
        expect(draft.propMovement).toBe(true);
    });

    it('maps the form to the command input without extra fields', () => {
        const draft = createWorldTagsDraft(EXISTING_TAGS, ['player_movement']);
        const input = buildWorldTagsUpdateInput({
            worldId: 'wrld_test',
            draft: {
                ...draft,
                authorTags: 'alpha,beta,gamma',
                contentTags: 'horror,custom',
                debugAllowed: false,
                propMovement: true
            },
            existingTags: EXISTING_TAGS,
            existingDisabledPropAbilities: [
                'player_movement',
                'unknown_ability'
            ]
        });

        expect(input).toEqual({
            worldId: 'wrld_test',
            existingTags: EXISTING_TAGS,
            existingDisabledPropAbilities: [
                'player_movement',
                'unknown_ability'
            ],
            authorTags: 'alpha,beta,gamma',
            contentTags: 'horror,custom',
            avatarScalingDisabled: true,
            focusViewDisabled: true,
            debugAllowed: false,
            contentHorror: true,
            contentGore: false,
            contentViolence: false,
            contentAdult: false,
            contentSex: false,
            emoji: false,
            stickers: false,
            pedestals: false,
            prints: false,
            drones: false,
            props: false,
            thirdPerson: false,
            propMovement: true
        });
        expect(Object.keys(input).sort()).toEqual(
            [
                'authorTags',
                'avatarScalingDisabled',
                'contentAdult',
                'contentGore',
                'contentHorror',
                'contentSex',
                'contentTags',
                'contentViolence',
                'debugAllowed',
                'drones',
                'emoji',
                'existingDisabledPropAbilities',
                'existingTags',
                'focusViewDisabled',
                'pedestals',
                'prints',
                'propMovement',
                'props',
                'stickers',
                'thirdPerson',
                'worldId'
            ].sort()
        );
    });
});
