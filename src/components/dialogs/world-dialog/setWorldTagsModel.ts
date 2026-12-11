import type { WorldTagsUpdateInput } from '@/platform/tauri/bindings';

/**
 * 设置世界标签的纯模型（旧版 `SetWorldTagsDialog.vue` 的表单 ↔ 命令入参）。
 *
 * 旧版语义逐条保留：
 * - 作者标签：逗号分隔文本（`author_tag_` 前缀由后端加）；
 * - 内容标签：五个勾选框（horror / gore / violence / adult / sex）+ 隐藏的
 *   `content_*` 文本（保存时只回传自定义内容标签）；
 * - 能力勾选：`debug_allowed`、`feature_avatar_scaling_disabled`、
 *   `feature_focus_view_disabled`，以及 emoji / stickers / pedestals / prints /
 *   drones / props / thirdPerson（勾选 = 未禁用，未勾选 = 加 `feature_*_disabled`）；
 * - `propMovement`：未勾选 = `disabledPropAbilities` 里加 `player_movement`。
 *
 * 与旧版的两处差异（都只为配合后端新的合成规则）：
 * - 旧版用 `unshift` 把作者 / 内容标签倒序写回（读时也倒序，抵消后恰好保序），
 *   这里直接按原顺序提交，后端保序；
 * - 未知标签 / 未知 prop ability 由后端按 `existingTags` /
 *   `existingDisabledPropAbilities` 原样保留，前端只负责把表单值传过去。
 */

const AUTHOR_TAG_PREFIX = 'author_tag_';
const CONTENT_TAG_PREFIX = 'content_';
const PLAYER_MOVEMENT_PROP_ABILITY = 'player_movement';

export type WorldTagsDraft = {
    authorTags: string;
    contentTags: string;
    debugAllowed: boolean;
    avatarScalingDisabled: boolean;
    focusViewDisabled: boolean;
    contentHorror: boolean;
    contentGore: boolean;
    contentViolence: boolean;
    contentAdult: boolean;
    contentSex: boolean;
    emoji: boolean;
    stickers: boolean;
    pedestals: boolean;
    prints: boolean;
    drones: boolean;
    props: boolean;
    thirdPerson: boolean;
    propMovement: boolean;
};

export const WORLD_CONTENT_TAG_FIELDS = [
    {
        field: 'contentHorror',
        tag: 'content_horror',
        labelKey: 'dialog.world.tags.content_horror'
    },
    {
        field: 'contentGore',
        tag: 'content_gore',
        labelKey: 'dialog.world.tags.content_gore'
    },
    {
        field: 'contentViolence',
        tag: 'content_violence',
        labelKey: 'dialog.world.tags.content_violence'
    },
    {
        field: 'contentAdult',
        tag: 'content_adult',
        labelKey: 'dialog.world.tags.content_adult'
    },
    {
        field: 'contentSex',
        tag: 'content_sex',
        labelKey: 'dialog.world.tags.content_sex'
    }
] as const satisfies readonly {
    field: keyof WorldTagsDraft;
    tag: string;
    labelKey: string;
}[];

export type WorldContentTagField =
    (typeof WORLD_CONTENT_TAG_FIELDS)[number]['field'];

/** 「默认内容设置」勾选框（勾选 = 能力可用；未勾选 = `feature_*_disabled`）。 */
export const WORLD_DEFAULT_CONTENT_FIELDS = [
    { field: 'emoji', labelKey: 'dialog.gallery_icons.emoji' },
    { field: 'stickers', labelKey: 'dialog.gallery_icons.stickers' },
    { field: 'pedestals', labelKey: 'dialog.world.tags.pedestals' },
    { field: 'prints', labelKey: 'dialog.gallery_icons.prints' },
    { field: 'drones', labelKey: 'dialog.inventory.drones' },
    { field: 'props', labelKey: 'dialog.inventory.items' }
] as const satisfies readonly {
    field: keyof WorldTagsDraft;
    labelKey: string;
}[];

export type WorldDefaultContentField =
    (typeof WORLD_DEFAULT_CONTENT_FIELDS)[number]['field'];

