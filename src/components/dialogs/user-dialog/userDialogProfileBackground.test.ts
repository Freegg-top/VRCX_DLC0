import { describe, expect, it } from 'vitest';

import { profileBackgroundAssetUrl } from '@/shared/constants/profileBackgrounds';

import { resolveUserDialogProfileBackgroundStyle } from './userDialogProfileBackground';

const textureUrl = `${profileBackgroundAssetUrl}BG_Grid.png`;

describe('resolveUserDialogProfileBackgroundStyle', () => {
    it('covers a gradient with one flat overlay by default', () => {
        expect(
            resolveUserDialogProfileBackgroundStyle(
                {
                    backgroundType: 'gradient',
                    backgroundGradientTop: '101020',
                    backgroundGradientBottom: '#2b1b4d'
                },
                true
            )
        ).toEqual({
            backgroundImage:
                'linear-gradient(rgba(0, 0, 0, 0.5), rgba(0, 0, 0, 0.5)), linear-gradient(180deg, #101020, #2b1b4d)'
        });
    });

    it('drops the overlay layer at full opacity so the background shows through', () => {
        expect(
            resolveUserDialogProfileBackgroundStyle(
                {
                    backgroundType: 'gradient',
                    backgroundGradientTop: '#101020',
                    backgroundGradientBottom: '#2b1b4d'
                },
                true,
                0
            )
        ).toEqual({
            backgroundImage: 'linear-gradient(180deg, #101020, #2b1b4d)'
        });
    });

    it('covers the background completely at zero opacity', () => {
        expect(
            resolveUserDialogProfileBackgroundStyle(
                {
                    backgroundType: 'gradient',
                    backgroundGradientTop: '#101020',
                    backgroundGradientBottom: '#2b1b4d'
                },
                true,
                1
            )
        ).toEqual({
            backgroundImage:
                'linear-gradient(rgba(0, 0, 0, 1), rgba(0, 0, 0, 1)), linear-gradient(180deg, #101020, #2b1b4d)'
        });
    });

    it('uses a white overlay on a light theme', () => {
        expect(
            resolveUserDialogProfileBackgroundStyle(
                {
                    backgroundType: 'gradient',
                    backgroundGradientTop: '#101020',
                    backgroundGradientBottom: '#2b1b4d'
                },
                false,
                0.25
            )?.backgroundImage
        ).toBe(
            'linear-gradient(rgba(255, 255, 255, 0.25), rgba(255, 255, 255, 0.25)), linear-gradient(180deg, #5e5e69, #51446d)'
        );
    });

    it('nudges too-bright gradient stops on a dark theme', () => {
        // 旧版第三个参数传 `!isDarkMode`：暗色主题按「过亮就往黑靠」修正。
        expect(
            resolveUserDialogProfileBackgroundStyle(
                {
                    backgroundType: 'gradient',
                    backgroundGradientTop: '#ffffff',
                    backgroundGradientBottom: '#fffbe6'
                },
                true,
                0
            )?.backgroundImage
        ).toBe('linear-gradient(180deg, #d1d1d1, #d1cebd)');
    });

    it('drops a gradient with unusable colors', () => {
        expect(
            resolveUserDialogProfileBackgroundStyle(
                {
                    backgroundType: 'gradient',
                    backgroundGradientTop: 'nope',
                    backgroundGradientBottom: ''
                },
                true
            )
        ).toBeUndefined();
    });

    it('lays a texture under the flat overlay', () => {
        expect(
            resolveUserDialogProfileBackgroundStyle(
                {
                    backgroundType: 'texture',
                    backgroundTextureId: 'grid'
                },
                false
            )
        ).toEqual({
            backgroundImage: `linear-gradient(rgba(255, 255, 255, 0.5), rgba(255, 255, 255, 0.5)), url("${textureUrl}")`,
            backgroundPosition: 'top center',
            backgroundRepeat: 'no-repeat',
            backgroundSize: 'cover'
        });
    });

    it('drops the overlay layer for a texture at full opacity', () => {
        expect(
            resolveUserDialogProfileBackgroundStyle(
                {
                    backgroundType: 'texture',
                    backgroundTextureId: 'grid'
                },
                true,
                0
            )
        ).toEqual({
            backgroundImage: `url("${textureUrl}")`,
            backgroundPosition: 'top center',
            backgroundRepeat: 'no-repeat',
            backgroundSize: 'cover'
        });
    });

    it('drops a texture without a known texture id', () => {
        expect(
            resolveUserDialogProfileBackgroundStyle(
                {
                    backgroundType: 'texture',
                    backgroundTextureId: 'not-a-texture'
                },
                true
            )
        ).toBeUndefined();
    });

    it('returns nothing for profiles without a decoration background', () => {
        expect(
            resolveUserDialogProfileBackgroundStyle({}, true)
        ).toBeUndefined();
        expect(
            resolveUserDialogProfileBackgroundStyle(
                { backgroundType: 'default' },
                true
            )
        ).toBeUndefined();
    });
});
