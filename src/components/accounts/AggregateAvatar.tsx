import { cn } from '@/lib/utils';

import { accountSlotCssVar } from './AccountSigil';
import { useAggregateReducedMotion } from './AggregateStream';

/** 画布边长（viewBox 单位）：几何全部按 40 标定，再由 size 等比缩放。 */
const VIEWBOX = 40;
const CENTER = VIEWBOX / 2;

/** 花结几何：N 个圆心等距排在半径 `distance` 的圆周上。 */
const ROSETTE_DISTANCE = 8.4;
const ROSETTE_RADIUS = 10.6;
/** 单圆（只有一个身份）时居中放大。 */
const SOLO_RADIUS = 12.5;

/** 单圆呼吸的错峰间隔（秒）：相邻圆差 0.9s，读起来是「此起彼伏」而不是齐步走。 */
const BREATHE_STAGGER_S = 0.9;

/** 圆越多叠得越厚，单圆透明度按 √N 收，保证中心不会糊成一团。 */
function rosetteFillOpacity(count: number): number {
    const opacity = Math.min(0.4, Math.max(0.2, 0.52 / Math.sqrt(count)));
    return Math.round(opacity * 100) / 100;
}

export type AggregateAvatarProps = {
    /** 参与合流的账号槽位（1..6，按顺序）；空数组按单身份渲染。 */
    slots: readonly number[];
    /** 像素尺寸（缺省 40，与聚焦态自账号卡的头像同档）。 */
    size?: number;
    /** 外环头像框：把 N 个账号色熔成一道锥形渐变环。 */
    frame?: boolean;
    className?: string;
};

/**
 * 聚合头像：把参与合流的账号色叠成一朵「合流花结」。
 *
 * - 底：中性圆盘（`--surface-raised`），与卡片底色同族；
 * - 花结：N 个半透明圆各取一个账号色，按圆周等距排布、互相重叠 ——
 *   交集处自然叠深，形状本身就是「多个身份合成一个」；
 * - 外环：一道由 N 个账号色首尾相接的锥形渐变环（`frame`），是这张头像的
 *   「头像框」，与聚焦态的 ProfileAvatarFrame 同位；
 * - 动效（克制、循环首尾相接）：整朵花结缓慢公转、单圆错峰呼吸、外环色带
 *   缓慢旋转；`prefers-reduced-motion` 或「减少动效」偏好下**不挂动画类**，
 *   回到静态花结。
 *
 * 刻意不用任何真实头像：聚合态不露身份，头像也只留色与形。
 */
export function AggregateAvatar({
    slots,
    size = 40,
    frame = true,
    className
}: AggregateAvatarProps) {
    const reducedMotion = useAggregateReducedMotion();
    const animated = !reducedMotion;
    const hues = slots.length > 0 ? slots.slice(0, 6) : [1];
    const count = hues.length;
    const solo = count === 1;
    const fillOpacity = rosetteFillOpacity(count);
    const circles = hues.map((slot, index) => {
        const angle = ((-90 + (360 / count) * index) * Math.PI) / 180;
        return {
            slot,
            cx: CENTER + (solo ? 0 : Math.cos(angle) * ROSETTE_DISTANCE),
            cy: CENTER + (solo ? 0 : Math.sin(angle) * ROSETTE_DISTANCE)
        };
    });
    const ringStops = hues.map(
        (slot, index) =>
            `${accountSlotCssVar(slot)} ${((360 / count) * index).toFixed(2)}deg`
    );
    ringStops.push(`${accountSlotCssVar(hues[0])} 360deg`);

    return (
        <span
            data-aggregate-avatar=""
            data-aggregate-avatar-count={count}
            className={cn(
                // 块级 flex：尺寸由 style 钉死，不随行盒（基线 / 行高）变化。
                'relative flex shrink-0 items-center justify-center',
                className
            )}
            style={{ width: size, height: size }}
        >
            <span
                aria-hidden="true"
                className="absolute inset-0 overflow-hidden rounded-full"
                style={{ backgroundColor: 'var(--surface-raised)' }}
            >
                <svg
                    viewBox={`0 0 ${VIEWBOX} ${VIEWBOX}`}
                    className={cn(
                        'size-full',
                        animated && 'aggregate-avatar-orbit'
                    )}
                >
                    {circles.map((circle, index) => {
                        const color = accountSlotCssVar(circle.slot);
                        return (
                            <circle
                                key={circle.slot}
                                className={
                                    animated
                                        ? 'aggregate-avatar-disc'
                                        : undefined
                                }
                                cx={circle.cx}
                                cy={circle.cy}
                                r={solo ? SOLO_RADIUS : ROSETTE_RADIUS}
                                style={{
                                    fill: color,
                                    fillOpacity,
                                    stroke: color,
                                    strokeOpacity: 0.9,
                                    strokeWidth: 1,
                                    // 负延迟：挂载即处于各自相位，不会「一起鼓一下」。
                                    animationDelay: `${-index * BREATHE_STAGGER_S}s`
                                }}
                            />
                        );
                    })}
                </svg>
            </span>
            {frame ? (
                <span
                    aria-hidden="true"
                    className={cn(
                        'aggregate-avatar-ring absolute inset-0 rounded-full',
                        animated && 'aggregate-avatar-ring-spin'
                    )}
                    style={{
                        backgroundImage: `conic-gradient(from -90deg, ${ringStops.join(', ')})`
                    }}
                />
            ) : null}
        </span>
    );
}