const DEFAULT_CONTENT_DISABLED_TAGS: Record<WorldDefaultContentField, string> =
    {
        emoji: 'feature_emoji_disabled',
        stickers: 'feature_stickers_disabled',
        pedestals: 'feature_pedestals_disabled',
        prints: 'feature_prints_disabled',
        drones: 'feature_drones_disabled',
        props: 'feature_props_disabled'
    };

const THIRD_PERSON_DISABLED_TAG = 'feature_third_person_view_disabled';

function normalizeTagList(values: readonly string[] | null | undefined) {
    return (Array.isArray(values) ? values : []).map((value) => String(value));
}

/** 旧版 `showSetWorldTagsDialog()`：从已加载的世界派生表单初值。 */
export function createWorldTagsDraft(
    tags: readonly string[] | null | undefined,
    disabledPropAbilities: readonly string[] | null | undefined
): WorldTagsDraft {
    const values = normalizeTagList(tags);
    const disabledAbilities = normalizeTagList(disabledPropAbilities);
    const authorTags: string[] = [];
    const contentTags: string[] = [];

    const draft: WorldTagsDraft = {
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
        propMovement: !disabledAbilities.includes(PLAYER_MOVEMENT_PROP_ABILITY)
    };

    for (const tag of values) {
        if (tag.startsWith(AUTHOR_TAG_PREFIX)) {
            authorTags.push(tag.slice(AUTHOR_TAG_PREFIX.length));
        }
        if (tag.startsWith(CONTENT_TAG_PREFIX)) {
            contentTags.push(tag.slice(CONTENT_TAG_PREFIX.length));
        }
        switch (tag) {
            case 'content_horror':
                draft.contentHorror = true;
                break;
            case 'content_gore':
                draft.contentGore = true;
                break;
            case 'content_violence':
                draft.contentViolence = true;
                break;
            case 'content_adult':
                draft.contentAdult = true;
                break;
            case 'content_sex':
                draft.contentSex = true;
                break;
            case 'debug_allowed':
                draft.debugAllowed = true;
                break;
            case 'feature_avatar_scaling_disabled':
                draft.avatarScalingDisabled = true;
                break;
            case 'feature_focus_view_disabled':
                draft.focusViewDisabled = true;
                break;
            case THIRD_PERSON_DISABLED_TAG:
                draft.thirdPerson = false;
                break;
            default:
                break;
        }
        for (const field of WORLD_DEFAULT_CONTENT_FIELDS) {
            if (DEFAULT_CONTENT_DISABLED_TAGS[field.field] === tag) {
                draft[field.field] = false;
            }
        }
    }

    draft.authorTags = authorTags.join(',');
    draft.contentTags = contentTags.join(',');
    return draft;
}

/** 表单 → `appVrchatWorldTagsSet` 入参（字段与后端 `deny_unknown_fields` 一一对应）。 */
export function buildWorldTagsUpdateInput({
    worldId,
    draft,
    existingTags,
    existingDisabledPropAbilities
}: {
    worldId: string;
    draft: WorldTagsDraft;
    existingTags: readonly string[] | null | undefined;
    existingDisabledPropAbilities: readonly string[] | null | undefined;
}): WorldTagsUpdateInput {
    return {
        worldId,
        existingTags: normalizeTagList(existingTags),
        existingDisabledPropAbilities: normalizeTagList(
            existingDisabledPropAbilities
        ),
        authorTags: draft.authorTags,
        contentTags: draft.contentTags,
        avatarScalingDisabled: draft.avatarScalingDisabled,
        focusViewDisabled: draft.focusViewDisabled,
        debugAllowed: draft.debugAllowed,
        contentHorror: draft.contentHorror,
        contentGore: draft.contentGore,
        contentViolence: draft.contentViolence,
        contentAdult: draft.contentAdult,
        contentSex: draft.contentSex,
        emoji: draft.emoji,
        stickers: draft.stickers,
        pedestals: draft.pedestals,
        prints: draft.prints,
        drones: draft.drones,
        props: draft.props,
        thirdPerson: draft.thirdPerson,
        propMovement: draft.propMovement
    };
}
