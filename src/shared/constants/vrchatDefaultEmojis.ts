const EMOJI_NAME_KEY_PREFIX = 'view.emoji_names.';

/**
 * VRChat 默认表情目录。
 *
 * `name` 是发给 VRChat 的标识来源（`defaultEmojiId` 由它推导出 `default_*` id），
 * **不能改**；`nameKey` 是显示名对应的文案键（`view.emoji_names.*`），界面按当前
 * 语言翻译后再显示。
 */
const defaultEmojiCatalog = Object.freeze([
    { name: 'Angry', nameKey: 'angry', previewFile: 'Angry.webp' },
    { name: 'Blushing', nameKey: 'blushing', previewFile: 'Blush.webp' },
    { name: 'Crying', nameKey: 'crying', previewFile: 'Crying.webp' },
    { name: 'Frown', nameKey: 'frown', previewFile: 'Frown.webp' },
    { name: 'Hand Wave', nameKey: 'hand_wave', previewFile: 'Handwave.webp' },
    {
        name: 'Hang Ten',
        nameKey: 'hang_ten',
        previewFile: 'Summer_Hangten.webp'
    },
    { name: 'In Love', nameKey: 'in_love', previewFile: 'Inlove.webp' },
    {
        name: 'Jack O Lantern',
        nameKey: 'jack_o_lantern',
        previewFile: 'Fall_Jackolantern.webp'
    },
    { name: 'Kiss', nameKey: 'kiss', previewFile: 'Kiss.webp' },
    { name: 'Laugh', nameKey: 'laugh', previewFile: 'Laugh.webp' },
    { name: 'Skull', nameKey: 'skull', previewFile: 'Fall_Skull.webp' },
    { name: 'Smile', nameKey: 'smile', previewFile: 'Smile.webp' },
    {
        name: 'Spooky Ghost',
        nameKey: 'spooky_ghost',
        previewFile: 'Fall_Ghost.webp'
    },
    { name: 'Stoic', nameKey: 'stoic', previewFile: 'Stoic.webp' },
    {
        name: 'Sunglasses',
        nameKey: 'sunglasses',
        previewFile: 'Sunglasses.webp'
    },
    { name: 'Thinking', nameKey: 'thinking', previewFile: 'Thinking.webp' },
    {
        name: 'Thumbs Down',
        nameKey: 'thumbs_down',
        previewFile: 'Dislike.webp'
    },
    { name: 'Thumbs Up', nameKey: 'thumbs_up', previewFile: 'Like.webp' },
    { name: 'Tongue Out', nameKey: 'tongue_out', previewFile: 'Tongue.webp' },
    { name: 'Wow', nameKey: 'wow', previewFile: 'Wow.webp' },
    {
        name: 'Arrow Point',
        nameKey: 'arrow_point',
        previewFile: 'Accessibility_Arrow.webp'
    },
    {
        name: "Can't see",
        nameKey: 'cant_see',
        previewFile: 'Accessibility_Blind.webp'
    },
    {
        name: 'Hourglass',
        nameKey: 'hourglass',
        previewFile: 'Accessibility_Hourglass.webp'
    },
    {
        name: 'Keyboard',
        nameKey: 'keyboard',
        previewFile: 'Accessibility_Keyboard.webp'
    },
    {
        name: 'No Headphones',
        nameKey: 'no_headphones',
        previewFile: 'Accessibility_Deafened.webp'
    },
    {
        name: 'No Mic',
        nameKey: 'no_mic',
        previewFile: 'Accessibility_Muted.webp'
    },
    {
        name: 'Portal',
        nameKey: 'portal',
        previewFile: 'Accessibility_Portal.webp'
    },
    {
        name: 'Shush',
        nameKey: 'shush',
        previewFile: 'Accessibility_Shush.webp'
    },
    { name: 'Bats', nameKey: 'bats', previewFile: 'Fall_Bat.webp' },
    { name: 'Cloud', nameKey: 'cloud', previewFile: 'Cloud.webp' },
    { name: 'Fire', nameKey: 'fire', previewFile: 'Fire.webp' },
    {
        name: 'Snow Fall',
        nameKey: 'snow_fall',
        previewFile: 'Winter_Snowflake.webp'
    },
    {
        name: 'Snowball',
        nameKey: 'snowball',
        previewFile: 'Snowball_-_emoji_animation_type.gif'
    },
    { name: 'Splash', nameKey: 'splash', previewFile: 'Summer_Splash.webp' },
    { name: 'Web', nameKey: 'web', previewFile: 'Fall_Web.webp' },
    { name: 'Beer', nameKey: 'beer', previewFile: 'Beer.webp' },
    { name: 'Candy', nameKey: 'candy', previewFile: 'Fall_Candy.webp' },
    {
        name: 'Candy Cane',
        nameKey: 'candy_cane',
        previewFile: 'Winter_Candycane.webp'
    },
    {
        name: 'Candy Corn',
        nameKey: 'candy_corn',
        previewFile: 'Fall_CandyCorn.webp'
    },
    {
        name: 'Champagne',
        nameKey: 'champagne',
        previewFile: 'Winter_Champagneclink.webp'
    },
    {
        name: 'Drink',
        nameKey: 'drink',
        previewFile: 'Summer_Coconut_Drink.webp'
    },
    {
        name: 'Gingerbread',
        nameKey: 'gingerbread',
        previewFile: 'Winter_Gingerbreadman.webp'
    },
    {
        name: 'Ice Cream',
        nameKey: 'ice_cream',
        previewFile: 'Summer_Icecream.webp'
    },
    {
        name: 'Pineapple',
        nameKey: 'pineapple',
        previewFile: 'Summer_Pineapple.webp'
    },
    { name: 'Pizza', nameKey: 'pizza', previewFile: 'Pizza.webp' },
    { name: 'Tomato', nameKey: 'tomato', previewFile: 'Tomato.webp' },
    {
        name: 'Beachball',
        nameKey: 'beachball',
        previewFile: 'Summer_Beachball.webp'
    },
    { name: 'Coal', nameKey: 'coal', previewFile: 'Winter_Coal.webp' },
    {
        name: 'Confetti',
        nameKey: 'confetti',
        previewFile: 'Winter_ConfettiPopper.webp'
    },
    { name: 'Gift', nameKey: 'gift', previewFile: 'Gift.webp' },
    { name: 'Gifts', nameKey: 'gifts', previewFile: 'Winter_Gifts.webp' },
    { name: 'Life Ring', nameKey: 'life_ring', previewFile: 'Lifering.webp' },
    {
        name: 'Mistletoe',
        nameKey: 'mistletoe',
        previewFile: 'Winter_Mistletoe.webp'
    },
    { name: 'Money', nameKey: 'money', previewFile: 'Money.webp' },
    {
        name: 'Neon Shades',
        nameKey: 'neon_shades',
        previewFile: 'Summer_Neonshades.webp'
    },
    {
        name: 'Sun Lotion',
        nameKey: 'sun_lotion',
        previewFile: 'Summer_Sunlotion.webp'
    },
    { name: 'Boo', nameKey: 'boo', previewFile: 'Fall_BOO.webp' },
    {
        name: 'Broken Heart',
        nameKey: 'broken_heart',
        previewFile: 'Brokenheart.webp'
    },
    {
        name: 'Exclamation',
        nameKey: 'exclamation',
        previewFile: 'Exclaim.webp'
    },
    { name: 'Go', nameKey: 'go', previewFile: 'Go.webp' },
    { name: 'Heart', nameKey: 'heart', previewFile: 'Love.webp' },
    { name: 'Music Note', nameKey: 'music_note', previewFile: 'Music.webp' },
    { name: 'Question', nameKey: 'question', previewFile: 'Question.webp' },
    { name: 'Stop', nameKey: 'stop', previewFile: 'Stop.webp' },
    { name: 'Zzz', nameKey: 'zzz', previewFile: 'ZZZZ.webp' }
]);

function defaultEmojiId(name: string): string {
    return `default_${name.replace(/ /g, '_').toLowerCase()}`;
}

export const vrchatDefaultEmojis = Object.freeze(
    defaultEmojiCatalog.map(({ name, nameKey, previewFile }) => ({
        id: defaultEmojiId(name),
        name,
        nameKey: `${EMOJI_NAME_KEY_PREFIX}${nameKey}`,
        previewUrl: `https://wiki-files.vrchat.com/${previewFile}`
    }))
);

const defaultEmojiById = new Map(
    vrchatDefaultEmojis.map((emoji) => [emoji.id, emoji])
);

/**
 * 默认表情的显示名。
 *
 * 传入 `translate`（如 `t`）时返回当前语言的译名；不传则返回英文原名（供不经过
 * 界面的调用方兜底）。目录里没有的 id 仍按 id 推导出一个可读名字。
 */
export function defaultEmojiName(
    emojiId: string,
    translate?: (key: string) => string
): string {
    const emoji = defaultEmojiById.get(emojiId);
    if (emoji) {
        return translate ? translate(emoji.nameKey) : emoji.name;
    }
    return emojiId.replace(/^default_/, '').replace(/_/g, ' ');
}

export function defaultEmojiPreviewUrl(emojiId: string): string {
    return defaultEmojiById.get(emojiId)?.previewUrl ?? '';
}
